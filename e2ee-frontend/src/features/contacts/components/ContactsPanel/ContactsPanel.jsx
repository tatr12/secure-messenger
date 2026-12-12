import { MessageCircle, Search, Trash2, UserPlus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import './ContactsPanel.css';

function contactName(contact) {
  return contact.display_name || contact.username;
}

export default function ContactsPanel({
  contacts = [],
  contactsLoading = false,
  contactActions = {},
  searchQuery = '',
  searchResults = [],
  setSearchQuery,
  onAddContact,
  onRemoveContact,
  onStartChat,
  onOpenProfile,
}) {
  const [removalCandidate, setRemovalCandidate] = useState(null);
  const contactUsernames = useMemo(
    () => new Set(contacts.map((contact) => contact.username)),
    [contacts],
  );
  const isSearching = Boolean(searchQuery.trim());

  const confirmRemoval = async () => {
    if (!removalCandidate) return;
    const removed = await onRemoveContact(removalCandidate.username);
    if (removed) setRemovalCandidate(null);
  };

  return (
    <section className="contacts-panel">
      <header className="contacts-panel__header">
        <div>
          <span>Личная адресная книга</span>
          <h1>Контакты</h1>
          <p>{contacts.length} сохранено только для вас</p>
        </div>
      </header>

      <label className="contacts-panel__search">
        <Search size={18} strokeWidth={1.8} />
        <input
          type="search"
          placeholder="Найти пользователя"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
        {isSearching && (
          <button
            type="button"
            aria-label="Очистить поиск"
            onClick={() => setSearchQuery('')}
          >
            <X size={16} />
          </button>
        )}
      </label>

      {isSearching && (
        <section className="contacts-panel__section" aria-label="Результаты поиска">
          <div className="contacts-panel__section-heading">
            <h2>Найденные пользователи</h2>
          </div>
          {searchResults.length === 0 ? (
            <p className="contacts-panel__empty">Никого не найдено</p>
          ) : (
            <div className="contacts-panel__list">
              {searchResults.map((user) => {
                const action = contactActions[user.username];
                const alreadySaved = contactUsernames.has(user.username);
                return (
                  <article className="contacts-panel__row" key={user.username}>
                    <button
                      className="contacts-panel__profile-target"
                      type="button"
                      title={`Открыть профиль @${user.username}`}
                      onClick={() => onOpenProfile?.(user.username)}
                    >
                      <UserAvatar
                        avatarUrl={user.avatar_url}
                        displayName={contactName(user)}
                        username={user.username}
                        online={user.is_online}
                      />
                      <span className="contacts-panel__identity">
                        <strong>{contactName(user)}</strong>
                        <span>@{user.username}</span>
                      </span>
                    </button>
                    <div className="contacts-panel__row-actions">
                      <button
                        className="contacts-panel__message"
                        type="button"
                        onClick={() => onStartChat(user.username)}
                      >
                        <MessageCircle size={16} />
                        Написать
                      </button>
                      {!alreadySaved && (
                        <button
                          className="contacts-panel__add"
                          type="button"
                          disabled={Boolean(action)}
                          onClick={() => onAddContact(user.username)}
                        >
                          <UserPlus size={16} />
                          {action === 'adding' ? 'Добавление…' : 'Добавить'}
                        </button>
                      )}
                      {alreadySaved && (
                        <span className="contacts-panel__saved">Сохранён</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="contacts-panel__section" aria-label="Сохранённые контакты">
        <div className="contacts-panel__section-heading">
          <h2>Сохранённые контакты</h2>
          {contactsLoading && <span>Загрузка…</span>}
        </div>

        {!contactsLoading && contacts.length === 0 && (
          <div className="contacts-panel__empty contacts-panel__empty--card">
            <UserPlus size={22} />
            <strong>Контактов пока нет</strong>
            <p>Найдите пользователя выше и сохраните его в личную адресную книгу.</p>
          </div>
        )}

        {contacts.length > 0 && (
          <div className="contacts-panel__list">
            {contacts.map((contact) => {
              const action = contactActions[contact.username];
              return (
                <article className="contacts-panel__row" key={contact.username}>
                  <button
                    className="contacts-panel__profile-target"
                    type="button"
                    title={`Открыть профиль @${contact.username}`}
                    onClick={() => onOpenProfile?.(contact.username)}
                  >
                    <UserAvatar
                      avatarUrl={contact.avatar_url}
                      displayName={contactName(contact)}
                      username={contact.username}
                      online={contact.is_online}
                    />
                    <span className="contacts-panel__identity">
                      <strong>{contactName(contact)}</strong>
                      <span>@{contact.username}</span>
                      {contact.bio && <small>{contact.bio}</small>}
                    </span>
                  </button>
                  <div className="contacts-panel__row-actions">
                    <button
                      className="contacts-panel__message"
                      type="button"
                      onClick={() => onStartChat(contact.username)}
                    >
                      <MessageCircle size={16} />
                      Написать
                    </button>
                    <button
                      className="contacts-panel__remove"
                      type="button"
                      disabled={Boolean(action)}
                      aria-label={`Удалить @${contact.username} из контактов`}
                      title="Удалить из контактов"
                      onClick={() => setRemovalCandidate(contact)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {removalCandidate && (
        <div className="contacts-panel__confirm" role="alertdialog">
          <div>
            <strong>Удалить @{removalCandidate.username} из контактов?</strong>
            <p>Переписка не удалится, а пользователя можно будет добавить снова.</p>
          </div>
          <div>
            <button
              type="button"
              disabled={contactActions[removalCandidate.username] === 'removing'}
              onClick={() => setRemovalCandidate(null)}
            >
              Отмена
            </button>
            <button
              className="contacts-panel__confirm-remove"
              type="button"
              disabled={contactActions[removalCandidate.username] === 'removing'}
              onClick={confirmRemoval}
            >
              {contactActions[removalCandidate.username] === 'removing'
                ? 'Удаление…'
                : 'Удалить'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
