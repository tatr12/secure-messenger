import { isSafeAvatarDataUrl } from '../../avatarImage';

import './UserAvatar.css';

function avatarInitial(displayName, username) {
  return String(displayName || username || 'V').trim()[0]?.toUpperCase() || 'V';
}

export default function UserAvatar({
  avatarUrl,
  displayName,
  username,
  online = false,
  size = 'md',
  shape = 'round',
  className = '',
}) {
  const label = displayName || username || 'VØIDEN';
  const safeAvatarUrl = isSafeAvatarDataUrl(avatarUrl) ? avatarUrl : '';

  return (
    <span
      className={`user-avatar user-avatar--${size} user-avatar--${shape} ${className}`.trim()}
    >
      <span className="user-avatar__image">
        {safeAvatarUrl ? (
          <img src={safeAvatarUrl} alt={`Аватар ${label}`} />
        ) : (
          avatarInitial(displayName, username)
        )}
      </span>
      {online && <span className="user-avatar__online" aria-label="В сети" />}
    </span>
  );
}
