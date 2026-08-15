import { MessageCircle, Phone, Video } from 'lucide-react';
import { useMemo, useState } from 'react';

import { buildCallHistory, formatCallHistoryDate } from '../../callHistory';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import './CallHistoryPanel.css';

function profileName(profile, username) {
  return profile?.display_name || profile?.displayName || username;
}

export default function CallHistoryPanel({
  messages = [],
  username,
  contacts = [],
  userProfiles = {},
  onOpenProfile,
  onStartChat,
  onStartAudioCall,
  onStartVideoCall,
  callInProgress = false,
}) {
  const [startingCall, setStartingCall] = useState(null);
  const calls = useMemo(
    () => buildCallHistory(messages, username),
    [messages, username],
  );
  const contactsByUsername = useMemo(
    () => new Map(contacts.map((contact) => [contact.username, contact])),
    [contacts],
  );

  const startCall = async (entry, mediaType, start) => {
    if (callInProgress || startingCall || !start || !onStartChat) return;
    setStartingCall({ id: entry.id, mediaType });
    try {
      const chatStarted = await onStartChat(entry.peer);
      if (chatStarted) await start(entry.peer);
    } finally {
      setStartingCall(null);
    }
  };

  return (
    <section className="call-history-panel">
      <header className="call-history-panel__header">
        <span>Зашифрованная история</span>
        <h1>Звонки</h1>
        <p>Здесь отображаются завершённые соединения из ваших чатов.</p>
      </header>

      {calls.length === 0 ? (
        <div className="call-history-panel__empty">
          <Phone size={25} strokeWidth={1.5} />
          <strong>Завершённых звонков пока нет</strong>
          <p>После первого соединения его длительность появится здесь.</p>
        </div>
      ) : (
        <div className="call-history-panel__list">
          {calls.map((entry) => {
            const profile = userProfiles[entry.peer] || contactsByUsername.get(entry.peer);
            const isVideo = entry.mediaType === 'video';
            const Icon = isVideo ? Video : Phone;
            const isStarting = startingCall?.id === entry.id;
            const disabled = callInProgress || Boolean(startingCall);

            return (
              <article className="call-history-panel__row" key={entry.id}>
                <button
                  className="call-history-panel__profile-target"
                  type="button"
                  title={`Открыть профиль @${entry.peer}`}
                  onClick={() => onOpenProfile?.(entry.peer)}
                >
                  <UserAvatar
                    avatarUrl={profile?.avatar_url || profile?.avatarUrl}
                    displayName={profileName(profile, entry.peer)}
                    username={entry.peer}
                    online={profile?.is_online}
                  />
                  <span className="call-history-panel__identity">
                    <strong>{profileName(profile, entry.peer)}</strong>
                    <span>@{entry.peer}</span>
                  </span>
                </button>

                <div className="call-history-panel__details">
                  <span className="call-history-panel__kind">
                    <Icon size={15} strokeWidth={1.9} />
                    {isVideo ? 'Видеозвонок' : 'Аудиозвонок'}
                    {' · '}
                    {entry.direction === 'outgoing' ? 'исходящий' : 'входящий'}
                  </span>
                  <span>
                    {formatCallHistoryDate(entry.endedAt, entry.time)}
                    {entry.durationLabel ? ` · ${entry.durationLabel}` : ''}
                  </span>
                </div>

                <div className="call-history-panel__actions">
                  <button
                    type="button"
                    title="Открыть чат"
                    aria-label={`Открыть чат с @${entry.peer}`}
                    onClick={() => void onStartChat?.(entry.peer)}
                  >
                    <MessageCircle size={17} />
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    title="Позвонить"
                    aria-label={`Аудиозвонок с @${entry.peer}`}
                    onClick={() => void startCall(entry, 'audio', onStartAudioCall)}
                  >
                    {isStarting && startingCall.mediaType === 'audio'
                      ? <span className="call-history-panel__spinner" />
                      : <Phone size={17} />}
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    title="Видеозвонок"
                    aria-label={`Видеозвонок с @${entry.peer}`}
                    onClick={() => void startCall(entry, 'video', onStartVideoCall)}
                  >
                    {isStarting && startingCall.mediaType === 'video'
                      ? <span className="call-history-panel__spinner" />
                      : <Video size={17} />}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
