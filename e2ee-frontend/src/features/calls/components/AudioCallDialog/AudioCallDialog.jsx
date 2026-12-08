import { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Video,
} from 'lucide-react';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import './AudioCallDialog.css';

function getCallStatus(call) {
  const label = call.mediaType === 'video' ? 'Видеозвонок' : 'Аудиозвонок';
  if (call.status === 'incoming') return `Входящий ${label.toLowerCase()}`;
  if (call.status === 'requesting') {
    return call.mediaType === 'video'
      ? 'Подключаем камеру и микрофон…'
      : 'Подключаем микрофон…';
  }
  if (call.status === 'calling') return 'Ожидаем ответа…';
  if (call.status === 'connecting') return 'Устанавливаем соединение…';
  if (call.status === 'active') return call.sharingScreen ? 'Вы показываете экран' : label;
  return '';
}

function RemoteMedia({ call, mediaRef, hidden = false }) {
  if (call.mediaType === 'video') {
    return (
      <video
        ref={mediaRef}
        className={`audio-call__remote-video ${hidden ? 'is-hidden' : ''}`}
        autoPlay
        playsInline
      />
    );
  }
  return <audio ref={mediaRef} autoPlay className={hidden ? 'is-hidden' : ''} />;
}

export default function AudioCallDialog({
  call,
  remoteStream,
  localStream,
  profile,
  onAccept,
  onDecline,
  onEnd,
  onToggleMicrophone,
  onShareScreen,
  onStopScreenShare,
}) {
  const mediaRef = useRef(null);
  const localVideoRef = useRef(null);
  const [minimizedCallId, setMinimizedCallId] = useState('');
  const isIncoming = call.status === 'incoming';
  const isActive = call.status === 'active';
  const isVideo = call.mediaType === 'video';
  const canMinimize = ['calling', 'connecting', 'active'].includes(call.status);
  const minimized = minimizedCallId === call.callId;
  const displayName = profile?.display_name || call.peer;

  useEffect(() => {
    if (mediaRef.current) mediaRef.current.srcObject = remoteStream || null;
  }, [call.mediaType, minimized, remoteStream]);

  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localStream || null;
  }, [localStream, minimized]);

  if (call.status === 'idle') return null;

  if (minimized) {
    return (
      <aside className="audio-call__minimized" aria-label="Свернутый звонок">
        <RemoteMedia
          call={call}
          mediaRef={mediaRef}
          hidden
        />
        <UserAvatar
          avatarUrl={profile?.avatar_url}
          displayName={displayName}
          username={call.peer}
          online={profile?.is_online !== false}
          size="sm"
        />
        <div className="audio-call__minimized-copy">
          <strong>{displayName}</strong>
          <span>{getCallStatus(call)}</span>
        </div>
        <button
          className={`audio-call__mini-control ${call.micMuted ? 'is-muted' : ''}`}
          type="button"
          aria-label={call.micMuted ? 'Включить микрофон' : 'Выключить микрофон'}
          title={call.micMuted ? 'Включить микрофон' : 'Выключить микрофон'}
          onClick={onToggleMicrophone}
        >
          {call.micMuted ? <MicOff size={17} /> : <Mic size={17} />}
        </button>
        <button
          className="audio-call__mini-control"
          type="button"
          aria-label="Развернуть звонок"
          title="Развернуть звонок"
          onClick={() => setMinimizedCallId('')}
        >
          <Maximize2 size={17} />
        </button>
        <button
          className="audio-call__mini-control is-end"
          type="button"
          aria-label="Завершить звонок"
          title="Завершить звонок"
          onClick={onEnd}
        >
          <PhoneOff size={17} />
        </button>
      </aside>
    );
  }

  return (
    <div
      className="audio-call__overlay"
      role="dialog"
      aria-modal="true"
      aria-label={isVideo ? 'Видеозвонок' : 'Аудиозвонок'}
    >
      <section className={`audio-call ${isVideo ? 'is-video' : ''}`}>
        {canMinimize && (
          <button
            className="audio-call__minimize"
            type="button"
            aria-label="Свернуть звонок"
            title="Свернуть звонок"
            onClick={() => setMinimizedCallId(call.callId)}
          >
            <Minimize2 size={19} />
          </button>
        )}

        {isVideo ? (
          <div className="audio-call__video-stage">
            <RemoteMedia call={call} mediaRef={mediaRef} />
            {!remoteStream?.getVideoTracks().length && (
              <div className="audio-call__video-placeholder">
                <UserAvatar
                  avatarUrl={profile?.avatar_url}
                  displayName={displayName}
                  username={call.peer}
                  online={profile?.is_online !== false}
                  size="hero"
                  shape="rounded"
                />
              </div>
            )}
            <video
              ref={localVideoRef}
              className="audio-call__local-video"
              autoPlay
              muted
              playsInline
            />
          </div>
        ) : (
          <div className={`audio-call__pulse ${isActive ? 'is-active' : ''}`}>
            <RemoteMedia call={call} mediaRef={mediaRef} />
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
        )}

        <p className="audio-call__eyebrow">
          {isVideo ? <Video size={14} /> : <Mic size={14} />}
          {isVideo ? 'VØIDEN VIDEO' : 'VØIDEN AUDIO'}
        </p>
        <h2>{displayName}</h2>
        <p className="audio-call__username">@{call.peer}</p>
        <p className="audio-call__status" aria-live="polite">
          <span className={isActive ? 'is-active' : ''} />
          {getCallStatus(call)}
        </p>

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
            <>
              {isActive && (
                <button
                  className={`audio-call__round-action ${call.micMuted ? 'is-muted' : ''}`}
                  type="button"
                  aria-label={call.micMuted ? 'Включить микрофон' : 'Выключить микрофон'}
                  title={call.micMuted ? 'Включить микрофон' : 'Выключить микрофон'}
                  onClick={onToggleMicrophone}
                >
                  {call.micMuted ? <MicOff size={21} /> : <Mic size={21} />}
                </button>
              )}
              {isActive && isVideo && (
                <button
                  className={`audio-call__round-action ${call.sharingScreen ? 'is-sharing' : ''}`}
                  type="button"
                  aria-label={call.sharingScreen ? 'Остановить показ экрана' : 'Показать экран'}
                  title={call.sharingScreen ? 'Остановить показ экрана' : 'Показать экран'}
                  onClick={call.sharingScreen ? onStopScreenShare : onShareScreen}
                >
                  {call.sharingScreen ? <MonitorOff size={21} /> : <MonitorUp size={21} />}
                </button>
              )}
              <button
                className="audio-call__action audio-call__action--end"
                type="button"
                onClick={onEnd}
              >
                <PhoneOff size={21} />
                {isActive ? 'Завершить' : 'Отменить'}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
