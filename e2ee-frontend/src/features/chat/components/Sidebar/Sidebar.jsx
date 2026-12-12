import {
  Radio,
  MessageCircle,
  Phone,
  Folder,
  MoreHorizontal,
  Maximize2,
  Minimize2,
  Settings,
  User,
} from 'lucide-react';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import './Sidebar.css';

const navigationItems = [
  { id: 'chats', label: 'Чаты', icon: MessageCircle },
  { id: 'contacts', label: 'Контакты', icon: User },
  { id: 'channels', label: 'Каналы', icon: Radio },
  { id: 'calls', label: 'Звонки', icon: Phone },
  { id: 'files', label: 'Файлы', icon: Folder },
];

export default function Sidebar({
  activeSection = 'chats',
  onSectionChange,
  sectionExpanded,
  onToggleSectionSize,
  onOpenSettings,
  onOpenAccount,
  avatarUrl,
  displayName,
  username,
  unreadCount = 0,
}) {
  return (
    <aside className="sidebar">
      <div className="sidebar__brand"><i aria-hidden="true" /><span>VØIDEN</span></div>

      <nav className="sidebar__navigation" aria-label="Основная навигация">
        {navigationItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;

          return (
            <button
              key={item.id}
              className={`sidebar__button ${isActive ? 'is-active' : ''}`}
              type="button"
              title={item.label}
              aria-label={item.label}
              onClick={() => onSectionChange?.(item.id)}
            >
              <Icon size={19} strokeWidth={1.8} />
              <span className="sidebar__label">{item.label}</span>
              {item.id === 'chats' && unreadCount > 0 && (
                <span className="sidebar__count" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="sidebar__footer">
        {onToggleSectionSize && (
          <button
            className="sidebar__button sidebar__section-size"
            type="button"
            aria-label={sectionExpanded ? 'Показать чат' : 'Развернуть раздел'}
            title={sectionExpanded ? 'Показать чат' : 'Развернуть раздел'}
            onClick={onToggleSectionSize}
          >
            {sectionExpanded ? <Minimize2 size={19} /> : <Maximize2 size={19} />}
            <span className="sidebar__label">{sectionExpanded ? 'Показать чат' : 'Развернуть'}</span>
          </button>
        )}
        <button
          className="sidebar__button"
          type="button"
          title="Настройки"
          aria-label="Настройки"
          onClick={onOpenSettings}
        >
          <Settings size={19} strokeWidth={1.8} />
          <span className="sidebar__label">Настройки</span>
        </button>

        <button
          className="sidebar__profile"
          type="button"
          title="Профиль"
          aria-label="Профиль"
          onClick={onOpenAccount}
        >
          <UserAvatar
            avatarUrl={avatarUrl}
            displayName={displayName}
            username={username}
            size="sm"
          />
          <span className="sidebar__label sidebar__profile-name">{displayName || username}</span>
          <MoreHorizontal className="sidebar__profile-more" size={16} aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
