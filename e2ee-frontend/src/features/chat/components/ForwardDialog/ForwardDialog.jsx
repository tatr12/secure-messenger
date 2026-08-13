import { useEffect, useMemo, useState } from 'react';
import { Forward, Search, X } from 'lucide-react';

import './ForwardDialog.css';

function targetLabel(username, userCache, contactsByUsername) {
  return (
    userCache[username] ||
    contactsByUsername.get(username)?.display_name ||
    username
  );
}

export default function ForwardDialog({
  message,
  chatPartners = [],
  contacts = [],
  userCache = {},
  currentUsername,
  onForward,
  onClose,
}) {
  const [query, setQuery] = useState('');
  const [submittingTo, setSubmittingTo] = useState('');
  const contactsByUsername = useMemo(
    () => new Map(contacts.map((contact) => [contact.username, contact])),
    [contacts],
  );
  const targets = useMemo(() => Array.from(new Set([
    ...chatPartners,
    ...contacts.map((contact) => contact.username),
  ]))
    .filter((username) => username && username !== currentUsername)
    .map((username) => ({
      username,
      displayName: targetLabel(username, userCache, contactsByUsername),
    }))
    .filter(({ username, displayName }) => {
      const normalizedQuery = query.trim().toLocaleLowerCase('ru-RU');
      if (!normalizedQuery) return true;
      return `${displayName} ${username}`
        .toLocaleLowerCase('ru-RU')
        .includes(normalizedQuery);
    }), [
    chatPartners,
    contacts,
    contactsByUsername,
    currentUsername,
    query,
    userCache,
  ]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !submittingTo) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose, submittingTo]);

  const forwardTo = async (targetUsername) => {
    if (submittingTo) return;
    setSubmittingTo(targetUsername);
    try {
      const forwarded = await onForward(message, targetUsername);
      if (forwarded) onClose();
    } finally {
      setSubmittingTo('');
    }
  };

  const messagePreview = message.attachment
    ? message.text || 'Фотография'
    : message.text || 'Сообщение';

  return (
    <div className="forward-dialog__overlay" onClick={onClose}>
      <section
        className="forward-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="forward-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <span>VØIDEN</span>
            <h2 id="forward-dialog-title">Переслать сообщение</h2>
          </div>
          <button
            type="button"
            aria-label="Закрыть"
            disabled={Boolean(submittingTo)}
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </header>

        <p className="forward-dialog__preview">{messagePreview}</p>

        <label className="forward-dialog__search">
          <Search size={16} />
          <input
            type="search"
            placeholder="Найти чат или контакт"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            autoFocus
          />
        </label>

        <div className="forward-dialog__targets">
          {targets.length === 0 ? (
            <p>Нет доступных чатов или контактов для пересылки.</p>
          ) : targets.map((target) => (
            <button
              key={target.username}
              type="button"
              disabled={Boolean(submittingTo)}
              onClick={() => forwardTo(target.username)}
            >
              <span className="forward-dialog__avatar">
                {target.displayName[0]?.toUpperCase() || 'V'}
              </span>
              <span>
                <strong>{target.displayName}</strong>
                <small>@{target.username}</small>
              </span>
              {submittingTo === target.username
                ? <span className="forward-dialog__sending">Отправляем…</span>
                : <Forward size={17} />}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
