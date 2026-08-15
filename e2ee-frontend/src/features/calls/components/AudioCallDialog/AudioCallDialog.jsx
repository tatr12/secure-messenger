import { useEffect, useRef } from 'react';
import { Mic, Phone, PhoneOff } from 'lucide-react';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import './AudioCallDialog.css';

function getCallStatus(call) {
  if (call.status === 'incoming') return 'Входящий аудиовызов';
  if (call.status === 'requesting') return 'Подключаем микрофон…';
  if (call.status === 'calling') return 'Ожидаем ответа…';
  if (call.status === 'connecting') return 'Устанавливаем соединение…';
  if (call.status === 'active') return 'Аудиовызов';
  return '';
}

export default function AudioCallDialog({
  call,
  remoteStream,
  profile,
  onAccept,
  onDecline,
  onEnd,
}) {
  const audioRef = useRef(null);
  const isIncoming = call.status === 'incoming';
  const isActive = call.status === 'active';
  const displayName = profile?.display_name || call.peer;

  useEffect(() => {
    if (audioRef.current) audioRef.current.srcObject = remoteStream || null;
  }, [remoteStream]);

  if (call.status === 'idle') return null;

  return (
    <div
      className="audio-call__overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Аудиовызов"
    >
      <section className="audio-call">
        <div className={`audio-call__pulse ${isActive ? 'is-active' : ''}`}>
          <UserAvatar
            avatarUrl={profile?.avatar_url}
            displayName={displayName}
            username={call.peer}
            online={profile?.is_online !== false}
            size="hero"
            shape="rounded"
            className="audio-call__avatar"
          />
        </div>

        <p className="audio-call__eyebrow">
          <Mic size={14} /> VØIDEN AUDIO
        </p>
        <h2>{displayName}</h2>
        <p className="audio-call__username">@{call.peer}</p>
        <p className="audio-call__status" aria-live="polite">
          <span className={isActive ? 'is-active' : ''} />
          {getCallStatus(call)}
        </p>

        <audio ref={audioRef} autoPlay />

        <div className="audio-call__actions">
          {isIncoming ? (
            <>
              <button
                className="audio-call__action audio-call__action--decline"
                type="button"
                onClick={onDecline}
              >
                <PhoneOff size={21} />
                Отклонить
              </button>
              <button
                className="audio-call__action audio-call__action--accept"
                type="button"
                onClick={onAccept}
              >
                <Phone size={21} />
                Принять
              </button>
            </>
          ) : (
            <button
              className="audio-call__action audio-call__action--end"
              type="button"
              onClick={onEnd}
            >
              <PhoneOff size={21} />
              {isActive ? 'Завершить' : 'Отменить'}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
