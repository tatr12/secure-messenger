import { useEffect } from 'react';
import {
  AlertTriangle,
  Check,
  MessageCircle,
  ShieldCheck,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';

import { formatPublicKeyFingerprint } from '../../../../crypto';
import { isSafeAvatarDataUrl } from '../../../../avatarImage';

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
}) {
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

        <div className="partner-profile__avatar">
          {isSafeAvatarDataUrl(profile.avatar_url) ? (
            <img
              src={profile.avatar_url}
              alt={`Аватар @${profile.username}`}
            />
          ) : (
            profile.display_name?.[0] || profile.username?.[0] || 'V'
          )}
          <span className={profile.is_online ? 'is-online' : ''} />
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
          <div className="partner-profile__contact-saved">
            <UserCheck size={16} />
            В контактах
          </div>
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

        <button
          className="partner-profile__message"
          type="button"
          onClick={onClose}
        >
          <MessageCircle size={17} />
          Вернуться к сообщениям
        </button>
      </section>
    </div>
  );
}
