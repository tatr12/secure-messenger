import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

import { isSafeAvatarDataUrl } from '../../avatarImage';

import './AvatarPreviewDialog.css';

export default function AvatarPreviewDialog({
  avatarUrl,
  displayName,
  username,
  onClose,
}) {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  if (!isSafeAvatarDataUrl(avatarUrl)) return null;

  const label = displayName || username || 'Пользователь';

  return createPortal(
    <div className="avatar-preview__overlay" onClick={onClose}>
      <section
        className="avatar-preview"
        role="dialog"
        aria-modal="true"
        aria-label={`Аватар ${label}`}
        onClick={(event) => event.stopPropagation()}
      >
        <button
          className="avatar-preview__close"
          type="button"
          aria-label="Закрыть просмотр аватара"
          onClick={onClose}
        >
          <X size={20} />
        </button>
        <img src={avatarUrl} alt={`Аватар ${label}`} />
        <strong>{label}</strong>
        {username && <span>@{username}</span>}
      </section>
    </div>
    ,
    document.body,
  );
}
