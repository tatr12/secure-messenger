
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Settings,
} from 'lucide-react';
import AccountCenter from '../../features/account/components/AccountCenter/AccountCenter';
import ChatList from '../../features/chat/components/ChatList/ChatList';
import Conversation from '../../features/chat/components/Conversation/Conversation';
import Sidebar from '../../features/chat/components/Sidebar/Sidebar';
import MediaGallery from '../../features/chat/components/MediaGallery/MediaGallery';
import { getConversationMessages } from '../../features/chat/conversationMessages';
import ContactsPanel from '../../features/contacts/components/ContactsPanel/ContactsPanel';
import AudioCallDialog from '../../features/calls/components/AudioCallDialog/AudioCallDialog';
import CallHistoryPanel from '../../features/calls/components/CallHistoryPanel/CallHistoryPanel';
import ChannelsPanel from '../../features/channels/components/ChannelsPanel/ChannelsPanel';
import PartnerProfileDialog from '../../features/profile/components/PartnerProfileDialog/PartnerProfileDialog';
import UserAvatar from '../../ui/UserAvatar/UserAvatar';

import './ChatPage.css';
import './WorkspaceDesign.css';

const WIDTHS_KEY = 'voiden.sectionWidths';
const MIN_PANEL_WIDTH = 300;
const MIN_CHAT_WIDTH = 340;
const DIVIDER_WIDTH = 8;

function readSectionWidths() {
  try {
    return JSON.parse(localStorage.getItem(WIDTHS_KEY)) || {};
  } catch {
    return {};
  }
}

export default function ChatPage({ messenger }) {
  const [logoutConfirm, setLogoutConfirm] = useState(false);
  const [accountMenu, setAccountMenu] = useState(false);
  const [accountView, setAccountView] = useState(null);
  const [activeSection, setActiveSection] = useState('chats');
  const [showChatList, setShowChatList] = useState(false);
  const [expandedSection, setExpandedSection] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const hasChat = Boolean(messenger.activeChatUser);
  const browsing = activeSection !== 'chats' || showChatList;

  const [widths, setWidths] = useState(readSectionWidths);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const drag = useRef(null);
  const hideConversation = expandedSection && activeSection !== 'chats';
  const isSplit = hasChat && activeSection !== 'chats' && !hideConversation;
  const canResize = isSplit || activeSection === 'chats';
  const railWidth = viewportWidth >= 1100 ? 176 : 62;
  const maxWidth = Math.max(MIN_PANEL_WIDTH, viewportWidth - railWidth - DIVIDER_WIDTH - MIN_CHAT_WIDTH);
  const savedWidth = widths[activeSection];
  const defaultWidth = activeSection === 'chats' ? 328 : 410;
  const clampWidth = (width) => Math.round(Math.max(MIN_PANEL_WIDTH, Math.min(width, maxWidth)));
  const panelWidth = clampWidth(Number.isFinite(savedWidth) ? savedWidth : defaultWidth);

  useEffect(() => {
    const updateViewport = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, []);

  const setPanelWidth = (width, persist = false) => {
    const next = { ...widths, [activeSection]: clampWidth(width) };
    setWidths(next);
    if (persist) {
      try {
        localStorage.setItem(WIDTHS_KEY, JSON.stringify(next));
      } catch {
        // The current width still applies if storage is unavailable.
      }
    }
  };

  const openAccountCenter = (view) => {
    setAccountMenu(false);
    setAccountView(view);
    if (view === 'sessions') messenger.loadSessions();
  };

  const openChatFromContacts = async (contactUsername) => {
    const started = await messenger.tryStartChat(contactUsername);
    if (started) {
      messenger.setSearchQuery('');
      setActiveSection('chats');
      setShowChatList(false);
    }
    return started;
  };
  const activeChatProfile = messenger.userProfiles[messenger.activeChatUser] ||
    messenger.contacts.find(
      (contact) => contact.username === messenger.activeChatUser,
    ) ||
    null;
  const callPeerProfile = messenger.userProfiles[messenger.audioCall.peer] ||
    messenger.contacts.find(
      (contact) => contact.username === messenger.audioCall.peer,
    ) ||
    null;

  return (
    <main className="chat-page">
      <Sidebar
        activeSection={activeSection}
        unreadCount={Object.values(messenger.unreadCounts || {}).reduce((total, count) => total + count, 0)}
        sectionExpanded={hideConversation}
        onToggleSectionSize={hasChat && activeSection !== 'chats'
          ? () => setExpandedSection(!hideConversation)
          : undefined}
        onSectionChange={(section) => {
          if (section === 'chats') {
            setActiveSection('chats');
            setShowChatList(false);
            return;
          }
          if (section === 'contacts') {
            setActiveSection('contacts');
            messenger.setSearchQuery('');
            messenger.loadContacts();
            return;
          }
          if (section === 'calls') {
            setActiveSection('calls');
            return;
          }
          if (section === 'channels') {
            setActiveSection('channels');
            void messenger.loadPublicChannels('');
            void messenger.loadMyChannels();
            return;
          }
          if (section === 'files') {
            if (hasChat) setFilesOpen(true);
            else messenger.showNotification('Выберите чат, чтобы открыть его файлы.', 'info');
          }
        }}
        onOpenSettings={() => openAccountCenter('settings')}
        onOpenAccount={() => setAccountMenu((current) => !current)}
        avatarUrl={messenger.avatarUrl}
        displayName={messenger.displayName}
        username={messenger.username}
      />

      {accountMenu && (
        <>
          <button
            className="account-menu__backdrop"
            type="button"
            aria-label="Закрыть меню аккаунта"
            onClick={() => setAccountMenu(false)}
          />
          <div className="account-menu">
            <div className="account-header">
              <UserAvatar
                avatarUrl={messenger.avatarUrl}
                displayName={messenger.displayName}
                username={messenger.username}
                online
              />

              <div>
                <div className="account-name">
                  {messenger.displayName || messenger.username}
                </div>
                <div className="account-login">@{messenger.username}</div>
                <div className="account-status">● В сети</div>
              </div>
            </div>

            <div className="account-divider" />

            <button
              className="account-action"
              type="button"
              onClick={() => openAccountCenter('profile')}
            >
              <Eye size={17} />
              Посмотреть профиль
            </button>
            <button
              className="account-action"
              type="button"
              onClick={() => openAccountCenter('settings')}
            >
              <Settings size={17} />
              Настройки
            </button>
            <button
              className="account-action"
              type="button"
              onClick={() => openAccountCenter('sessions')}
            >
              <MonitorSmartphone size={17} />
              Устройства и сессии
            </button>

            <div className="account-divider" />

            <button
              className="account-action"
              type="button"
              onClick={() => {
                setAccountMenu(false);
                messenger.switchAccount();
              }}
            >
              <RefreshCw size={17} />
              Сменить аккаунт
            </button>
            <button
              className="account-action account-action--danger"
              type="button"
              onClick={() => {
                setAccountMenu(false);
                setLogoutConfirm(true);
              }}
            >
              <LogOut size={17} />
              Выйти
            </button>
          </div>
        </>
      )}

      {accountView && (
        <AccountCenter
          key={accountView}
          initialView={accountView}
          profile={{
            username: messenger.username,
            displayName: messenger.displayName,
            email: messenger.email,
            bio: messenger.bio,
            avatarUrl: messenger.avatarUrl,
          }}
          sessions={messenger.sessions}
          sessionsLoading={messenger.sessionsLoading}
          onClose={() => setAccountView(null)}
          onLoadSessions={messenger.loadSessions}
          onRevokeSession={messenger.revokeDeviceSession}
          onRevokeOtherSessions={messenger.revokeOtherDeviceSessions}
          onSaveProfile={messenger.changeProfileData}
          onChangeAvatar={messenger.changeAvatar}
          e2eeKey={messenger.e2eeKey}
          onRotateE2EEKey={messenger.rotateE2EEKey}
        />
      )}

      {messenger.viewingPartnerProfile && (
        <PartnerProfileDialog
          profile={messenger.viewingPartnerProfile}
          isContact={
            messenger.viewingPartnerProfile.isContact ||
            messenger.contacts.some(
              (contact) => (
                contact.username === messenger.viewingPartnerProfile.username
              ),
            )
          }
          contactAction={
            messenger.contactActions[
              messenger.viewingPartnerProfile.username
            ] || ''
          }
          onClose={() => messenger.setViewingPartnerProfile(null)}
          onVerifyKey={messenger.verifyPartnerKey}
          onStartChat={openChatFromContacts}
          onStartAudioCall={messenger.startAudioCall}
          onStartVideoCall={messenger.startVideoCall}
          onAddContact={async () => {
            const added = await messenger.addContact(
              messenger.viewingPartnerProfile.username,
            );
            if (added) {
              messenger.setViewingPartnerProfile((current) => (
                current ? { ...current, isContact: true } : current
              ));
            }
          }}
          onRemoveContact={async () => {
            const removed = await messenger.removeContact(
              messenger.viewingPartnerProfile.username,
            );
            if (removed) {
              messenger.setViewingPartnerProfile((current) => (
                current ? { ...current, isContact: false } : current
              ));
            }
            return removed;
          }}
        />
      )}

      {logoutConfirm && (
        <div className="logout-overlay">
          <div className="logout-dialog">
            <h3>Выйти из аккаунта?</h3>
            <p>Вы сможете войти снова в любое время</p>
            <button
              type="button"
              onClick={() => {
                setLogoutConfirm(false);
                setAccountMenu(false);
                messenger.logout();
              }}
            >
              Выйти
            </button>
            <button
              type="button"
              onClick={() => setLogoutConfirm(false)}
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      <div
        className={`chat-page__navigation ${activeSection === 'chats' && hasChat && !showChatList ? 'is-conversation-open' : ''} ${isSplit ? 'is-split' : ''} ${canResize ? 'is-resizable' : ''}`}
        style={canResize ? { '--section-width': `${panelWidth}px` } : undefined}
      >
        {activeSection === 'contacts' ? (
          <ContactsPanel
            contacts={messenger.contacts}
            contactsLoading={messenger.contactsLoading}
            contactActions={messenger.contactActions}
            searchQuery={messenger.searchQuery}
            searchResults={messenger.searchResults}
            setSearchQuery={messenger.setSearchQuery}
            onAddContact={messenger.addContact}
            onRemoveContact={messenger.removeContact}
            onStartChat={openChatFromContacts}
            onOpenProfile={messenger.inspectPartnerProfile}
          />
        ) : activeSection === 'channels' ? (
          <ChannelsPanel
            publicChannels={messenger.publicChannels}
            myChannels={messenger.myChannels}
            loading={messenger.channelsLoading}
            actions={messenger.channelActions}
            onLoadPublicChannels={messenger.loadPublicChannels}
            onLoadMyChannels={messenger.loadMyChannels}
            onCreateChannel={messenger.createChannel}
            onSubscribe={messenger.subscribeToChannel}
            onUnsubscribe={messenger.unsubscribeFromChannel}
            onLoadPosts={messenger.loadChannelPosts}
            onLoadPostImage={messenger.loadChannelPostImage}
            onReadChatImage={(id) => {
              const attachment = messenger.allMessages.find((message) => message.attachment?.id === id)?.attachment;
              return attachment ? messenger.previewAttachment(attachment) : null;
            }}
            onPublishPost={messenger.publishChannelPost}
            onTogglePostReaction={messenger.toggleChannelPostReaction}
          />
        ) : activeSection === 'calls' ? (
          <CallHistoryPanel
            messages={messenger.allMessages}
            username={messenger.username}
            contacts={messenger.contacts}
            userProfiles={messenger.userProfiles}
            callInProgress={messenger.audioCall.status !== 'idle'}
            onOpenProfile={messenger.inspectPartnerProfile}
            onStartChat={openChatFromContacts}
            onStartAudioCall={messenger.startAudioCall}
            onStartVideoCall={messenger.startVideoCall}
          />
        ) : (
            <ChatList
              chatPartners={messenger.chatPartners}
              userCache={messenger.userCache}
              activeChatUser={messenger.activeChatUser}
              setActiveChatUser={(partner) => {
                messenger.setActiveChatUser(partner);
                setShowChatList(false);
              }}
              messages={messenger.allMessages}
              username={messenger.username}
              unreadCounts={messenger.unreadCounts}
              historyPartners={messenger.historyPartners}
              chatPreferences={messenger.chatPreferences}
              contacts={messenger.contacts}
              userProfiles={messenger.userProfiles}
              onOpenContacts={() => {
                messenger.setSearchQuery('');
                messenger.loadContacts();
                setActiveSection('contacts');
              }}
              onOpenProfile={messenger.inspectPartnerProfile}
            />
        )}
      </div>

      {canResize && (
        <div
          className="chat-page__divider"
          role="separator"
          aria-label="Ширина левой панели"
          aria-orientation="vertical"
          aria-valuemin={MIN_PANEL_WIDTH}
          aria-valuemax={maxWidth}
          aria-valuenow={panelWidth}
          tabIndex={0}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { pointerId: event.pointerId, x: event.clientX, width: panelWidth, last: panelWidth };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (start?.pointerId !== event.pointerId) return;
            start.last = clampWidth(start.width + event.clientX - start.x);
            setPanelWidth(start.last);
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.pointerId !== event.pointerId) return;
            setPanelWidth(drag.current.last, true);
            drag.current = null;
          }}
          onKeyDown={(event) => {
            const targets = {
              ArrowLeft: panelWidth - 16,
              ArrowRight: panelWidth + 16,
              Home: MIN_PANEL_WIDTH,
              End: maxWidth,
            };
            if (!Object.hasOwn(targets, event.key)) return;
            event.preventDefault();
            setPanelWidth(targets[event.key], true);
          }}
        />
      )}

      {(hasChat || activeSection === 'chats') && (
        <div className={`chat-page__conversation ${browsing || !hasChat ? 'is-browsing' : ''} ${hideConversation ? 'is-hidden-by-section' : ''}`}>
          {hasChat && (
            <button type="button" className="chat-page__back-to-list" onClick={() => {
              setActiveSection('chats');
              setShowChatList(true);
            }}>
              <ArrowLeft size={18} />
              К списку чатов
            </button>
          )}

          {messenger.activeChatUser ? (
            <Conversation
              key={messenger.activeChatUser}
              messages={messenger.allMessages || []}
              activeChatUser={messenger.activeChatUser}
              activeChatDisplayName={
                messenger.userCache[messenger.activeChatUser] ||
                messenger.activeChatUser
              }
              activeChatProfile={activeChatProfile}
              username={messenger.username}
              onOpenProfile={() =>
                messenger.inspectPartnerProfile(messenger.activeChatUser)
              }
              onStartAudioCall={() => {
                void messenger.startAudioCall(messenger.activeChatUser);
              }}
              onStartVideoCall={() => {
                void messenger.startVideoCall(messenger.activeChatUser);
              }}
              sendMessage={(text, options) => (
                messenger.sendMessage(
                  messenger.activeChatUser,
                  text,
                  options,
                )
              )}
              sendAttachment={(file, caption, options) => (
                messenger.sendAttachment(
                  messenger.activeChatUser,
                  file,
                  caption,
                  options,
                )
              )}
              attachmentUploading={messenger.attachmentUploading}
              attachmentProcessing={messenger.attachmentProcessing}
              onDownloadAttachment={messenger.downloadAttachment}
              onPreviewAttachment={messenger.previewAttachment}
              onRetryMessage={messenger.retryMessage}
              onEditMessage={(messageId, text) => (
                messenger.editMessage(
                  messenger.activeChatUser,
                  messageId,
                  text,
                )
              )}
              onDeleteMessage={(messageId) => (
                messenger.deleteMessageForEveryone(
                  messenger.activeChatUser,
                  messageId,
                )
              )}
              onDeleteMessageForSelf={(messageId) => (
                messenger.deleteMessageForSelf(
                  messenger.activeChatUser,
                  messageId,
                )
              )}
              onForwardMessage={messenger.forwardMessage}
              onToggleReaction={(messageId, emoji) => (
                messenger.toggleMessageReaction(
                  messenger.activeChatUser,
                  messageId,
                  emoji,
                )
              )}
              hasOlderMessages={messenger.hasOlderMessages}
              historyLoading={messenger.historyLoading}
              onLoadOlderMessages={messenger.loadOlderMessages}
              chatPreference={
                messenger.chatPreferences[messenger.activeChatUser] || {}
              }
              preferenceSaving={Boolean(
                messenger.chatPreferenceSaving[messenger.activeChatUser]
              )}
              onTogglePin={() => {
                const preference =
                  messenger.chatPreferences[messenger.activeChatUser] || {};
                messenger.saveChatPreference(messenger.activeChatUser, {
                  pinned: !preference.pinned,
                });
              }}
              onToggleMute={() => {
                const preference =
                  messenger.chatPreferences[messenger.activeChatUser] || {};
                messenger.saveChatPreference(messenger.activeChatUser, {
                  muted: !preference.muted,
                });
              }}
              onToggleArchive={() => {
                const preference =
                  messenger.chatPreferences[messenger.activeChatUser] || {};
                messenger.saveChatPreference(messenger.activeChatUser, {
                  archived: !preference.archived,
                });
              }}
              onClearChat={() => messenger.clearChatForSelf(
                messenger.activeChatUser,
              )}
              onDeleteChatForBoth={() => messenger.deleteChatForBoth(
                messenger.activeChatUser,
              )}
              chatDeleting={Boolean(
                messenger.conversationActions[
                  `chat:${messenger.activeChatUser}`
                ],
              )}
              chatPartners={messenger.chatPartners}
              contacts={messenger.contacts}
              userCache={messenger.userCache}
              userProfiles={messenger.userProfiles}
              historyPartners={messenger.historyPartners}
              messageActions={messenger.conversationActions}
              contactKeyWarning={
                messenger.contactKeyWarnings[messenger.activeChatUser] || null
              }
            />
          ) : (
            <div className="empty-chat">
              <h2>Выберите чат</h2>
              <p>Выберите собеседника слева, чтобы начать переписку</p>
            </div>
          )}
        </div>
      )}

      {filesOpen && hasChat && (
        <MediaGallery
          initialCategory="files"
          messages={getConversationMessages(messenger.allMessages, messenger.username, messenger.activeChatUser)}
          onPreviewAttachment={messenger.previewAttachment}
          onDownloadAttachment={messenger.downloadAttachment}
          onClose={() => setFilesOpen(false)}
        />
      )}

      <AudioCallDialog
        call={messenger.audioCall}
        remoteStream={messenger.remoteAudioStream}
        localStream={messenger.localCallStream}
        profile={callPeerProfile}
        onAccept={() => {
          void messenger.acceptAudioCall();
        }}
        onDecline={messenger.declineAudioCall}
        onEnd={messenger.endAudioCall}
        onToggleMicrophone={messenger.toggleCallMicrophone}
        onShareScreen={() => {
          void messenger.shareCallScreen();
        }}
        onStopScreenShare={() => {
          void messenger.stopCallScreenShare();
        }}
      />

    </main>
  );
}
