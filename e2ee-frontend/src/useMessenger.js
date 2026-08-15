import { useState, useEffect, useRef } from 'react';
import {
  arrayBufferToBase64,
  decryptMessagePacket,
  fetchActivePublicE2EEKey,
  fetchKeyEnvelope,
  fetchKeyEnvelopes,
  fetchPublicE2EEKey,
  generateE2EEKeyMaterial,
  getMessageKeyReferences,
  getPublicKeyFingerprint,
  rotateE2EEKey as rotateE2EEKeyRequest,
  unlockKeyEnvelope,
  updateKeyEnvelope,
} from './crypto';
import { observeContactKey, verifyContactKey } from './contactKeyTrust';
import { createSessionLifecycle } from './sessionLifecycle';
import {
  getSessionRefreshDelay,
  listActiveSessions,
  refreshSession,
  revokeDeviceSession as revokeDeviceSessionRequest,
  revokeOtherSessions,
  revokeSession,
} from './sessionApi';
import { updateAvatar, updateProfile } from './profileApi';
import { isSafeAvatarDataUrl, prepareAvatarDataUrl } from './avatarImage';
import {
  indexChatPreferences,
  listChatPreferences,
  updateChatPreference,
} from './chatPreferencesApi';
import {
  addContact as addContactRequest,
  listContacts,
  removeContact as removeContactRequest,
} from './contactsApi';
import {
  createChannel as createChannelRequest,
  listChannelPosts as listChannelPostsRequest,
  listMyChannels as listMyChannelsRequest,
  listPublicChannels as listPublicChannelsRequest,
  publishChannelPost as publishChannelPostRequest,
  subscribeToChannel as subscribeToChannelRequest,
  toggleChannelPostReaction as toggleChannelPostReactionRequest,
  unsubscribeFromChannel as unsubscribeFromChannelRequest,
} from './channelsApi';
import {
  clearConversationForSelf as clearConversationForSelfRequest,
  deleteConversationForBoth as deleteConversationForBothRequest,
  hideMessageForSelf as hideMessageForSelfRequest,
} from './conversationApi';
import {
  deleteEncryptedAttachment,
  fetchEncryptedAttachment,
  uploadEncryptedAttachment,
} from './attachmentApi';
import {
  decryptAttachmentCiphertext,
  encryptAttachmentFile,
  sanitizeAttachmentName,
} from './attachmentCrypto';
import {
  getVoiceAttachmentMimeType,
  isPlayableVoiceMessage,
  isPreviewableImage,
  isPreviewableVideo,
} from './attachmentPresentation';
import { buildWebSocketProtocols, buildWebSocketUrl } from './websocketUrl';
import { formatMessageTime } from './features/chat/messageDates';
import { advanceMessageStatus } from './features/chat/messageStatus';
import {
  buildUnreadMessageCounts,
  createCallEnvelope,
  createDeleteEnvelope,
  createEditEnvelope,
  createMessageEnvelope,
  createReactionEnvelope,
  getMessageEventNotification,
  hasLoadedAllUnreadEventRows,
  materializeMessageEvents,
  parseMessageEvent,
  serializeMessageEnvelope,
  sortMessageEventsByServerOrder,
} from './features/chat/messageEvents';
import { createMessageEventQueue } from './features/chat/messageEventQueue';
import { CALL_SIGNAL_TYPES } from './callProtocol';
import { requestCallIceServers } from './callIceServers';
import { useAudioCall } from './useAudioCall';

// Укажи путь к звуковому файлу (из папки public или внешний URL)
const NOTIFICATION_SOUND_URL = '/audio_2026-06-13_23-53-24.mp3';
const DEFAULT_BIO = 'В сети СМЕРТЬ В НИЩЕТЕ';
const HISTORY_PAGE_SIZE = 50;
const UNREAD_HISTORY_PAGE_SIZE = 100;

function sortContacts(contacts) {
  return [...contacts].sort((first, second) => (
    (first.display_name || first.username).localeCompare(
      second.display_name || second.username,
      'ru',
    ) || first.username.localeCompare(second.username)
  ));
}

function upsertChannel(channels, nextChannel) {
  const hasChannel = channels.some((channel) => channel.slug === nextChannel.slug);
  if (!hasChannel) return [nextChannel, ...channels];
  return channels.map((channel) => (
    channel.slug === nextChannel.slug ? nextChannel : channel
  ));
}

function normalizePublicProfile(profile) {
  const username = String(profile?.username || '').trim().toLowerCase();
  if (!username) return null;

  return {
    username,
    display_name: String(profile.display_name || username),
    bio: String(profile.bio || ''),
    avatar_url: isSafeAvatarDataUrl(profile.avatar_url)
      ? profile.avatar_url
      : null,
    is_online: profile.is_online === true,
  };
}

function createEmptyE2EEKeyState() {
  return {
    keyId: null,
    publicKey: null,
    privateKey: null,
    privateKeys: new Map(),
  };
}

function mergeEncryptedHistoryRows(...collections) {
  const rowsById = new Map();

  for (const rows of collections) {
    for (const row of rows) {
      rowsById.set(row.id, row);
    }
  }

  return Array.from(rowsById.values()).sort(
    (first, second) => first.id - second.id,
  );
}

export function useMessenger() {
  const [isRegMode, setIsRegMode] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [bio, setBio] = useState(DEFAULT_BIO);
  const [avatarUrl, setAvatarUrl] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [userId, setUserId] = useState(null);
  const [activeChatUser, setActiveChatUser] = useState('');
  const [chatPartners, setChatPartners] = useState([]);
  const [userCache, setUserCache] = useState({});
  const [userProfiles, setUserProfiles] = useState({});
  const [message, setMessage] = useState('');
  const [allMessages, setAllMessages] = useState([]);
  const [unreadCounts, setUnreadCounts] = useState({});
  const [chatPreferences, setChatPreferences] = useState({});
  const [chatPreferenceSaving, setChatPreferenceSaving] = useState({});
  const [historyPartners, setHistoryPartners] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [attachmentUploading, setAttachmentUploading] = useState(false);
  const [attachmentProcessing, setAttachmentProcessing] = useState({});
  const [wsStatus, setWsStatus] = useState('offline');
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [viewingPartnerProfile, setViewingPartnerProfile] = useState(null);
  const [contactKeyWarnings, setContactKeyWarnings] = useState({});
  const [searchQuery, setSearchQueryState] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactActions, setContactActions] = useState({});
  const [publicChannels, setPublicChannels] = useState([]);
  const [myChannels, setMyChannels] = useState([]);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [channelActions, setChannelActions] = useState({});
  const [conversationActions, setConversationActions] = useState({});
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [e2eeKey, setE2EEKey] = useState(null);

  // Новый стейт для хранения кастомных пуш-уведомлений
  const [toasts, setToasts] = useState([]);

  const outboundQueueRef = useRef(new Map());
  const deliveryReceiptQueueRef = useRef(new Map());
  const receivedMessageIdsRef = useRef(new Set());
  const messageEventsRef = useRef([]);
  const messageEventQueueRef = useRef(null);
  const historyBeforeIdRef = useRef(null);
  const historyLoadingRef = useRef(false);
  const myKeysRef = useRef(createEmptyE2EEKeyState());
  const sessionTokenRef = useRef(null);
  const sessionRefreshPromiseRef = useRef(null);
  const sessionRevocationPromiseRef = useRef(null);
  const wsRef = useRef(null);
  const sessionLifecycleRef = useRef(null);
  const chatPreferencesRef = useRef({});
  const activeChatUserRef = useRef('');
  const attachmentUploadOperationRef = useRef(null);
  const attachmentOperationIdsRef = useRef(new Set());
  const pendingAttachmentDeletesRef = useRef(new Map());
  const contactKeyWarningNotifiedRef = useRef(new Set());
  const publicChannelRequestRef = useRef(0);

  if (sessionLifecycleRef.current === null) {
    sessionLifecycleRef.current = createSessionLifecycle();
  }
  if (messageEventQueueRef.current === null) {
    messageEventQueueRef.current = createMessageEventQueue();
  }

  // Реф для аудио, чтобы не создавать экземпляр при каждом рендере
  const audioRef = useRef(null);
  // Флаг — разблокирован ли звук после первого клика
  const audioUnlockedRef = useRef(false);

  const userCacheRef = useRef({});
  const userProfilesRef = useRef({});
  const inFlightFetchesRef = useRef(new Set());
  const nextToastIdRef = useRef(0);

  const setSearchQuery = (nextQuery) => {
    setSearchQueryState(nextQuery);
    if (!nextQuery.trim()) {
      setSearchResults([]);
    }
  };

  const rememberUserProfiles = (profiles) => {
    const normalizedProfiles = (Array.isArray(profiles) ? profiles : [profiles])
      .map(normalizePublicProfile)
      .filter(Boolean);
    if (normalizedProfiles.length === 0) return;

    const profilesByUsername = Object.fromEntries(
      normalizedProfiles.map((profile) => [profile.username, profile]),
    );
    const namesByUsername = Object.fromEntries(
      normalizedProfiles.map((profile) => [
        profile.username,
        profile.display_name || profile.username,
      ]),
    );
    setUserProfiles((current) => ({ ...current, ...profilesByUsername }));
    setUserCache((current) => ({ ...current, ...namesByUsername }));
  };

  const commitMessageEvents = (events, currentUsername = username) => {
    messageEventsRef.current = events;
    const messages = materializeMessageEvents(events, currentUsername);
    setAllMessages(messages);
    return messages;
  };

  const updateMessageEvents = (updater, currentUsername = username) => {
    return commitMessageEvents(
      updater(messageEventsRef.current),
      currentUsername,
    );
  };

  function removeConversationFromMemory(partner) {
    if (!partner) return;

    const messages = updateMessageEvents((events) => events.filter((event) => (
      !(
        (event.from === username && event.to === partner) ||
        (event.from === partner && event.to === username)
      )
    )));
    setUnreadCounts(buildUnreadMessageCounts(messages, username));
    setChatPartners((current) => current.filter((item) => item !== partner));
    setHistoryPartners((current) => current.filter((item) => item !== partner));
    setActiveChatUser((current) => (current === partner ? '' : current));
  }

  function clearInMemoryKeys() {
    myKeysRef.current.privateKeys?.clear();
    myKeysRef.current = createEmptyE2EEKeyState();
  }

  function setUnlockedActiveKey({ keyId, publicKey, privateKey }) {
    setUnlockedKeyring({
      activeKey: { keyId, publicKey, privateKey },
      privateKeys: new Map([[keyId, privateKey]]),
    });
  }

  function setUnlockedKeyring({ activeKey, privateKeys }) {
    clearInMemoryKeys();
    myKeysRef.current = {
      keyId: activeKey.keyId,
      publicKey: activeKey.publicKey,
      privateKey: activeKey.privateKey,
      privateKeys,
    };
    setE2EEKey({
      keyId: activeKey.keyId,
      publicKey: activeKey.publicKey,
      status: 'active',
    });
  }

  async function unlockSessionKeyring(keyEnvelopes, accountPassword, accountUsername) {
    if (!Array.isArray(keyEnvelopes)) {
      throw new Error('Не получен список E2EE-ключей аккаунта');
    }

    const privateKeys = new Map();
    let activeKey = null;
    let migratedEnvelope = null;

    for (const keyRecord of keyEnvelopes) {
      if (keyRecord.status === 'revoked') continue;
      const unlocked = await unlockKeyEnvelope({
        keyEnvelope: keyRecord.key_envelope,
        password: accountPassword,
        username: accountUsername,
        publicKey: keyRecord.public_key,
      });
      privateKeys.set(keyRecord.key_id, unlocked.privateKey);

      if (keyRecord.status === 'active') {
        if (activeKey) {
          throw new Error('Получено несколько активных E2EE-ключей аккаунта');
        }
        activeKey = {
          keyId: keyRecord.key_id,
          publicKey: keyRecord.public_key,
          privateKey: unlocked.privateKey,
        };
        migratedEnvelope = unlocked.migratedEnvelope;
      } else if (unlocked.migratedEnvelope) {
        throw new Error('Исторический E2EE-ключ требует неподдерживаемой миграции');
      }
    }

    if (!activeKey) {
      throw new Error('Не найден активный E2EE-ключ аккаунта');
    }
    return { activeKey, privateKeys, migratedEnvelope };
  }

  function getPrivateKeyForMessage(message, currentUsername, fallbackPrivateKey) {
    const references = getMessageKeyReferences(message, currentUsername);
    if (!references) {
      return { privateKey: fallbackPrivateKey, references: null };
    }
    return {
      privateKey: myKeysRef.current.privateKeys.get(references.myKeyId) ?? null,
      references,
    };
  }

  function serializeOutboundPacket(packet) {
    const wirePacket = {
      client_id: packet.clientId,
      to: packet.to,
      ciphertext: packet.ciphertext,
      iv: packet.iv,
      time: packet.time,
      version: packet.version,
    };
    if (packet.version === 2) {
      wirePacket.sender_key_id = packet.senderKeyId;
      wirePacket.recipient_key_id = packet.recipientKeyId;
    }
    return wirePacket;
  }

  const closeCurrentWebSocket = (reason) => {
    const currentWebSocket = wsRef.current;
    wsRef.current = null;

    if (!currentWebSocket) return;

    try {
      currentWebSocket.close(1000, reason);
    } catch (error) {
      console.warn('[WS] Не удалось закрыть соединение', error);
    }
  };

  const sendCallSignal = (packet) => {
    const websocket = wsRef.current;
    const sessionGeneration = sessionLifecycleRef.current.currentGeneration();
    if (
      !sessionLifecycleRef.current.isActive(sessionGeneration) ||
      websocket?.readyState !== WebSocket.OPEN
    ) return false;

    try {
      websocket.send(JSON.stringify(packet));
      return true;
    } catch (error) {
      console.warn('[Call] Не удалось отправить сигнальный пакет', error);
      return false;
    }
  };

  const beginSession = () => {
    audioCall.endAudioCall({ reason: 'ended', announce: false });
    const generation = sessionLifecycleRef.current.begin();
    closeCurrentWebSocket('Starting a new session');
    outboundQueueRef.current.clear();
    deliveryReceiptQueueRef.current.clear();
    receivedMessageIdsRef.current.clear();
    messageEventsRef.current = [];
    messageEventQueueRef.current.reset();
    attachmentUploadOperationRef.current = null;
    attachmentOperationIdsRef.current.clear();
    pendingAttachmentDeletesRef.current.clear();
    contactKeyWarningNotifiedRef.current.clear();
    historyBeforeIdRef.current = null;
    historyLoadingRef.current = false;
    chatPreferencesRef.current = {};
    setHistoryLoading(false);
    setHasOlderMessages(false);
    setAttachmentUploading(false);
    setAttachmentProcessing({});
    setChatPreferences({});
    setChatPreferenceSaving({});
    setContacts([]);
    setContactsLoading(false);
    setContactActions({});
    setPublicChannels([]);
    setMyChannels([]);
    setChannelsLoading(false);
    setChannelActions({});
    setConversationActions({});
    setContactKeyWarnings({});
    setWsStatus('offline');
    return generation;
  };

  function scheduleSessionRefresh(user, sessionGeneration, expiresIn) {
    sessionLifecycleRef.current.scheduleRefresh(
      sessionGeneration,
      () => {
        void refreshAccessToken(user, sessionGeneration);
      },
      getSessionRefreshDelay(expiresIn),
    );
  }

  async function refreshAccessToken(user, sessionGeneration) {
    const lifecycle = sessionLifecycleRef.current;
    if (!lifecycle.isActive(sessionGeneration)) return;

    if (sessionRefreshPromiseRef.current) {
      return sessionRefreshPromiseRef.current;
    }

    const refreshPromise = (async () => {
      try {
        const data = await refreshSession();
        if (!lifecycle.isActive(sessionGeneration)) return;

        sessionTokenRef.current = data.access_token;
        scheduleSessionRefresh(user, sessionGeneration, data.expires_in);
        initWebSocket(user, data.access_token, sessionGeneration);
        return data.access_token;
      } catch (error) {
        if (!lifecycle.isActive(sessionGeneration)) return;

        if (error?.status === 401) {
          await terminateSession('session-expired', { revokeRemote: false });
          showNotification(
            'Сессия завершена. Войдите в аккаунт снова.',
            'error',
          );
          return;
        }

        lifecycle.scheduleRefresh(
          sessionGeneration,
          () => {
            void refreshAccessToken(user, sessionGeneration);
          },
          15_000,
        );
      }
    })();

    sessionRefreshPromiseRef.current = refreshPromise;
    try {
      await refreshPromise;
    } finally {
      if (sessionRefreshPromiseRef.current === refreshPromise) {
        sessionRefreshPromiseRef.current = null;
      }
    }
  }

  // Инициализируем аудио-движок на фронте
  useEffect(() => {
    audioRef.current = new Audio(NOTIFICATION_SOUND_URL);

    // Разблокировка автозапуска: при первом клике/тапе на странице
    // делаем play().pause() — это снимает блокировку браузера
    const unlockAudio = () => {
      if (!audioUnlockedRef.current && audioRef.current) {
        audioRef.current.play().then(() => {
          audioRef.current.pause();
          audioRef.current.currentTime = 0;
          audioUnlockedRef.current = true;
          console.log('[Audio] Звук разблокирован!');
        }).catch(() => { });
      }
    };

    document.addEventListener('click', unlockAudio, { once: false });
    document.addEventListener('keydown', unlockAudio, { once: false });

    return () => {
      document.removeEventListener('click', unlockAudio);
      document.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  useEffect(() => {
    const outboundQueue = outboundQueueRef.current;
    const deliveryReceiptQueue = deliveryReceiptQueueRef.current;
    const receivedMessageIds = receivedMessageIdsRef.current;
    const attachmentOperationIds = attachmentOperationIdsRef.current;
    const pendingAttachmentDeletes = pendingAttachmentDeletesRef.current;
    const contactKeyWarningNotifications = contactKeyWarningNotifiedRef.current;

    return () => {
      sessionLifecycleRef.current.end();
      closeCurrentWebSocket('Application unmounted');
      outboundQueue.clear();
      deliveryReceiptQueue.clear();
      receivedMessageIds.clear();
      messageEventsRef.current = [];
      messageEventQueueRef.current.reset();
      attachmentUploadOperationRef.current = null;
      attachmentOperationIds.clear();
      pendingAttachmentDeletes.clear();
      contactKeyWarningNotifications.clear();
      clearInMemoryKeys();
      sessionTokenRef.current = null;
      sessionRefreshPromiseRef.current = null;
      chatPreferencesRef.current = {};
    };
  }, []);

  useEffect(() => {
    userCacheRef.current = userCache;
  }, [userCache]);

  useEffect(() => {
    userProfilesRef.current = userProfiles;
  }, [userProfiles]);

  useEffect(() => {
    activeChatUserRef.current = activeChatUser;
  }, [activeChatUser]);

  // Живой поиск
  useEffect(() => {
    if (!searchQuery.trim()) return;

    const sessionGeneration = sessionLifecycleRef.current.currentGeneration();
    const abortController = new AbortController();
    const delayDebounce = setTimeout(async () => {
      if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return;

      try {
        const res = await fetch(`/search?q=${searchQuery}&exclude=${username}`, {
          signal: abortController.signal,
        });
        if (
          res.ok &&
          sessionLifecycleRef.current.isActive(sessionGeneration)
        ) {
          const data = await res.json();
          if (sessionLifecycleRef.current.isActive(sessionGeneration)) {
            setSearchResults(data);
            rememberUserProfiles(data);
          }
        }
      } catch (error) {
        if (error.name !== 'AbortError') console.error(error);
      }
    }, 200);
    return () => {
      clearTimeout(delayDebounce);
      abortController.abort();
    };
  }, [searchQuery, username]);

  // Функция вызова красивого киберпанк-уведомления
  const showNotification = (msgText, type = 'success', title = null) => {
    nextToastIdRef.current += 1;
    const id = nextToastIdRef.current;
    setToasts((prev) => [...prev, { id, message: msgText, type, title, fadeOut: false }]);

    // Автоматическое скрытие через 4 секунды, если пользователь не закрыл сам
    setTimeout(() => {
      dismissToast(id);
    }, 4000);
  };

  // Функция ручного закрытия тоста (с анимацией)
  const dismissToast = (id) => {
    setToasts((prev) => prev.map(t => t.id === id ? { ...t, fadeOut: true } : t));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 300);
  };

  const audioCall = useAudioCall({
    sendSignal: sendCallSignal,
    getIceServers: () => requestCallIceServers(sessionTokenRef.current),
    notify: showNotification,
    onCallStarted: ({ callId, peer, mediaType }) => {
      recordCallEvent({
        callId,
        peer,
        phase: 'started',
        mediaType,
      });
    },
    onCallEnded: ({ callId, peer, mediaType, durationSeconds }) => {
      recordCallEvent({
        callId,
        peer,
        phase: 'ended',
        mediaType,
        durationSeconds,
      });
    },
  });

  async function fetchAndCacheUser(login) {
    if (!login) return '';
    const sessionGeneration = sessionLifecycleRef.current.currentGeneration();
    if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return '';

    const cleanLogin = login.trim().toLowerCase();

    if (userProfilesRef.current[cleanLogin]) {
      return userProfilesRef.current[cleanLogin].display_name;
    }
    if (inFlightFetchesRef.current.has(cleanLogin)) return cleanLogin;
    inFlightFetchesRef.current.add(cleanLogin);
    try {
      const res = await fetch(`/user/${cleanLogin}`);
      if (
        res.ok &&
        sessionLifecycleRef.current.isActive(sessionGeneration)
      ) {
        const data = await res.json();
        if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return '';
        rememberUserProfiles([data]);
        return data.display_name;
      }
    } catch (e) { console.error(e); }
    finally {
      inFlightFetchesRef.current.delete(cleanLogin);
    }
    return cleanLogin;
  }

  async function inspectPartnerProfile(partnerLogin) {
    const sessionGeneration = sessionLifecycleRef.current.currentGeneration();
    if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return false;

    try {
      const res = await fetch(`/user/${partnerLogin}`);
      if (
        res.ok &&
        sessionLifecycleRef.current.isActive(sessionGeneration)
      ) {
        const data = await res.json();
        if (sessionLifecycleRef.current.isActive(sessionGeneration)) {
          rememberUserProfiles([data]);
          const keyFingerprint = await getPublicKeyFingerprint(data.public_key);
          if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return false;

          const keyTrust = observeContactKey(
            username,
            data.username,
            keyFingerprint,
          );
          updateContactKeyWarning(data.username, keyTrust);
          setViewingPartnerProfile({
            ...data,
            keyFingerprint,
            keyTrust,
            isContact: contacts.some(
              (contact) => contact.username === data.username,
            ),
          });
          return true;
        }
      }
      throw new Error(`HTTP ${res.status}`);
    } catch (error) {
      if (sessionLifecycleRef.current.isActive(sessionGeneration)) {
        console.error('[PROFILE] Не удалось открыть профиль собеседника', error);
        showNotification('Не удалось загрузить профиль собеседника.', 'error');
      }
      return false;
    }
  }

  function updateContactKeyWarning(partnerUsername, keyTrust) {
    if (!partnerUsername) return;

    setContactKeyWarnings((current) => {
      if (keyTrust?.status === 'changed') {
        return {
          ...current,
          [partnerUsername]: {
            fingerprint: keyTrust.fingerprint,
            previousFingerprint: keyTrust.previousFingerprint,
          },
        };
      }

      if (!current[partnerUsername]) return current;
      const next = { ...current };
      delete next[partnerUsername];
      return next;
    });
  }

  async function resolveContactKey(
    partnerUsername,
    currentUsername,
    sessionGeneration,
    profileCache = null,
  ) {
    const cachedContact = profileCache?.get(partnerUsername);
    let profile = cachedContact?.profile ?? cachedContact;
    if (!profile) {
      const response = await fetch(`/user/${partnerUsername}`);
      if (!response.ok) {
        throw new Error(`Не удалось получить ключ контакта: HTTP ${response.status}`);
      }
      profile = await response.json();
    }
    let activeKey = cachedContact?.activeKey;
    if (!activeKey) {
      activeKey = await fetchActivePublicE2EEKey(partnerUsername);
    }
    profileCache?.set(partnerUsername, { profile, activeKey });
    if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return null;

    const keyFingerprint = activeKey.fingerprint;
    if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return null;

    const keyTrust = observeContactKey(
      currentUsername,
      profile.username || partnerUsername,
      keyFingerprint,
    );
    updateContactKeyWarning(profile.username || partnerUsername, keyTrust);
    return {
      profile: { ...profile, public_key: activeKey.public_key },
      keyId: activeKey.key_id,
      keyFingerprint,
      keyTrust,
    };
  }

  async function resolveV2PacketContactKey(
    encryptedMessage,
    currentUsername,
    sessionGeneration,
    profileCache = null,
    keyCache = null,
  ) {
    const references = getMessageKeyReferences(
      encryptedMessage,
      currentUsername,
    );
    if (!references) return null;

    const cacheKey = `${references.partnerUsername}:${references.partnerKeyId}`;
    let packetKey = keyCache?.get(cacheKey);
    if (!packetKey) {
      packetKey = await fetchPublicE2EEKey(
        references.partnerUsername,
        references.partnerKeyId,
      );
      keyCache?.set(cacheKey, packetKey);
    }
    if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return null;
    if (packetKey.status === 'revoked') {
      throw new Error('Ключ E2EE-пакета отозван');
    }

    const cachedContact = profileCache?.get(references.partnerUsername);
    let profile = cachedContact?.profile ?? cachedContact;
    if (!profile) {
      const response = await fetch(`/user/${references.partnerUsername}`);
      if (!response.ok) {
        throw new Error('Не удалось получить профиль контакта для E2EE-пакета');
      }
      profile = await response.json();
      profileCache?.set(references.partnerUsername, { profile });
    }
    if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return null;

    const keyTrust = packetKey.status === 'active'
      ? observeContactKey(
        currentUsername,
        profile.username || references.partnerUsername,
        packetKey.fingerprint,
      )
      : { status: 'historical' };
    if (packetKey.status === 'active') {
      updateContactKeyWarning(
        profile.username || references.partnerUsername,
        keyTrust,
      );
    }

    return {
      profile: { ...profile, public_key: packetKey.public_key },
      keyId: packetKey.key_id,
      keyFingerprint: packetKey.fingerprint,
      keyTrust,
      status: packetKey.status,
      references,
    };
  }

  function verifyPartnerKey() {
    const profile = viewingPartnerProfile;
    if (!profile?.username || !profile.keyFingerprint) return false;

    try {
      const keyTrust = verifyContactKey(
        username,
        profile.username,
        profile.keyFingerprint,
      );
      setViewingPartnerProfile((current) => (
        current
          ? { ...current, keyTrust }
          : current
      ));
      updateContactKeyWarning(profile.username, keyTrust);
      contactKeyWarningNotifiedRef.current.delete(
        `${profile.username}:${profile.keyFingerprint}`,
      );
      showNotification('Отпечаток ключа отмечен как сверенный.', 'success');
      return true;
    } catch (error) {
      console.error('[E2EE] Не удалось сохранить проверку ключа', error);
      showNotification('Не удалось сохранить проверку ключа.', 'error');
      return false;
    }
  }

  async function tryStartChat(targetLogin) {
    const cleanTarget = targetLogin.trim();
    if (!cleanTarget || cleanTarget === username) return false;
    const sessionGeneration = sessionLifecycleRef.current.currentGeneration();
    if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return false;

    try {
      const res = await fetch(`/user/${cleanTarget}`);
      if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return false;

      if (!res.ok) {
        showNotification(`Ошибка доступа: Субъект @${cleanTarget} не зарегистрирован в сети.`, 'error');
        return false;
      }
      const data = await res.json();
      if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return false;

      rememberUserProfiles([data]);
      setChatPartners(prev => prev.includes(cleanTarget) ? prev : [...prev, cleanTarget]);
      setActiveChatUser(cleanTarget);
      setSearchQuery('');
      setSearchResults([]);
      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  async function changeProfileData(newName, newBio) {
    const cleanName = newName.trim();
    const cleanBio = newBio.trim();
    if (!cleanName) return false;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    try {
      const requestProfileUpdate = () => updateProfile(
        sessionTokenRef.current,
        { displayName: cleanName, bio: cleanBio },
      );
      let data;

      try {
        data = await requestProfileUpdate();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return false;
        data = await requestProfileUpdate();
      }
      if (!lifecycle.isActive(sessionGeneration)) return false;

      setDisplayName(data.display_name);
      setBio(data.bio);
      rememberUserProfiles([{
        username,
        display_name: data.display_name,
        bio: data.bio,
        avatar_url: avatarUrl,
      }]);
      showNotification('Профиль обновлён.', 'success');
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[PROFILE] Не удалось обновить профиль', error);
        showNotification('Не удалось сохранить профиль.', 'error');
      }
      return false;
    }
  }

  async function changeAvatar(file) {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    try {
      const avatarDataUrl = await prepareAvatarDataUrl(file);
      if (!lifecycle.isActive(sessionGeneration)) return false;
      const requestAvatarUpdate = () => updateAvatar(
        sessionTokenRef.current,
        avatarDataUrl,
      );
      let data;
      try {
        data = await requestAvatarUpdate();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return false;
        data = await requestAvatarUpdate();
      }
      if (!lifecycle.isActive(sessionGeneration)) return false;
      setAvatarUrl(data.avatar_url || '');
      rememberUserProfiles([{
        username,
        display_name: displayName,
        bio,
        avatar_url: data.avatar_url,
      }]);
      showNotification('Аватар обновлён.', 'success');
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[PROFILE] Не удалось обновить аватар', error);
        showNotification(error.message || 'Не удалось обновить аватар.', 'error');
      }
      return false;
    }
  }

  async function loadContacts() {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return;

    setContactsLoading(true);
    try {
      const requestContacts = () => listContacts(sessionTokenRef.current);
      let loadedContacts;

      try {
        loadedContacts = await requestContacts();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return;
        loadedContacts = await requestContacts();
      }

      if (!lifecycle.isActive(sessionGeneration)) return;
      setContacts(sortContacts(loadedContacts));
      rememberUserProfiles(loadedContacts);
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Contacts] Не удалось загрузить контакты', error);
        showNotification('Не удалось загрузить контакты.', 'error');
      }
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setContactsLoading(false);
      }
    }
  }

  async function addContact(contactUsername) {
    if (!contactUsername || contactUsername === username) return false;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    setContactActions((current) => ({
      ...current,
      [contactUsername]: 'adding',
    }));
    try {
      const requestAdd = () => addContactRequest(
        sessionTokenRef.current,
        contactUsername,
      );
      let contact;

      try {
        contact = await requestAdd();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return false;
        contact = await requestAdd();
      }

      if (!lifecycle.isActive(sessionGeneration)) return false;
      setContacts((current) => sortContacts([
        ...current.filter((item) => item.username !== contact.username),
        contact,
      ]));
      rememberUserProfiles([contact]);
      showNotification(`@${contact.username} добавлен в контакты.`, 'success');
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Contacts] Не удалось добавить контакт', error);
        showNotification(
          error.message || 'Не удалось добавить контакт.',
          'error',
        );
      }
      return false;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setContactActions((current) => {
          const next = { ...current };
          delete next[contactUsername];
          return next;
        });
      }
    }
  }

  async function removeContact(contactUsername) {
    if (!contactUsername) return false;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    setContactActions((current) => ({
      ...current,
      [contactUsername]: 'removing',
    }));
    try {
      const requestRemoval = () => removeContactRequest(
        sessionTokenRef.current,
        contactUsername,
      );

      try {
        await requestRemoval();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return false;
        await requestRemoval();
      }

      if (!lifecycle.isActive(sessionGeneration)) return false;
      setContacts((current) => current.filter(
        (contact) => contact.username !== contactUsername,
      ));
      showNotification(`@${contactUsername} удалён из контактов.`, 'success');
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Contacts] Не удалось удалить контакт', error);
        showNotification(
          error.message || 'Не удалось удалить контакт.',
          'error',
        );
      }
      return false;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setContactActions((current) => {
          const next = { ...current };
          delete next[contactUsername];
          return next;
        });
      }
    }
  }

  async function requestChannelApi(request, sessionGeneration) {
    const lifecycle = sessionLifecycleRef.current;
    try {
      return await request();
    } catch (error) {
      if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
        throw error;
      }
      await refreshAccessToken(username, sessionGeneration);
      if (!lifecycle.isActive(sessionGeneration)) return null;
      return request();
    }
  }

  async function loadPublicChannels(query = '') {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return [];

    const requestId = publicChannelRequestRef.current + 1;
    publicChannelRequestRef.current = requestId;
    setChannelsLoading(true);
    try {
      const loadedChannels = await requestChannelApi(
        () => listPublicChannelsRequest(sessionTokenRef.current, { query }),
        sessionGeneration,
      );
      if (
        loadedChannels == null ||
        !lifecycle.isActive(sessionGeneration) ||
        requestId !== publicChannelRequestRef.current
      ) return [];

      setPublicChannels(loadedChannels);
      return loadedChannels;
    } catch (error) {
      if (
        lifecycle.isActive(sessionGeneration) &&
        requestId === publicChannelRequestRef.current
      ) {
        console.error('[Channels] Не удалось загрузить публичные каналы', error);
        showNotification(
          error.message || 'Не удалось загрузить публичные каналы.',
          'error',
        );
      }
      return [];
    } finally {
      if (
        lifecycle.isActive(sessionGeneration) &&
        requestId === publicChannelRequestRef.current
      ) {
        setChannelsLoading(false);
      }
    }
  }

  async function loadMyChannels() {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return [];

    try {
      const loadedChannels = await requestChannelApi(
        () => listMyChannelsRequest(sessionTokenRef.current),
        sessionGeneration,
      );
      if (loadedChannels == null || !lifecycle.isActive(sessionGeneration)) return [];
      setMyChannels(loadedChannels);
      return loadedChannels;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Channels] Не удалось загрузить мои каналы', error);
        showNotification(
          error.message || 'Не удалось загрузить ваши каналы.',
          'error',
        );
      }
      return [];
    }
  }

  async function createChannel(data) {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return null;

    setChannelActions((current) => ({ ...current, create: 'creating' }));
    try {
      const channel = await requestChannelApi(
        () => createChannelRequest(sessionTokenRef.current, data),
        sessionGeneration,
      );
      if (channel == null || !lifecycle.isActive(sessionGeneration)) return null;

      setMyChannels((current) => upsertChannel(current, channel));
      if (channel.visibility === 'public') {
        setPublicChannels((current) => upsertChannel(current, channel));
      }
      showNotification(`Канал «${channel.title}» создан.`, 'success');
      return channel;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Channels] Не удалось создать канал', error);
        showNotification(error.message || 'Не удалось создать канал.', 'error');
      }
      return null;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setChannelActions((current) => {
          const next = { ...current };
          delete next.create;
          return next;
        });
      }
    }
  }

  async function subscribeToChannel(slug) {
    if (!slug) return null;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return null;

    const actionKey = `subscribe:${slug}`;
    setChannelActions((current) => ({ ...current, [actionKey]: 'subscribing' }));
    try {
      const channel = await requestChannelApi(
        () => subscribeToChannelRequest(sessionTokenRef.current, slug),
        sessionGeneration,
      );
      if (channel == null || !lifecycle.isActive(sessionGeneration)) return null;

      setPublicChannels((current) => upsertChannel(current, channel));
      setMyChannels((current) => upsertChannel(current, channel));
      showNotification(`Вы подписались на «${channel.title}».`, 'success');
      return channel;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Channels] Не удалось подписаться на канал', error);
        showNotification(error.message || 'Не удалось подписаться на канал.', 'error');
      }
      return null;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setChannelActions((current) => {
          const next = { ...current };
          delete next[actionKey];
          return next;
        });
      }
    }
  }

  async function unsubscribeFromChannel(slug) {
    if (!slug) return false;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    const actionKey = `unsubscribe:${slug}`;
    setChannelActions((current) => ({ ...current, [actionKey]: 'unsubscribing' }));
    try {
      await requestChannelApi(
        () => unsubscribeFromChannelRequest(sessionTokenRef.current, slug),
        sessionGeneration,
      );
      if (!lifecycle.isActive(sessionGeneration)) return false;

      setMyChannels((current) => current.filter((channel) => channel.slug !== slug));
      setPublicChannels((current) => current.map((channel) => (
        channel.slug === slug
          ? { ...channel, is_subscribed: false, role: null }
          : channel
      )));
      showNotification('Подписка на канал отменена.', 'success');
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Channels] Не удалось отменить подписку', error);
        showNotification(error.message || 'Не удалось отменить подписку.', 'error');
      }
      return false;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setChannelActions((current) => {
          const next = { ...current };
          delete next[actionKey];
          return next;
        });
      }
    }
  }

  async function loadChannelPosts(slug) {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration) || !slug) return null;

    try {
      const posts = await requestChannelApi(
        () => listChannelPostsRequest(sessionTokenRef.current, slug),
        sessionGeneration,
      );
      return lifecycle.isActive(sessionGeneration) ? posts : null;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Channels] Не удалось загрузить публикации', error);
        showNotification(error.message || 'Не удалось загрузить публикации.', 'error');
      }
      return null;
    }
  }

  async function publishChannelPost(slug, data) {
    if (!slug) return null;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return null;

    const actionKey = `post:${slug}`;
    setChannelActions((current) => ({ ...current, [actionKey]: 'publishing' }));
    try {
      const post = await requestChannelApi(
        () => publishChannelPostRequest(sessionTokenRef.current, slug, data),
        sessionGeneration,
      );
      if (post == null || !lifecycle.isActive(sessionGeneration)) return null;
      showNotification('Публикация отправлена.', 'success');
      return post;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Channels] Не удалось опубликовать запись', error);
        showNotification(error.message || 'Не удалось опубликовать запись.', 'error');
      }
      return null;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setChannelActions((current) => {
          const next = { ...current };
          delete next[actionKey];
          return next;
        });
      }
    }
  }

  async function toggleChannelPostReaction(slug, postId, reaction) {
    if (!slug || !Number.isInteger(postId)) return null;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return null;

    const actionKey = `reaction:${slug}:${postId}`;
    setChannelActions((current) => ({ ...current, [actionKey]: 'updating' }));
    try {
      const summary = await requestChannelApi(
        () => toggleChannelPostReactionRequest(
          sessionTokenRef.current,
          slug,
          postId,
          reaction,
        ),
        sessionGeneration,
      );
      return lifecycle.isActive(sessionGeneration) ? summary : null;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Channels] Не удалось обновить реакцию', error);
        showNotification(error.message || 'Не удалось обновить реакцию.', 'error');
      }
      return null;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setChannelActions((current) => {
          const next = { ...current };
          delete next[actionKey];
          return next;
        });
      }
    }
  }

  async function rotateE2EEKey(accountPassword) {
    if (!accountPassword) return false;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (
      !lifecycle.isActive(sessionGeneration) ||
      !sessionTokenRef.current ||
      !myKeysRef.current.privateKey ||
      !myKeysRef.current.keyId
    ) return false;

    try {
      const keyMaterial = await generateE2EEKeyMaterial(accountPassword);
      if (!lifecycle.isActive(sessionGeneration)) return false;

      const requestRotation = () => rotateE2EEKeyRequest(
        sessionTokenRef.current,
        accountPassword,
        keyMaterial.publicKey,
        keyMaterial.keyEnvelope,
      );
      let rotation;

      try {
        rotation = await requestRotation();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return false;
        rotation = await requestRotation();
      }

      if (!lifecycle.isActive(sessionGeneration)) return false;
      const privateKeys = new Map(myKeysRef.current.privateKeys);
      privateKeys.set(rotation.activeKey.key_id, keyMaterial.privateKey);
      setUnlockedKeyring({
        activeKey: {
          keyId: rotation.activeKey.key_id,
          publicKey: rotation.activeKey.public_key,
          privateKey: keyMaterial.privateKey,
        },
        privateKeys,
      });
      showNotification(
        'E2EE-ключ обновлён. Предыдущий ключ сохранён для истории.',
        'success',
      );
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[E2EE] Не удалось обновить ключ', error);
        showNotification(
          error.message || 'Не удалось обновить E2EE-ключ.',
          'error',
        );
      }
      return false;
    }
  }

  async function saveChatPreference(partner, updates) {
    if (!partner || Object.keys(updates).length === 0) return false;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    setChatPreferenceSaving((current) => ({
      ...current,
      [partner]: true,
    }));
    try {
      const requestUpdate = () => updateChatPreference(
        sessionTokenRef.current,
        partner,
        updates,
      );
      let preference;

      try {
        preference = await requestUpdate();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return false;
        preference = await requestUpdate();
      }

      if (!lifecycle.isActive(sessionGeneration)) return false;
      setChatPreferences((current) => {
        const next = { ...current, [partner]: preference };
        chatPreferencesRef.current = next;
        return next;
      });

      if (preference.archived) {
        setActiveChatUser((current) => (current === partner ? '' : current));
      }

      let notice = 'Настройки чата сохранены.';
      if ('pinned' in updates) {
        notice = preference.pinned ? 'Чат закреплён.' : 'Чат откреплён.';
      } else if ('muted' in updates) {
        notice = preference.muted
          ? 'Уведомления для чата выключены.'
          : 'Уведомления для чата включены.';
      } else if ('archived' in updates) {
        notice = preference.archived
          ? 'Чат перемещён в архив.'
          : 'Чат возвращён из архива.';
      }
      showNotification(notice, 'success');
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error(
          '[Chat Preferences] Не удалось сохранить настройку чата',
          error,
        );
        showNotification('Не удалось сохранить настройку чата.', 'error');
      }
      return false;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setChatPreferenceSaving((current) => {
          const next = { ...current };
          delete next[partner];
          return next;
        });
      }
    }
  }

  async function loadSessions() {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return;

    setSessionsLoading(true);
    try {
      const requestSessions = () => listActiveSessions(sessionTokenRef.current);
      let data;

      try {
        data = await requestSessions();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return;
        data = await requestSessions();
      }

      if (lifecycle.isActive(sessionGeneration)) {
        setSessions(data);
      }
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[AUTH] Не удалось получить список сессий', error);
        showNotification('Не удалось загрузить активные сессии.', 'error');
      }
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setSessionsLoading(false);
      }
    }
  }

  async function revokeDeviceSession(sessionId) {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    try {
      await revokeDeviceSessionRequest(sessionTokenRef.current, sessionId);
      if (lifecycle.isActive(sessionGeneration)) {
        setSessions((current) => current.filter((item) => item.id !== sessionId));
        showNotification('Сессия на устройстве завершена.', 'success');
      }
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[AUTH] Не удалось завершить сессию', error);
        showNotification('Не удалось завершить выбранную сессию.', 'error');
      }
      return false;
    }
  }

  async function revokeOtherDeviceSessions() {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    try {
      const revokedSessionIds = await revokeOtherSessions(sessionTokenRef.current);
      if (lifecycle.isActive(sessionGeneration)) {
        const revokedSessionIdSet = new Set(revokedSessionIds);
        setSessions((current) => current.filter(
          (item) => item.current || !revokedSessionIdSet.has(item.id),
        ));
        showNotification(
          revokedSessionIds.length > 0
            ? 'Все другие сессии завершены.'
            : 'Других активных сессий нет.',
          'success',
        );
      }
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[AUTH] Не удалось завершить другие сессии', error);
        showNotification('Не удалось завершить другие сессии.', 'error');
      }
      return false;
    }
  }

  function sendReadReceipt(senderUsername) {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();

    if (
      lifecycle.isActive(sessionGeneration) &&
      wsRef.current?.readyState === WebSocket.OPEN
    ) {
      try {
        const readAt = new Date().toISOString();
        wsRef.current.send(JSON.stringify({
          type: 'read_receipt',
          sender: senderUsername,
        }));
        updateMessageEvents((events) => events.map((event) => (
          event.from === senderUsername && event.to === username
            ? {
                ...event,
                status: advanceMessageStatus(event.status, 'read'),
                readAt,
              }
            : event
        )));
        setUnreadCounts((current) => ({
          ...current,
          [senderUsername]: 0,
        }));
      } catch (error) {
        console.warn('[WS] Не удалось отправить подтверждение прочтения', error);
      }
    }
  }

  function flushDeliveryReceipts(socket) {
    if (socket?.readyState !== WebSocket.OPEN) return;

    for (const [messageId, clientId] of deliveryReceiptQueueRef.current) {
      try {
        socket.send(JSON.stringify({
          type: 'delivery_receipt',
          message_id: messageId,
          client_id: clientId,
        }));
        deliveryReceiptQueueRef.current.delete(messageId);
      } catch (error) {
        console.warn('[WS] Подтверждение доставки осталось в очереди', error);
        return;
      }
    }
  }

  function queueDeliveryReceipt(messageId, clientId) {
    if (!Number.isInteger(messageId)) return;
    deliveryReceiptQueueRef.current.set(messageId, clientId ?? null);
    flushDeliveryReceipts(wsRef.current);
  }

  async function requestHistoryPage(
    accessToken,
    beforeId = null,
    { unreadOnly = false, limit = HISTORY_PAGE_SIZE } = {},
  ) {
    const query = new URLSearchParams({ limit: String(limit) });
    if (beforeId) query.set('before_id', String(beforeId));
    if (unreadOnly) query.set('unread_only', 'true');

    const response = await fetch(`/history/page?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  async function requestUnreadHistoryRows(accessToken, sessionGeneration) {
    const rows = [];
    const seenCursors = new Set();
    let beforeId = null;

    do {
      const page = await requestHistoryPage(accessToken, beforeId, {
        unreadOnly: true,
        limit: UNREAD_HISTORY_PAGE_SIZE,
      });
      if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return [];

      rows.push(...(page.messages ?? []));
      const nextBeforeId = page.next_before_id ?? null;
      if (!nextBeforeId || seenCursors.has(nextBeforeId)) break;
      seenCursors.add(nextBeforeId);
      beforeId = nextBeforeId;
    } while (beforeId);

    return rows;
  }

  async function cachePartnerNames(partners, sessionGeneration) {
    const newProfilesToCache = [];
    await Promise.all(partners.map(async (partner) => {
      if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return;
      if (userProfilesRef.current[partner]) return;

      try {
        const response = await fetch(`/user/${partner}`);
        if (!response.ok) return;
        const userData = await response.json();
        newProfilesToCache.push(userData);
      } catch (error) {
        console.error('[History] Не удалось загрузить имя пользователя', error);
      }
    }));

    if (
      sessionLifecycleRef.current.isActive(sessionGeneration) &&
      newProfilesToCache.length > 0
    ) {
      rememberUserProfiles(newProfilesToCache);
    }
  }

  async function decryptHistoryEvents(
    encryptedMessages,
    myPrivateKey,
    currentUsername,
    sessionGeneration,
  ) {
    const decryptedEvents = [];
    const partnerProfiles = new Map();
    const packetKeys = new Map();

    for (const encryptedMessage of encryptedMessages) {
      if (!sessionLifecycleRef.current.isActive(sessionGeneration)) break;

      try {
        const { privateKey: messagePrivateKey, references } = getPrivateKeyForMessage(
          encryptedMessage,
          currentUsername,
          myPrivateKey,
        );
        if (!messagePrivateKey) {
          console.warn(
            '[History] Не найден разблокированный ключ для E2EE-пакета',
            { messageId: encryptedMessage.id, version: encryptedMessage.version },
          );
          continue;
        }

        let verifiedContact = null;
        if (references) {
          verifiedContact = await resolveV2PacketContactKey(
            encryptedMessage,
            currentUsername,
            sessionGeneration,
            partnerProfiles,
            packetKeys,
          );
          if (!sessionLifecycleRef.current.isActive(sessionGeneration)) break;
          if (!verifiedContact || verifiedContact.keyTrust.status === 'changed') {
            continue;
          }
        } else if (encryptedMessage.from !== currentUsername) {
          verifiedContact = await resolveContactKey(
            encryptedMessage.from,
            currentUsername,
            sessionGeneration,
            partnerProfiles,
          );
          if (!sessionLifecycleRef.current.isActive(sessionGeneration)) break;
          if (!verifiedContact || verifiedContact.keyTrust.status === 'changed') {
            continue;
          }
        }

        const decryptedText = await decryptMessagePacket(
          encryptedMessage,
          messagePrivateKey,
          currentUsername,
          verifiedContact?.profile,
        );
        const createdAt = encryptedMessage.created_at ?? null;
        decryptedEvents.push(parseMessageEvent(decryptedText, {
          id: encryptedMessage.id || crypto.randomUUID(),
          serverId: encryptedMessage.id,
          clientId: encryptedMessage.client_id ?? null,
          from: encryptedMessage.from,
          to: encryptedMessage.to,
          createdAt,
          deliveredAt: encryptedMessage.delivered_at ?? null,
          readAt: encryptedMessage.read_at ?? null,
          time: formatMessageTime(createdAt, encryptedMessage.time),
          status: encryptedMessage.status || 'sent',
        }));
        if (Number.isInteger(encryptedMessage.id)) {
          receivedMessageIdsRef.current.add(encryptedMessage.id);
        }

        if (
          encryptedMessage.from !== currentUsername &&
          encryptedMessage.status === 'sent'
        ) {
          queueDeliveryReceipt(
            encryptedMessage.id,
            encryptedMessage.client_id,
          );
        }
      } catch (decryptError) {
        console.error(
          `[History] Не удалось расшифровать сообщение ${encryptedMessage.id}:`,
          decryptError,
        );
      }
    }

    return decryptedEvents;
  }

  async function syncCloudHistory(
    myPrivateKey,
    currentUsername,
    accessToken,
    sessionGeneration,
  ) {
    historyLoadingRef.current = true;
    setHistoryLoading(true);
    try {
      if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return;

      if (!myPrivateKey || !accessToken) {
        console.error('[History] Ключ или активная сессия отсутствуют');
        return;
      }

      const [page, preferenceList] = await Promise.all([
        requestHistoryPage(accessToken),
        listChatPreferences(accessToken).catch((error) => {
          console.error(
            '[Chat Preferences] Не удалось загрузить настройки чатов',
            error,
          );
          return [];
        }),
      ]);
      if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return;

      const historyPartnerList = page.chat_partners ?? [];
      const preferencePartners = preferenceList.map(
        (preference) => preference.partner,
      );
      const partners = Array.from(new Set([
        ...historyPartnerList,
        ...preferencePartners,
      ]));
      await cachePartnerNames(partners, sessionGeneration);

      let encryptedRows = page.messages ?? [];
      if (!hasLoadedAllUnreadEventRows(
        encryptedRows,
        currentUsername,
        page.unread_counts,
      )) {
        const unreadRows = await requestUnreadHistoryRows(
          accessToken,
          sessionGeneration,
        );
        encryptedRows = mergeEncryptedHistoryRows(
          encryptedRows,
          unreadRows,
        );
      }

      const decryptedEvents = await decryptHistoryEvents(
        encryptedRows,
        myPrivateKey,
        currentUsername,
        sessionGeneration,
      );

      if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return;

      historyBeforeIdRef.current = page.next_before_id ?? null;
      setHasOlderMessages(Boolean(page.next_before_id));
      const indexedPreferences = indexChatPreferences(preferenceList);
      chatPreferencesRef.current = indexedPreferences;
      setChatPreferences(indexedPreferences);
      setHistoryPartners(historyPartnerList);
      setChatPartners(partners);
      const messages = commitMessageEvents(
        decryptedEvents,
        currentUsername,
      );
      setUnreadCounts(
        buildUnreadMessageCounts(messages, currentUsername),
      );

      console.log('[History] Последняя страница восстановлена', {
        messages: materializeMessageEvents(
          decryptedEvents,
          currentUsername,
        ).length,
        chats: partners.length,
      });
    } catch (error) {
      if (sessionLifecycleRef.current.isActive(sessionGeneration)) {
        console.error('[History] Ошибка синхронизации:', error);
        showNotification('Не удалось загрузить историю сообщений.', 'error');
      }
    } finally {
      historyLoadingRef.current = false;
      if (sessionLifecycleRef.current.isActive(sessionGeneration)) {
        setHistoryLoading(false);
      }
    }
  }

  async function loadOlderMessages() {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    const beforeId = historyBeforeIdRef.current;
    const privateKey = myKeysRef.current.privateKey;
    const accessToken = sessionTokenRef.current;
    if (
      !lifecycle.isActive(sessionGeneration) ||
      !beforeId ||
      !privateKey ||
      !accessToken ||
      historyLoadingRef.current
    ) return;

    historyLoadingRef.current = true;
    setHistoryLoading(true);
    try {
      const page = await requestHistoryPage(accessToken, beforeId);
      if (!lifecycle.isActive(sessionGeneration)) return;

      const decryptedEvents = await decryptHistoryEvents(
        page.messages ?? [],
        privateKey,
        username,
        sessionGeneration,
      );
      if (!lifecycle.isActive(sessionGeneration)) return;

      historyBeforeIdRef.current = page.next_before_id ?? null;
      setHasOlderMessages(Boolean(page.next_before_id));
      const knownServerIds = new Set(
        messageEventsRef.current.map((item) => item.serverId),
      );
      const knownEventIds = new Set(
        messageEventsRef.current.map((item) => item.eventId),
      );
      const olderEvents = decryptedEvents.filter(
        (item) => (
          !knownServerIds.has(item.serverId) &&
          !knownEventIds.has(item.eventId)
        ),
      );
      const messages = commitMessageEvents(
        sortMessageEventsByServerOrder([
          ...olderEvents,
          ...messageEventsRef.current,
        ]),
        username,
      );
      setUnreadCounts(buildUnreadMessageCounts(messages, username));
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[History] Ошибка загрузки старых сообщений:', error);
        showNotification('Не удалось загрузить предыдущие сообщения.', 'error');
      }
    } finally {
      historyLoadingRef.current = false;
      if (lifecycle.isActive(sessionGeneration)) {
        setHistoryLoading(false);
      }
    }
  }

  const handleAuth = async () => {
    if (!username || !password) return;

    if (sessionRevocationPromiseRef.current) {
      await sessionRevocationPromiseRef.current;
    }

    if (isRegMode) {
      if (!email || !confirmPassword) return;
      if (password !== confirmPassword) {
        showNotification("Пароли не совпадают", "error");
        return;
      }
      try {
        const {
          publicKey: publicKeyJwk,
          keyEnvelope,
          privateKey: sessionPrivateKey,
        } = await generateE2EEKeyMaterial(password);

        const resp = await fetch(`/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: username,
            display_name: username,
            email: email,
            password: password,
            bio: bio,
            public_key: publicKeyJwk,
            key_envelope: keyEnvelope,
          }),
        });

        if (!resp.ok) {
          const data = await resp.json();
          showNotification(data.detail || "Ошибка регистрации", "error");
          return;
        }

        showNotification("Регистрация успешна! Входим...", "success");

        const loginResp = await fetch(`/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            username: username,
            password: password,
          }),
        });

        let autoLoginSucceeded = false;

        if (loginResp.ok) {
          const loginData = await loginResp.json();
          const loggedUser = loginData.user;
          try {
            const userData = await fetchKeyEnvelope(loginData.access_token);
            const [generatedFingerprint, storedFingerprint] = await Promise.all([
              getPublicKeyFingerprint(publicKeyJwk),
              getPublicKeyFingerprint(userData.public_key),
            ]);
            if (generatedFingerprint !== storedFingerprint) {
              throw new Error('Публичный E2EE-ключ регистрации не совпадает с ключом аккаунта');
            }
            setUnlockedActiveKey({
              keyId: userData.key_id,
              publicKey: userData.public_key,
              privateKey: sessionPrivateKey,
            });
          } catch (keyError) {
            clearInMemoryKeys();
            console.error('[Registration] Не удалось подтвердить ключи нового аккаунта', keyError);
            showNotification(
              'Аккаунт создан, но ключи не удалось безопасно подтвердить. Выполните вход заново.',
              'error',
            );
            try {
              await revokeSession(loginData.access_token);
            } catch (revokeError) {
              console.warn('[AUTH] Не удалось отозвать незавершённую сессию', revokeError);
            }
            setIsRegMode(false);
            setPassword('');
            setConfirmPassword('');
            return;
          }
          const sessionGeneration = beginSession();

          setUserId(loggedUser.id);
          sessionTokenRef.current = loginData.access_token;
          setUsername(loggedUser.username);
          setDisplayName(loggedUser.display_name || loggedUser.username);
          setEmail(loggedUser.email || '');
          setBio(loggedUser.bio || DEFAULT_BIO);
          setAvatarUrl(loggedUser.avatar_url || '');
          rememberUserProfiles([loggedUser]);
          setIsLoggedIn(true);

          scheduleSessionRefresh(
            loggedUser.username,
            sessionGeneration,
            loginData.expires_in,
          );

          initWebSocket(
            loggedUser.username,
            loginData.access_token,
            sessionGeneration
          );

          showNotification("Добро пожаловать!", "success");
          autoLoginSucceeded = true;
        } else {
          showNotification(
            "Аккаунт создан. Выполните вход.",
            "success"
          );
        }

        setIsRegMode(false);
        if (!autoLoginSucceeded) {
          clearInMemoryKeys();
          setUsername('');
          setDisplayName('');
          setEmail('');
        }
        setPassword('');
        setConfirmPassword('');
      } catch (err) {
        showNotification(`Ошибка при регистрации: ${err.message}`, "error");
      }
    } else {
      try {
        const resp = await fetch(`/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            username: username,
            password: password,
          }),
        });

        if (resp.status === 403) {
          showNotification("Аккаунт не верифицирован. Проверьте почту.", "error");
          return;
        }

        if (!resp.ok) {
          const data = await resp.json();
          showNotification(data.detail || "Ошибка входа", "error");
          return;
        }

        const data = await resp.json();
        const loggedUser = data.user;
        clearInMemoryKeys();

        // Попытка восстановить privateKey из зашифрованных данных
        try {
          const keyEnvelopes = await fetchKeyEnvelopes(data.access_token);
          const {
            activeKey,
            privateKeys,
            migratedEnvelope,
          } = await unlockSessionKeyring(
            keyEnvelopes,
            password,
            loggedUser.username,
          );

          setUnlockedKeyring({ activeKey, privateKeys });

          if (migratedEnvelope) {
            try {
              await updateKeyEnvelope(
                data.access_token,
                password,
                migratedEnvelope
              );
            } catch (migrationError) {
              console.warn(
                '[Login] Защита старого ключа будет обновлена при следующем входе:',
                migrationError
              );
            }
          }
        } catch (keyErr) {
          console.error('[Login] Ошибка восстановления приватного ключа:', keyErr);
          clearInMemoryKeys();
          showNotification(
            'Не удалось разблокировать ключи аккаунта. Вход остановлен.',
            'error'
          );
          try {
            await revokeSession(data.access_token);
          } catch (revokeError) {
            console.warn('[AUTH] Не удалось отозвать незавершённую сессию', revokeError);
          }
          return;
        }

        const sessionGeneration = beginSession();

        setUserId(loggedUser.id);
        sessionTokenRef.current = data.access_token;
        setUsername(loggedUser.username);
        setDisplayName(loggedUser.display_name || loggedUser.username);
        setEmail(loggedUser.email || '');
        setBio(loggedUser.bio || DEFAULT_BIO);
        setAvatarUrl(loggedUser.avatar_url || '');
        rememberUserProfiles([loggedUser]);
        setIsLoggedIn(true);

        scheduleSessionRefresh(
          loggedUser.username,
          sessionGeneration,
          data.expires_in,
        );

        await syncCloudHistory(
          myKeysRef.current.privateKey,
          loggedUser.username,
          data.access_token,
          sessionGeneration
        );

        if (!sessionLifecycleRef.current.isActive(sessionGeneration)) return;

        initWebSocket(loggedUser.username, data.access_token, sessionGeneration);
        setPassword('');
        showNotification(
          `Добро пожаловать, ${loggedUser.display_name || loggedUser.username}!`,
          "success"
        );
      } catch {
        showNotification("Ошибка сети при входе", "error");
      }
    }
  };

  function initWebSocket(user, token, sessionGeneration) {
    const lifecycle = sessionLifecycleRef.current;

    if (
      !token ||
      sessionTokenRef.current !== token ||
      !lifecycle.isActive(sessionGeneration)
    ) {
      setWsStatus('offline');
      return;
    }

    const previousWebSocket = wsRef.current;
    if (
      previousWebSocket &&
      (previousWebSocket.readyState === WebSocket.OPEN ||
        previousWebSocket.readyState === WebSocket.CONNECTING)
    ) {
      try {
        previousWebSocket.close(1000, 'Replacing connection');
      } catch (error) {
        console.warn('[WS] Не удалось заменить соединение', error);
      }
    }

    const wsUrl = buildWebSocketUrl();
    const ws = new WebSocket(wsUrl, buildWebSocketProtocols(token));
    wsRef.current = ws;

    const isCurrentSocket = () =>
      lifecycle.isActive(sessionGeneration) &&
      sessionTokenRef.current === token &&
      wsRef.current === ws;

    ws.onopen = () => {
      if (!isCurrentSocket()) {
        ws.close(1000, 'Stale session');
        return;
      }

      console.log(`[WS] Соединение установлено: ${user}`);
      setWsStatus('online');

      for (const queued of outboundQueueRef.current.values()) {
        if (!isCurrentSocket()) return;

        try {
          ws.send(JSON.stringify(serializeOutboundPacket(queued)));
        } catch (error) {
          console.warn('[WS] Сообщение осталось в очереди подтверждения', error);
          return;
        }
      }

      flushDeliveryReceipts(ws);
    };

    ws.onclose = (event) => {
      if (!isCurrentSocket()) return;

      wsRef.current = null;
      audioCall.endAudioCall({ reason: 'ended', announce: false });
      setWsStatus('offline');
      if (event.code === 1008) {
        void refreshAccessToken(user, sessionGeneration);
        return;
      }
      lifecycle.scheduleReconnect(
        sessionGeneration,
        () => initWebSocket(user, token, sessionGeneration),
        4000
      );
    };

    ws.onerror = (error) => {
      if (isCurrentSocket()) {
        console.error('[WS] Ошибка соединения:', error);
      }
    };

    ws.onmessage = async (event) => {
      if (!isCurrentSocket()) return;

      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        console.error('[WS] Невалидный JSON:', event.data);
        return;
      }

      if (data.type === 'call_rejected') {
        audioCall.handleCallRejection(data);
        return;
      }

      if (CALL_SIGNAL_TYPES.has(data.type)) {
        await audioCall.handleIncomingCallSignal(data);
        return;
      }

      if (data.type === "read_receipt_update") {
        if (!isCurrentSocket()) return;
        updateMessageEvents((events) => events.map((eventItem) => (
          eventItem.from === user && eventItem.to === data.reader
            ? {
                ...eventItem,
                status: advanceMessageStatus(eventItem.status, 'read'),
                readAt: data.read_at ?? eventItem.readAt,
              }
            : eventItem
        )), user);
        return;
      }

      if (data.type === 'conversation_deleted') {
        removeConversationFromMemory(data.partner);
        showNotification('Диалог удалён у обоих участников.', 'info');
        return;
      }

      if (data.type === 'message_ack') {
        outboundQueueRef.current.delete(data.client_id);
        const attachmentToDelete = pendingAttachmentDeletesRef.current.get(
          data.client_id,
        );
        pendingAttachmentDeletesRef.current.delete(data.client_id);
        if (attachmentToDelete) {
          void removeEncryptedAttachment(
            attachmentToDelete,
            sessionGeneration,
          );
        }
        updateMessageEvents((events) => events.map((item) => (
          item.clientId === data.client_id
            ? {
                ...item,
                serverId: data.message_id,
                createdAt: data.created_at ?? item.createdAt,
                time: formatMessageTime(data.created_at, item.time),
                status: advanceMessageStatus(item.status, 'sent'),
              }
            : item
        )), user);
        return;
      }

      if (data.type === 'delivery_receipt_update') {
        updateMessageEvents((events) => events.map((item) => {
          const matchesServerId = item.serverId === data.message_id;
          const matchesClientId = data.client_id != null &&
            item.clientId === data.client_id;
          if (!matchesServerId && !matchesClientId) return item;

          return {
            ...item,
            serverId: data.message_id,
            deliveredAt: data.delivered_at ?? item.deliveredAt,
            status: advanceMessageStatus(item.status, 'delivered'),
          };
        }), user);
        return;
      }

      if (data.type === 'message_rejected') {
        outboundQueueRef.current.delete(data.client_id);
        updateMessageEvents((events) => events.map((item) => (
          item.clientId === data.client_id
            ? { ...item, status: 'error' }
            : item
        )), user);
        showNotification(
          data.code === 'recipient-key-is-not-active' ||
            data.code === 'sender-key-is-not-active'
            ? 'Ключ контакта изменился. Сверьте его и отправьте сообщение повторно.'
            : 'Сервер отклонил E2EE-пакет. Сообщение не отправлено.',
          'error',
        );
        return;
      }

      if (
        Number.isInteger(data.id) &&
        receivedMessageIdsRef.current.has(data.id)
      ) {
        queueDeliveryReceipt(data.id, data.client_id);
        return;
      }

      try {
        const { privateKey, references } = getPrivateKeyForMessage(
          data,
          user,
          myKeysRef.current.privateKey,
        );
        if (!privateKey) {
          console.warn('[WS] Не найден разблокированный ключ для E2EE-пакета', {
            messageId: data.id,
            version: data.version,
          });
          return;
        }

        const verifiedContact = references
          ? await resolveV2PacketContactKey(
            data,
            user,
            sessionGeneration,
          )
          : await resolveContactKey(
            data.from,
            user,
            sessionGeneration,
          );
        if (!isCurrentSocket()) return;
        const senderName = verifiedContact?.profile.display_name || data.from;
        if (!userCacheRef.current[data.from]) {
          setUserCache(prev => ({ ...prev, [data.from]: senderName }));
        }
        if (verifiedContact?.profile) {
          rememberUserProfiles([verifiedContact.profile]);
        }
        setChatPartners(prev => prev.includes(data.from) ? prev : [...prev, data.from]);
        setHistoryPartners((current) => (
          current.includes(data.from) ? current : [...current, data.from]
        ));
        if (!verifiedContact || verifiedContact.keyTrust.status === 'changed') {
          const warningId = `${data.from}:${verifiedContact?.keyFingerprint || ''}`;
          if (!contactKeyWarningNotifiedRef.current.has(warningId)) {
            contactKeyWarningNotifiedRef.current.add(warningId);
            showNotification(
              'Ключ контакта изменился. Входящие сообщения не расшифровываются до проверки.',
              'error',
              'Требуется проверка E2EE-ключа',
            );
          }
          return;
        }

        const plaintext = await decryptMessagePacket(
          data,
          privateKey,
          user,
          verifiedContact.profile,
        );
        if (!isCurrentSocket()) return;

        const createdAt = data.created_at ?? new Date().toISOString();
        const deliveredAt = data.delivered_at ?? new Date().toISOString();
        const incomingEvent = parseMessageEvent(plaintext, {
          id: data.id,
          serverId: data.id,
          clientId: data.client_id ?? null,
          from: data.from,
          to: user,
          createdAt,
          deliveredAt,
          readAt: null,
          time: formatMessageTime(createdAt, data.time),
          status: 'delivered',
        });
        if (Number.isInteger(data.id)) {
          receivedMessageIdsRef.current.add(data.id);
        }
        const isActiveConversation = activeChatUserRef.current === data.from;
        const messages = updateMessageEvents(
          (events) => [...events, incomingEvent],
          user,
        );
        if (!isActiveConversation) {
          setUnreadCounts(buildUnreadMessageCounts(messages, user));
        }

        queueDeliveryReceipt(data.id, data.client_id);

        if (isActiveConversation) {
          sendReadReceipt(data.from);
        }

        if (!chatPreferencesRef.current[data.from]?.muted) {
          // playNotificationSound(); // временно отключено
          showNotification(
            getMessageEventNotification(incomingEvent),
            'chat',
            senderName,
          );
        }
      } catch (error) {
        if (!isCurrentSocket()) return;

        console.error(
          '[WS] Ошибка расшифровки входящего сообщения:',
          {
            name: error?.name,
            message: error?.message,
            from: data?.from,
            to: data?.to,
            hasPrivateKey: Boolean(myKeysRef.current?.privateKey)
          },
          error
        );
      }
    };
  }

  async function transmitMessageEvent(
    clientId,
    currentTarget,
    envelope,
    timeString,
    sessionGeneration,
  ) {
    const lifecycle = sessionLifecycleRef.current;
    const { privateKey, keyId: senderKeyId } = myKeysRef.current;

    if (!lifecycle.isActive(sessionGeneration) || !privateKey || !senderKeyId) {
      return false;
    }

    try {
      const verifiedContact = await resolveContactKey(
        currentTarget,
        username,
        sessionGeneration,
      );
      if (!lifecycle.isActive(sessionGeneration) || !verifiedContact) return false;
      if (verifiedContact.keyTrust.status === 'changed') {
        throw new Error('Ключ получателя изменился и требует повторной проверки');
      }
      const targetData = verifiedContact.profile;
      const recipientKeyId = verifiedContact.keyId;
      if (!recipientKeyId) {
        throw new Error('Не найден активный E2EE-ключ получателя');
      }

      const targetPublicKey = await window.crypto.subtle.importKey(
        "jwk", targetData.public_key,
        { name: "ECDH", namedCurve: "P-256" },
        true, []
      );
      const derivedBits = await window.crypto.subtle.deriveBits(
        { name: "ECDH", public: targetPublicKey },
        privateKey,
        256
      );
      const aesKey = await window.crypto.subtle.importKey(
        "raw",
        derivedBits,
        { name: "AES-GCM", length: 256 },
        false, ["encrypt"]
      );
      const iv = window.crypto.getRandomValues(new Uint8Array(12));
      const ciphertextRaw = await window.crypto.subtle.encrypt(
        { name: "AES-GCM", iv }, aesKey,
        new TextEncoder().encode(serializeMessageEnvelope(envelope))
      );
      const ciphertextBase64 = arrayBufferToBase64(ciphertextRaw);
      const ivBase64 = arrayBufferToBase64(iv);

      if (!lifecycle.isActive(sessionGeneration)) return false;

      const packet = {
        clientId,
        to: currentTarget,
        ciphertext: ciphertextBase64,
        iv: ivBase64,
        time: timeString,
        version: 2,
        senderKeyId,
        recipientKeyId,
      };
      outboundQueueRef.current.set(clientId, packet);

      const currentWebSocket = wsRef.current;
      if (currentWebSocket?.readyState === WebSocket.OPEN) {
        currentWebSocket.send(JSON.stringify(serializeOutboundPacket(packet)));
      }
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        outboundQueueRef.current.delete(clientId);
        pendingAttachmentDeletesRef.current.delete(clientId);
        updateMessageEvents((events) => events.map((item) => (
          item.clientId === clientId
            ? { ...item, status: 'error' }
            : item
        )));
        console.error('[sendMessageEvent] Событие не отправлено:', error);
        showNotification(
          error?.message === 'Ключ получателя изменился и требует повторной проверки'
            ? 'Ключ контакта изменился. Сверьте его в профиле перед отправкой.'
            : envelope.kind === 'message'
              ? 'Сообщение не отправлено. Можно повторить безопасно.'
              : envelope.kind === 'call'
                ? 'Не удалось сохранить запись об аудиозвонке.'
              : 'Действие с сообщением не отправлено.',
          'error',
        );
      }
      return false;
    }
  }

  function queueMessageEventTransmission(
    clientId,
    currentTarget,
    envelope,
    timeString,
  ) {
    const sessionGeneration = sessionLifecycleRef.current.currentGeneration();
    return messageEventQueueRef.current.enqueue(() => transmitMessageEvent(
      clientId,
      currentTarget,
      envelope,
      timeString,
      sessionGeneration,
    ));
  }

  function enqueueMessageEvent(currentTarget, envelope) {
    const createdAt = new Date().toISOString();
    const timeString = formatMessageTime(createdAt);
    const optimisticEvent = parseMessageEvent(
      serializeMessageEnvelope(envelope),
      {
        id: envelope.event_id,
        serverId: null,
        clientId: envelope.event_id,
        from: username,
        to: currentTarget,
        createdAt,
        deliveredAt: null,
        readAt: null,
        time: timeString,
        status: 'sending',
      },
    );
    updateMessageEvents((events) => [...events, optimisticEvent]);
    setChatPartners((current) => (
      current.includes(currentTarget) ? current : [...current, currentTarget]
    ));
    setHistoryPartners((current) => (
      current.includes(currentTarget) ? current : [...current, currentTarget]
    ));
    void queueMessageEventTransmission(
      envelope.event_id,
      currentTarget,
      envelope,
      timeString,
    );
    return envelope.event_id;
  }

  function recordCallEvent({
    callId = null,
    peer,
    phase,
    mediaType = 'audio',
    durationSeconds = null,
  }) {
    const currentTarget = String(peer || '').trim().toLowerCase();
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (
      !currentTarget ||
      !lifecycle.isActive(sessionGeneration) ||
      !myKeysRef.current.privateKey ||
      !myKeysRef.current.keyId ||
      isContactKeyVerificationRequired(currentTarget)
    ) return false;

    try {
      const eventId = window.crypto.randomUUID();
      enqueueMessageEvent(
        currentTarget,
        createCallEnvelope({
          eventId,
          callId,
          phase,
          mediaType,
          durationSeconds,
        }),
      );
      return eventId;
    } catch (error) {
      console.warn('[Call] Не удалось подготовить запись о звонке', error);
      return false;
    }
  }

  function isContactKeyVerificationRequired(partnerUsername) {
    return Boolean(contactKeyWarnings[partnerUsername]);
  }

  function notifyContactKeyVerificationRequired() {
    showNotification(
      'Ключ контакта изменился. Сверьте его в профиле перед отправкой.',
      'error',
    );
  }

  function sendMessage(currentTarget, textOverride = null, options = {}) {
    const currentMessage = textOverride ?? message;
    if (!currentTarget || !currentMessage.trim()) return false;
    if (isContactKeyVerificationRequired(currentTarget)) {
      notifyContactKeyVerificationRequired();
      return false;
    }

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (
      !lifecycle.isActive(sessionGeneration) ||
      !myKeysRef.current.privateKey ||
      !myKeysRef.current.keyId
    ) return false;

    const eventId = window.crypto.randomUUID();
    const envelope = createMessageEnvelope({
      eventId,
      text: currentMessage,
      replyTo: options.replyTo ?? null,
      forwarded: options.forwarded === true,
    });
    enqueueMessageEvent(currentTarget, envelope);
    setMessage('');
    return eventId;
  }

  async function sendAttachment(
    currentTarget,
    file,
    caption = '',
    options = {},
  ) {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    const accessToken = sessionTokenRef.current;
    if (
      !currentTarget ||
      !file ||
      attachmentUploadOperationRef.current ||
      !accessToken ||
      !myKeysRef.current.privateKey ||
      !myKeysRef.current.keyId ||
      !lifecycle.isActive(sessionGeneration)
    ) return false;

    let verifiedContact;
    try {
      verifiedContact = await resolveContactKey(
        currentTarget,
        username,
        sessionGeneration,
      );
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Attachment] Не удалось проверить ключ получателя', error);
        showNotification('Не удалось проверить ключ получателя.', 'error');
      }
      return false;
    }
    if (!lifecycle.isActive(sessionGeneration) || !verifiedContact) return false;
    if (verifiedContact.keyTrust.status === 'changed') {
      notifyContactKeyVerificationRequired();
      return false;
    }

    const operationId = window.crypto.randomUUID();
    const attachmentId = window.crypto.randomUUID();
    attachmentUploadOperationRef.current = operationId;
    setAttachmentUploading(true);
    let ciphertext = null;
    let attachmentUploaded = false;
    let messageQueued = false;

    try {
      const encrypted = await encryptAttachmentFile(file, attachmentId);
      ciphertext = encrypted.ciphertext;
      if (!lifecycle.isActive(sessionGeneration)) return false;

      const upload = await uploadEncryptedAttachment(
        accessToken,
        currentTarget,
        attachmentId,
        ciphertext,
      );
      attachmentUploaded = true;
      if (!lifecycle.isActive(sessionGeneration)) return false;
      if (
        upload.id !== attachmentId ||
        upload.ciphertext_size !== ciphertext.byteLength
      ) {
        throw new Error('Сервер вернул некорректные данные вложения');
      }

      const eventId = window.crypto.randomUUID();
      enqueueMessageEvent(
        currentTarget,
        createMessageEnvelope({
          eventId,
          text: String(caption ?? '').trim(),
          replyTo: options.replyTo ?? null,
          attachment: encrypted.metadata,
          forwarded: options.forwarded === true,
        }),
      );
      messageQueued = true;
      return eventId;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Attachment] Не удалось отправить вложение', error);
        showNotification(
          error?.message || 'Не удалось отправить вложение.',
          'error',
        );
      }
      return false;
    } finally {
      if (attachmentUploaded && !messageQueued) {
        await deleteEncryptedAttachment(accessToken, attachmentId).catch(
          (cleanupError) => {
            console.warn(
              '[Attachment] Не удалось очистить незавершённую загрузку',
              cleanupError,
            );
          },
        );
      }
      if (ciphertext) new Uint8Array(ciphertext).fill(0);
      if (attachmentUploadOperationRef.current === operationId) {
        attachmentUploadOperationRef.current = null;
        if (lifecycle.isActive(sessionGeneration)) {
          setAttachmentUploading(false);
        }
      }
    }
  }

  async function decryptAttachmentToBlob(
    attachment,
    { notifyOnError = true } = {},
  ) {
    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    const accessToken = sessionTokenRef.current;
    if (
      !attachment?.id ||
      !accessToken ||
      !lifecycle.isActive(sessionGeneration) ||
      attachmentOperationIdsRef.current.has(attachment.id)
    ) return null;

    attachmentOperationIdsRef.current.add(attachment.id);
    setAttachmentProcessing((current) => ({
      ...current,
      [attachment.id]: true,
    }));
    let plaintext = null;

    try {
      const ciphertext = await fetchEncryptedAttachment(
        accessToken,
        attachment.id,
      );
      if (!lifecycle.isActive(sessionGeneration)) return null;

      plaintext = await decryptAttachmentCiphertext(ciphertext, attachment);
      if (!lifecycle.isActive(sessionGeneration)) return null;

      const blob = new Blob([plaintext], {
        type: getVoiceAttachmentMimeType(attachment) || attachment.type,
      });
      new Uint8Array(plaintext).fill(0);
      plaintext = null;
      return blob;
    } catch (error) {
      if (notifyOnError && lifecycle.isActive(sessionGeneration)) {
        console.error('[Attachment] Не удалось расшифровать вложение', error);
        showNotification(
          'Не удалось проверить и расшифровать вложение.',
          'error',
        );
      }
      return null;
    } finally {
      if (plaintext) new Uint8Array(plaintext).fill(0);
      attachmentOperationIdsRef.current.delete(attachment.id);
      if (lifecycle.isActive(sessionGeneration)) {
        setAttachmentProcessing((current) => {
          const next = { ...current };
          delete next[attachment.id];
          return next;
        });
      }
    }
  }

  async function downloadAttachment(attachment) {
    const blob = await decryptAttachmentToBlob(attachment);
    if (!blob) return false;

    try {
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = sanitizeAttachmentName(attachment.name);
      link.rel = 'noopener';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      showNotification('Вложение расшифровано и скачано.', 'success');
      return true;
    } catch (error) {
      console.error('[Attachment] Не удалось подготовить скачивание', error);
      showNotification('Не удалось подготовить скачивание вложения.', 'error');
      return false;
    }
  }

  async function previewAttachment(attachment, options) {
    if (
      !isPreviewableImage(attachment) &&
      !isPlayableVoiceMessage(attachment) &&
      !isPreviewableVideo(attachment)
    ) return null;
    return decryptAttachmentToBlob(attachment, options);
  }

  async function removeEncryptedAttachment(
    attachmentId,
    sessionGeneration,
  ) {
    const lifecycle = sessionLifecycleRef.current;
    const accessToken = sessionTokenRef.current;
    if (!accessToken || !lifecycle.isActive(sessionGeneration)) return;

    try {
      await deleteEncryptedAttachment(accessToken, attachmentId);
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.warn(
          '[Attachment] Не удалось удалить зашифрованный файл после сообщения',
          error,
        );
      }
    }
  }

  function retryMessage(messageId) {
    const failedEvent = messageEventsRef.current.find(
      (item) => (
        item.kind === 'message' &&
        item.messageId === messageId &&
        item.status === 'error'
      ),
    );
    if (
      !failedEvent ||
      failedEvent.from !== username ||
      isContactKeyVerificationRequired(failedEvent.to)
    ) {
      if (failedEvent?.to && isContactKeyVerificationRequired(failedEvent.to)) {
        notifyContactKeyVerificationRequired();
      }
      return;
    }

    outboundQueueRef.current.delete(failedEvent.clientId);
    updateMessageEvents((events) => events.map((item) => (
      item.eventId === failedEvent.eventId
        ? { ...item, status: 'sending' }
        : item
    )));
    void queueMessageEventTransmission(
      failedEvent.clientId,
      failedEvent.to,
      createMessageEnvelope({
        eventId: failedEvent.eventId,
        text: failedEvent.text,
        replyTo: failedEvent.replyToId,
        attachment: failedEvent.attachment,
        forwarded: failedEvent.forwarded === true,
      }),
      failedEvent.time,
    );
  }

  function editMessage(currentTarget, messageId, nextText) {
    const target = allMessages.find((item) => item.id === messageId);
    const cleanText = nextText.trim();
    if (
      !currentTarget ||
      !target ||
      target.from !== username ||
      target.deleted ||
      !cleanText ||
      cleanText === target.text ||
      isContactKeyVerificationRequired(currentTarget)
    ) return false;

    enqueueMessageEvent(
      currentTarget,
      createEditEnvelope({
        eventId: window.crypto.randomUUID(),
        targetId: messageId,
        text: cleanText,
      }),
    );
    return true;
  }

  function deleteMessageForEveryone(currentTarget, messageId) {
    const target = allMessages.find((item) => item.id === messageId);
    if (
      !currentTarget ||
      !target ||
      target.from !== username ||
      target.deleted ||
      isContactKeyVerificationRequired(currentTarget)
    ) return false;

    const eventId = enqueueMessageEvent(
      currentTarget,
      createDeleteEnvelope({
        eventId: window.crypto.randomUUID(),
        targetId: messageId,
      }),
    );
    if (target.attachment?.id) {
      pendingAttachmentDeletesRef.current.set(
        eventId,
        target.attachment.id,
      );
    }
    return true;
  }

  async function forwardMessage(messageToForward, targetUsername) {
    if (
      !messageToForward ||
      messageToForward.deleted ||
      !targetUsername ||
      targetUsername === username ||
      isContactKeyVerificationRequired(targetUsername)
    ) return false;

    if (!messageToForward.attachment) {
      return sendMessage(targetUsername, messageToForward.text || '', {
        forwarded: true,
      });
    }

    const sourceAttachment = messageToForward.attachment;
    const blob = await decryptAttachmentToBlob(sourceAttachment);
    if (!blob) return false;

    const file = new File(
      [blob],
      sanitizeAttachmentName(sourceAttachment.name),
      { type: blob.type || sourceAttachment.type },
    );
    return sendAttachment(targetUsername, file, messageToForward.text || '', {
      forwarded: true,
    });
  }

  async function deleteMessageForSelf(currentTarget, messageId) {
    const target = allMessages.find((item) => item.id === messageId);
    if (!currentTarget || !target || !Number.isInteger(target.serverId)) {
      return false;
    }

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    setConversationActions((current) => ({
      ...current,
      [`message:${messageId}`]: 'deleting',
    }));
    try {
      const requestDelete = () => hideMessageForSelfRequest(
        sessionTokenRef.current,
        target.serverId,
      );
      try {
        await requestDelete();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return false;
        await requestDelete();
      }

      if (!lifecycle.isActive(sessionGeneration)) return false;
      const messages = updateMessageEvents((events) => events.filter((event) => (
        event.messageId !== messageId && event.targetId !== messageId
      )));
      setUnreadCounts(buildUnreadMessageCounts(messages, username));
      showNotification('Сообщение удалено только у вас.', 'success');
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Messages] Не удалось удалить сообщение у себя', error);
        showNotification('Не удалось удалить сообщение у вас.', 'error');
      }
      return false;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setConversationActions((current) => {
          const next = { ...current };
          delete next[`message:${messageId}`];
          return next;
        });
      }
    }
  }

  async function clearChatForSelf(partner) {
    if (!partner) return false;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    setConversationActions((current) => ({
      ...current,
      [`chat:${partner}`]: 'clearing',
    }));
    try {
      const requestClear = () => clearConversationForSelfRequest(
        sessionTokenRef.current,
        partner,
      );
      try {
        await requestClear();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return false;
        await requestClear();
      }
      if (!lifecycle.isActive(sessionGeneration)) return false;

      setChatPreferences((current) => {
        const next = {
          ...current,
          [partner]: {
            ...(current[partner] || {}),
            partner,
            clearedAt: new Date().toISOString(),
          },
        };
        chatPreferencesRef.current = next;
        return next;
      });
      removeConversationFromMemory(partner);
      showNotification('Диалог удалён только у вас.', 'success');
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Chat] Не удалось удалить диалог у себя', error);
        showNotification('Не удалось удалить диалог у вас.', 'error');
      }
      return false;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setConversationActions((current) => {
          const next = { ...current };
          delete next[`chat:${partner}`];
          return next;
        });
      }
    }
  }

  async function deleteChatForBoth(partner) {
    if (!partner) return false;

    const lifecycle = sessionLifecycleRef.current;
    const sessionGeneration = lifecycle.currentGeneration();
    if (!lifecycle.isActive(sessionGeneration)) return false;

    setConversationActions((current) => ({
      ...current,
      [`chat:${partner}`]: 'deleting',
    }));
    try {
      const requestDelete = () => deleteConversationForBothRequest(
        sessionTokenRef.current,
        partner,
      );
      try {
        await requestDelete();
      } catch (error) {
        if (error.status !== 401 || !lifecycle.isActive(sessionGeneration)) {
          throw error;
        }
        await refreshAccessToken(username, sessionGeneration);
        if (!lifecycle.isActive(sessionGeneration)) return false;
        await requestDelete();
      }
      if (!lifecycle.isActive(sessionGeneration)) return false;

      removeConversationFromMemory(partner);
      showNotification('Диалог удалён у обоих участников.', 'success');
      return true;
    } catch (error) {
      if (lifecycle.isActive(sessionGeneration)) {
        console.error('[Chat] Не удалось удалить диалог у обоих', error);
        showNotification('Не удалось удалить диалог у обоих.', 'error');
      }
      return false;
    } finally {
      if (lifecycle.isActive(sessionGeneration)) {
        setConversationActions((current) => {
          const next = { ...current };
          delete next[`chat:${partner}`];
          return next;
        });
      }
    }
  }

  function toggleMessageReaction(currentTarget, messageId, emoji) {
    const target = allMessages.find((item) => item.id === messageId);
    if (
      !currentTarget ||
      !target ||
      target.deleted ||
      isContactKeyVerificationRequired(currentTarget)
    ) return false;
    const existingReaction = target.reactions.find(
      (reaction) => reaction.emoji === emoji,
    );

    enqueueMessageEvent(
      currentTarget,
      createReactionEnvelope({
        eventId: window.crypto.randomUUID(),
        targetId: messageId,
        emoji,
        operation: existingReaction?.reactedByMe ? 'remove' : 'add',
      }),
    );
    return true;
  }

  function clearLocalSession(reason) {
    audioCall.endAudioCall({ reason: 'ended', announce: false });
    sessionLifecycleRef.current.end();
    closeCurrentWebSocket(
      reason === 'switch-account' ? 'Switching account' : 'Logging out'
    );

    clearInMemoryKeys();
    outboundQueueRef.current.clear();
    deliveryReceiptQueueRef.current.clear();
    receivedMessageIdsRef.current.clear();
    messageEventsRef.current = [];
    messageEventQueueRef.current.reset();
    attachmentUploadOperationRef.current = null;
    attachmentOperationIdsRef.current.clear();
    pendingAttachmentDeletesRef.current.clear();
    contactKeyWarningNotifiedRef.current.clear();
    historyBeforeIdRef.current = null;
    historyLoadingRef.current = false;
    chatPreferencesRef.current = {};
    userCacheRef.current = {};
    userProfilesRef.current = {};
    inFlightFetchesRef.current.clear();
    sessionRefreshPromiseRef.current = null;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }

    try {
      localStorage.removeItem('token');
      localStorage.removeItem('username');
      localStorage.removeItem('privateKey');
      localStorage.removeItem('publicKey');
    } catch (error) {
      console.warn('[AUTH] Не удалось очистить устаревшее локальное состояние', error);
    }

    setIsLoggedIn(false);
    setUserId(null);
    sessionTokenRef.current = null;
    setIsRegMode(false);
    setUsername('');
    setDisplayName('');
    setEmail('');
    setBio(DEFAULT_BIO);
    setAvatarUrl('');
    setPassword('');
    setConfirmPassword('');
    setAllMessages([]);
    setUnreadCounts({});
    setChatPreferences({});
    setChatPreferenceSaving({});
    setHistoryPartners([]);
    setHistoryLoading(false);
    setHasOlderMessages(false);
    setAttachmentUploading(false);
    setAttachmentProcessing({});
    setChatPartners([]);
    setUserCache({});
    setUserProfiles({});
    setActiveChatUser('');
    setMessage('');
    setWsStatus('offline');
    setIsProfileOpen(false);
    setViewingPartnerProfile(null);
    setContactKeyWarnings({});
    setSearchQuery('');
    setSearchResults([]);
    setContacts([]);
    setContactsLoading(false);
    setContactActions({});
    setPublicChannels([]);
    setMyChannels([]);
    setChannelsLoading(false);
    setChannelActions({});
    setConversationActions({});
    setSessions([]);
    setSessionsLoading(false);
    setE2EEKey(null);
    setToasts([]);
  }

  async function terminateSession(reason, { revokeRemote = true } = {}) {
    const accessToken = sessionTokenRef.current;
    const pendingRefresh = sessionRefreshPromiseRef.current;
    clearLocalSession(reason);

    if (!revokeRemote) return;
    const revocationPromise = (async () => {
      if (pendingRefresh) {
        await pendingRefresh;
      }
      await revokeSession(accessToken);
    })().catch((error) => {
      console.warn('[AUTH] Серверный отзыв сессии не подтверждён', error);
    });
    sessionRevocationPromiseRef.current = revocationPromise;
    try {
      await revocationPromise;
    } finally {
      if (sessionRevocationPromiseRef.current === revocationPromise) {
        sessionRevocationPromiseRef.current = null;
      }
    }
  }

  function logout() {
    terminateSession('logout');
  }

  function switchAccount() {
    terminateSession('switch-account');
  }


  return {
    isRegMode, setIsRegMode,
    username, setUsername,
    displayName, setDisplayName,
    email, setEmail,
    bio, setBio,
    avatarUrl,
    password, setPassword,
    confirmPassword, setConfirmPassword,
    isLoggedIn,
    userId,
    activeChatUser, setActiveChatUser,
    chatPartners, setChatPartners,
    userCache,
    userProfiles,
    message, setMessage,
    allMessages,
    unreadCounts,
    chatPreferences,
    chatPreferenceSaving,
    historyPartners,
    historyLoading,
    hasOlderMessages,
    attachmentUploading,
    attachmentProcessing,
    loadOlderMessages,
    wsStatus,
    isProfileOpen, setIsProfileOpen,
    searchQuery, setSearchQuery,
    searchResults,
    contacts, contactsLoading, contactActions,
    publicChannels, myChannels, channelsLoading, channelActions,
    loadPublicChannels, loadMyChannels, createChannel,
    subscribeToChannel, unsubscribeFromChannel,
    loadChannelPosts, publishChannelPost, toggleChannelPostReaction,
    conversationActions,
    loadContacts, addContact, removeContact,
    sessions, sessionsLoading, loadSessions, revokeDeviceSession,
    revokeOtherDeviceSessions,
    e2eeKey, rotateE2EEKey,
    viewingPartnerProfile, setViewingPartnerProfile,
    contactKeyWarnings,
    audioCall: audioCall.call,
    remoteAudioStream: audioCall.remoteStream,
    localCallStream: audioCall.localStream,
    startAudioCall: audioCall.startAudioCall,
    startVideoCall: audioCall.startVideoCall,
    acceptAudioCall: audioCall.acceptAudioCall,
    declineAudioCall: audioCall.declineAudioCall,
    endAudioCall: audioCall.endAudioCall,
    toggleCallMicrophone: audioCall.toggleMicrophone,
    shareCallScreen: audioCall.shareScreen,
    stopCallScreenShare: audioCall.stopScreenShare,
    toasts, showNotification, dismissToast, // Выводим управление пушами наружу
    handleAuth, sendMessage, sendAttachment, downloadAttachment,
    previewAttachment,
    retryMessage, editMessage,
    deleteMessageForSelf, deleteMessageForEveryone,
    clearChatForSelf, deleteChatForBoth,
    forwardMessage,
    toggleMessageReaction, sendReadReceipt, logout, switchAccount,
    changeProfileData, changeAvatar, saveChatPreference, tryStartChat,
    fetchAndCacheUser, inspectPartnerProfile, verifyPartnerKey
  };
}
