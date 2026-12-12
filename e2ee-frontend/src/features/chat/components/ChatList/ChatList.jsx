
import { useMemo, useRef, useState } from 'react';
import { BellOff, Pin, Search, SquarePen } from 'lucide-react';
import {
  buildChatSummaries,
  filterChatSummaries,
  getChatPreview,
} from '../../conversationMessages';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import './ChatList.css';

const CHAT_FILTERS = [
  { id: 'all', label: 'Все' },
  { id: 'unread', label: 'Непрочитанные' },
  { id: 'archive', label: 'Архив' },
];

function getDialogCountLabel(count) {
  const lastDigit = count % 10;
  const lastTwoDigits = count % 100;
  if (lastDigit === 1 && lastTwoDigits !== 11) return 'диалог';
  if (
    [2, 3, 4].includes(lastDigit) &&
    ![12, 13, 14].includes(lastTwoDigits)
  ) return 'диалога';
  return 'диалогов';
}

export default function ChatList({
  chatPartners = [],
  userCache = {},
  activeChatUser,
  setActiveChatUser,
  messages = [],
  username: currentUsername,
  unreadCounts = {},
  historyPartners = [],
  chatPreferences = {},
  contacts = [],
  userProfiles = {},
  onOpenContacts,
  onOpenProfile,
}) {
  const searchInputRef = useRef(null);
  const [activeFilter, setActiveFilter] = useState('all');
  const [chatSearch, setChatSearch] = useState('');
  const historyPartnerSet = useMemo(
    () => new Set(historyPartners),
    [historyPartners],
  );
  const contactUsernameSet = useMemo(
    () => new Set(contacts.map((contact) => contact.username)),
    [contacts],
  );
  const contactsByUsername = useMemo(
    () => new Map(contacts.map((contact) => [contact.username, contact])),
    [contacts],
  );
  const knownChatPartners = useMemo(
    () => chatPartners.filter((partner) => (
      historyPartnerSet.has(partner) || contactUsernameSet.has(partner)
    )),
    [chatPartners, contactUsernameSet, historyPartnerSet],
  );
  const chatSummaries = useMemo(
    () => buildChatSummaries(
      knownChatPartners,
      messages,
      currentUsername,
      unreadCounts,
      chatPreferences,
    ),
    [
      chatPreferences,
      currentUsername,
      knownChatPartners,
      messages,
      unreadCounts,
    ],
  );
  const visibleChatSummaries = useMemo(
    () => filterChatSummaries(chatSummaries, activeFilter),
    [activeFilter, chatSummaries],
  );
  const searchedChatSummaries = useMemo(() => {
    const query = chatSearch.trim().toLocaleLowerCase('ru-RU');
    if (!query) return visibleChatSummaries;
    return visibleChatSummaries.filter(({ partner }) => (
      `${userCache[partner] || partner} ${partner}`
        .toLocaleLowerCase('ru-RU')
        .includes(query)
    ));
  }, [chatSearch, userCache, visibleChatSummaries]);

  const startNewChat = () => {
    onOpenContacts?.();
  };

  return (
    <section className="chat-list">
      <header className="chat-list__header">
        <div>
          <h1>Чаты</h1>
          <span>
            {knownChatPartners.length} {getDialogCountLabel(knownChatPartners.length)}
          </span>
        </div>

        <button
          className="chat-list__compose"
          type="button"
          aria-label="Новый чат"
          title="Новый чат"
          onClick={startNewChat}
        >
          <SquarePen size={18} strokeWidth={1.8} />
        </button>
      </header>

      <label className="chat-list__search">
        <Search size={17} strokeWidth={1.8} />

        <input
          ref={searchInputRef}
          type="search"
          placeholder="Поиск"
          value={chatSearch}
          onChange={(event) => setChatSearch(event.target.value)}
        />
      </label>

      <div className="chat-list__filters" aria-label="Фильтр чатов">
        {CHAT_FILTERS.map((filter) => (
          <button
            key={filter.id}
            className={activeFilter === filter.id ? 'is-active' : ''}
            type="button"
            aria-pressed={activeFilter === filter.id}
            onClick={() => setActiveFilter(filter.id)}
          >
            {filter.label}
          </button>
        ))}
      </div>

      <div className="chat-list__items">

        {searchedChatSummaries.length === 0 ? (
          <div className="chat-list__empty">
            {chatSearch.trim() && 'В ваших чатах совпадений не найдено'}
            {!chatSearch.trim() && activeFilter === 'unread' && 'Нет непрочитанных чатов'}
            {!chatSearch.trim() && activeFilter === 'archive' && 'Архив пуст'}
            {!chatSearch.trim() && activeFilter === 'all' && (
              chatSummaries.length > 0 ? 'Все чаты в архиве' : 'Нет диалогов'
            )}
          </div>
        ) : (

          searchedChatSummaries.map(({
            partner,
            lastMessage,
            unreadCount,
            pinned,
            muted,
          }) => {
            const profile = userProfiles[partner] || contactsByUsername.get(partner);
            const partnerDisplayName = (
              profile?.display_name || userCache[partner] || partner
            );

            return (
            <button
              key={partner}
              className={`chat-list__item ${
                activeChatUser === partner ? 'is-active' : ''
              }`}
              type="button"
              onClick={() => setActiveChatUser(partner)}
              >
              <div
                className="chat-list__avatar chat-list__profile-target"
                role="button"
                tabIndex={0}
                title={`Открыть профиль @${partner}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenProfile?.(partner);
                }}
                onKeyDown={(event) => {
                  if (!['Enter', ' '].includes(event.key)) return;
                  event.preventDefault();
                  event.stopPropagation();
                  onOpenProfile?.(partner);
                }}
              >
                <UserAvatar
                  avatarUrl={profile?.avatar_url}
                  displayName={partnerDisplayName}
                  username={partner}
                  online={profile?.is_online}
                />
              </div>


              <div className="chat-list__content">

                <div className="chat-list__topline">
                  <strong
                    className="chat-list__profile-target"
                    title={`Открыть профиль @${partner}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenProfile?.(partner);
                    }}
                  >
                    {partnerDisplayName}
                  </strong>
                  <div className="chat-list__meta">
                    {pinned && (
                      <Pin size={12} aria-label="Чат закреплён" />
                    )}
                    {muted && (
                      <BellOff size={13} aria-label="Уведомления выключены" />
                    )}
                    {lastMessage?.time && <time>{lastMessage.time}</time>}
                  </div>
                </div>


                <div className="chat-list__bottomline">
                  <span className={lastMessage?.status === 'error' ? 'is-error' : ''}>
                    {getChatPreview(
                      lastMessage,
                      currentUsername,
                      historyPartnerSet.has(partner),
                    )}
                  </span>
                  {unreadCount > 0 && (
                    <span
                      className="chat-list__unread"
                      aria-label={`${unreadCount} непрочитанных`}
                    >
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </div>

              </div>

            </button>
            );
          })

        )}

      </div>

    </section>
  );
}
