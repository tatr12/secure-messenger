import { useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  FolderOpen,
  MoreHorizontal,
  PanelRight,
  Phone,
  Pin,
  PinOff,
  Search,
  UserRound,
  Video,
} from 'lucide-react';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import './TopBar.css';

export default function TopBar({
  displayName,
  username,
  status = 'В сети',
  avatarUrl,
  online = true,
  searchOpen = false,
  onToggleSearch,
  onAudioCall,
  onVideoCall,
  onOpenProfile,
  onOpenMedia,
  detailsOpen,
  onToggleDetails,
  chatPreference = {},
  preferenceSaving = false,
  onTogglePin,
  onToggleMute,
  onToggleArchive,
  onClearChat,
  onDeleteChatForBoth,
  chatDeleting = false,
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const visibleName = displayName || username || 'Собеседник';

  const runMenuAction = (action) => {
    setMoreOpen(false);
    setDeleteConfirmOpen(false);
    action();
  };

  return (
    <header className="topbar">
      <button
        className="topbar__user"
        type="button"
        title="Посмотреть профиль"
        onClick={onOpenProfile}
      >
        <UserAvatar
          avatarUrl={avatarUrl}
          displayName={visibleName}
          username={username}
          online={online}
        />

        <div className="topbar__identity">
          <strong>{visibleName}</strong>
          <span>{status}</span>
        </div>
      </button>

      <div className="topbar__actions">
        <button
          className={`topbar__icon-button ${searchOpen ? 'is-active' : ''}`}
          type="button"
          aria-label="Поиск по сообщениям"
          title="Поиск по сообщениям"
          onClick={onToggleSearch}
        >
          <Search size={19} strokeWidth={1.8} />
        </button>

        <button
          className="topbar__icon-button"
          type="button"
          aria-label="Аудиозвонок"
          title="Аудиозвонок"
          onClick={onAudioCall}
        >
          <Phone size={19} strokeWidth={1.8} />
        </button>

        <button
          className="topbar__icon-button"
          type="button"
          aria-label="Видеозвонок"
          title="Видеозвонок"
          onClick={onVideoCall}
        >
          <Video size={20} strokeWidth={1.8} />
        </button>

        <button
          className="topbar__icon-button topbar__details"
          type="button"
          aria-label="Информация о чате"
          aria-expanded={detailsOpen}
          onClick={onToggleDetails}
        >
          <PanelRight size={17} />
        </button>

        <div className="topbar__menu-wrap">
          <button
            className={`topbar__icon-button ${moreOpen ? 'is-active' : ''}`}
            type="button"
            aria-label="Действия чата"
            title="Действия чата"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((current) => !current)}
          >
            <MoreHorizontal size={21} strokeWidth={1.8} />
          </button>

          {moreOpen && (
            <div className="topbar__menu" role="menu">
              {deleteConfirmOpen ? (
                <div className="topbar__delete-confirm" role="alertdialog">
                  <strong>Удалить диалог?</strong>
                  <p>Удаление у обоих нельзя отменить.</p>
                  <button
                    type="button"
                    disabled={chatDeleting}
                    onClick={() => runMenuAction(onClearChat)}
                  >
                    Только у меня
                  </button>
                  <button
                    className="is-danger"
                    type="button"
                    disabled={chatDeleting}
                    onClick={() => runMenuAction(onDeleteChatForBoth)}
                  >
                    {chatDeleting ? 'Удаляем…' : 'У обоих'}
                  </button>
                  <button
                    type="button"
                    disabled={chatDeleting}
                    onClick={() => setDeleteConfirmOpen(false)}
                  >
                    Отмена
                  </button>
                </div>
              ) : (
                <>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onOpenProfile)}
              >
                <UserRound size={17} />
                Посмотреть профиль
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onToggleSearch)}
              >
                <Search size={17} />
                Найти сообщение
              </button>
              {onOpenMedia && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runMenuAction(onOpenMedia)}
                >
                  <FolderOpen size={17} />
                  Медиа и файлы
                </button>
              )}
              <div className="topbar__menu-divider" role="separator" />
              <button
                type="button"
                role="menuitem"
                disabled={preferenceSaving}
                onClick={() => runMenuAction(onTogglePin)}
              >
                {chatPreference.pinned ? <PinOff size={17} /> : <Pin size={17} />}
                {chatPreference.pinned ? 'Открепить чат' : 'Закрепить чат'}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={preferenceSaving}
                onClick={() => runMenuAction(onToggleMute)}
              >
                {chatPreference.muted ? <Bell size={17} /> : <BellOff size={17} />}
                {chatPreference.muted
                  ? 'Включить уведомления'
                  : 'Выключить уведомления'}
              </button>
              <button
                type="button"
                role="menuitem"
                disabled={preferenceSaving}
                onClick={() => runMenuAction(onToggleArchive)}
              >
                {chatPreference.archived
                  ? <ArchiveRestore size={17} />
                  : <Archive size={17} />}
                {chatPreference.archived ? 'Вернуть из архива' : 'В архив'}
              </button>
              <div className="topbar__menu-divider" role="separator" />
              <button
                className="is-danger"
                type="button"
                role="menuitem"
                onClick={() => setDeleteConfirmOpen(true)}
              >
                Удалить диалог
              </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
