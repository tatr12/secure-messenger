import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  MessageCircle,
  Phone,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Video,
  X,
} from 'lucide-react';

import { formatPublicKeyFingerprint } from '../../../../crypto';
import { isSafeAvatarDataUrl } from '../../../../avatarImage';
import AvatarPreviewDialog from '../../../../ui/AvatarPreviewDialog/AvatarPreviewDialog';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import './PartnerProfileDialog.css';

const keyTrustCopy = {
  verified: {
    title: 'Отпечаток подтверждён',
    description: 'Вы отметили этот ключ как сверенный вне VØIDEN.',
  },
  changed: {
    title: 'Ключ контакта изменился',
    description: 'Сверьте новый отпечаток с контактом перед подтверждением.',
  },
  unverified: {
    title: 'Ключ ещё не подтверждён',
    description: 'Сравните отпечаток с контактом по независимому каналу.',
  },
  unavailable: {
    title: 'Не удалось проверить ключ',
    description: 'Попробуйте открыть профиль ещё раз.',
  },
};

export default function PartnerProfileDialog({
  profile,
  isContact = false,
  contactAction = '',
  onClose,
  onVerifyKey,
  onAddContact,
  onRemoveContact,
  onStartChat,
  onStartAudioCall,
  onStartVideoCall,
}) {
  const [avatarPreviewOpen, setAvatarPreviewOpen] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const [startingCall, setStartingCall] = useState('');
  const [confirmContactRemoval, setConfirmContactRemoval] = useState(false);
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const trustStatus = profile.keyTrust?.status || 'unavailable';
  const trustCopy = keyTrustCopy[trustStatus];
  const fingerprint = profile.keyFingerprint
    ? formatPublicKeyFingerprint(profile.keyFingerprint)
    : null;
  const hasAvatar = isSafeAvatarDataUrl(profile.avatar_url);

  const startChat = async () => {
    if (startingChat || startingCall || !onStartChat) return;
    setStartingChat(true);
    try {
      const started = await onStartChat(profile.username);
      if (started) onClose();
    } finally {
      setStartingChat(false);
    }
  };

  const startCall = async (type, startCall) => {
    if (startingChat || startingCall || !onStartChat || !startCall) {
      return;
    }
    setStartingCall(type);
    try {
      const chatStarted = await onStartChat(profile.username);
      if (!chatStarted) return;

      const callStarted = await startCall(profile.username);
      if (callStarted) onClose();
    } finally {
      setStartingCall('');
    }
  };

  const removeContact = async () => {
    if (!confirmContactRemoval) {
      setConfirmContactRemoval(true);
      return;
    }
    const removed = await onRemoveContact?.(profile.username);
    if (removed) setConfirmContactRemoval(false);
  };

  return (
    <div className="partner-profile__overlay" onClick={onClose}>
      <section
        className="partner-profile"
        role="dialog"
        aria-modal="true"
        aria-labelledby="partner-profile-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          className="partner-profile__close"
          type="button"
          aria-label="Закрыть профиль"
          onClick={onClose}
        >
          <X size={18} />
        </button>

        <button
          className="partner-profile__avatar"
          type="button"
          disabled={!hasAvatar}
          title={hasAvatar ? 'Открыть фото профиля' : undefined}
          onClick={() => setAvatarPreviewOpen(true)}
        >
          <UserAvatar
            avatarUrl={profile.avatar_url}
            displayName={profile.display_name}
            username={profile.username}
            online={profile.is_online}
            size="hero"
            shape="rounded"
          />
        </button>

        <div className="partner-profile__quick-actions" aria-label="Действия">
          <button
            type="button"
            disabled={startingChat || Boolean(startingCall)}
            onClick={() => void startChat()}
          >
            <MessageCircle size={20} />
            <span>{startingChat ? 'Открываем…' : 'Написать'}</span>
          </button>
          <button
            type="button"
            disabled={startingChat || Boolean(startingCall)}
            onClick={() => void startCall('audio', onStartAudioCall)}
          >
            <Phone size={20} />
            <span>{startingCall === 'audio' ? 'Звоним…' : 'Позвонить'}</span>
          </button>
          <button
            type="button"
            disabled={startingChat || Boolean(startingCall)}
            onClick={() => void startCall('video', onStartVideoCall)}
          >
            <Video size={20} />
            <span>{startingCall === 'video' ? 'Звоним…' : 'Видео'}</span>
          </button>
        </div>

        <h2 id="partner-profile-title">
          {profile.display_name || profile.username}
        </h2>
        <p className="partner-profile__username">@{profile.username}</p>
        <p className="partner-profile__status">
          {profile.is_online ? '● В сети' : 'Не в сети'}
        </p>

        <div className="partner-profile__bio">
          <span>О себе</span>
          <p>{profile.bio || 'Описание не заполнено'}</p>
        </div>

        <div className={`partner-profile__security is-${trustStatus}`}>
          {trustStatus === 'changed' ? <AlertTriangle size={18} /> : <ShieldCheck size={18} />}
          <div>
            <strong>{trustCopy.title}</strong>
            <span>{trustCopy.description}</span>
          </div>
        </div>

        {fingerprint && (
          <div className="partner-profile__fingerprint">
            <span>SHA-256 отпечаток ключа</span>
            <code>{fingerprint}</code>
          </div>
        )}

        {fingerprint && trustStatus !== 'verified' && (
          <button
            className="partner-profile__verify-key"
            type="button"
            onClick={onVerifyKey}
          >
            <Check size={16} />
            Я сверил(а) этот отпечаток
          </button>
        )}

        {isContact ? (
          <>
            <div className="partner-profile__contact-saved">
              <UserCheck size={16} />
              В контактах
            </div>
            <button
              className="partner-profile__remove-contact"
              type="button"
              disabled={contactAction === 'removing'}
              onClick={() => void removeContact()}
            >
              {contactAction === 'removing'
                ? 'Удаляем…'
                : confirmContactRemoval
                  ? 'Подтвердить удаление'
                  : 'Удалить из контактов'}
            </button>
            {confirmContactRemoval && contactAction !== 'removing' && (
              <button
                className="partner-profile__cancel-removal"
                type="button"
                onClick={() => setConfirmContactRemoval(false)}
              >
                Отмена
              </button>
            )}
          </>
        ) : (
          <button
            className="partner-profile__add-contact"
            type="button"
            disabled={contactAction === 'adding'}
            onClick={onAddContact}
          >
            <UserPlus size={16} />
            {contactAction === 'adding' ? 'Добавляем…' : 'Добавить в контакты'}
          </button>
        )}

      </section>
      {avatarPreviewOpen && (
        <AvatarPreviewDialog
          avatarUrl={profile.avatar_url}
          displayName={profile.display_name}
          username={profile.username}
          onClose={() => setAvatarPreviewOpen(false)}
        />
      )}
    </div>
  );
}
