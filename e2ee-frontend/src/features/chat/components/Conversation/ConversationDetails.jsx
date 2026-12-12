import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { File, Image, Link2, Mic, Phone, ShieldCheck, Video, X } from 'lucide-react';
import { getAttachmentCategory, getConversationAttachments } from '../../../../mediaGallery';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

const sections = [
  ['media', 'Медиа'], ['files', 'Файлы'], ['links', 'Ссылки'], ['voice', 'Голосовые'],
];

function PhotoPreview({ attachment, onPreview }) {
  const box = useRef(null);
  const [src, setSrc] = useState('');
  const load = useEffectEvent(() => onPreview?.(attachment, { notifyOnError: false }));

  useEffect(() => {
    let closed = false;
    let url = '';
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      Promise.resolve(load()).then((blob) => {
        if (closed || !blob) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      }).catch(() => {});
    });
    observer.observe(box.current);
    return () => {
      closed = true;
      observer.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [attachment.id]);

  return <span ref={box}>{src ? <img src={src} alt="" draggable={false} /> : <Image size={20} />}</span>;
}

function getRecentLinks(messages) {
  const links = new Set();
  for (const message of messages.slice(-80).reverse()) {
    if (message.deleted) continue;
    for (const match of String(message.text || '').matchAll(/https?:\/\/[^\s<>"']+/gi)) {
      try {
        const url = new URL(match[0].replace(/[.,;!?]+$/, ''));
        if (url.protocol === 'https:' || url.protocol === 'http:') links.add(url.href);
      } catch {
        // Skip incomplete URLs in message text.
      }
      if (links.size === 4) return [...links];
    }
  }
  return [...links];
}

export default function ConversationDetails({
  profile, username, displayName, messages, keyChanged, onClose, onProfile,
  onAudioCall, onVideoCall, onGallery, onPreview,
}) {
  const [section, setSection] = useState('media');
  const attachments = getConversationAttachments(messages.filter((message) => !message.deleted));
  const recent = attachments.filter(({ attachment }) => {
    const category = getAttachmentCategory(attachment);
    return section === 'media' ? category === 'photos' || category === 'videos' : section === category;
  }).slice(-3).reverse();
  const links = section === 'links' ? getRecentLinks(messages) : [];
  const online = profile?.is_online === true;

  return (
    <aside className="conversation-details" aria-label="Информация о чате">
      <div className="conversation-details__hero">
        <UserAvatar
          className="conversation-details__portrait"
          avatarUrl={profile?.avatar_url}
          username={username}
          displayName={displayName}
          size="hero"
          shape="rounded"
        />
        <button type="button" className="conversation-details__close" aria-label="Скрыть информацию о чате" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
      <div className="conversation-details__body">
        <button className="conversation-details__name" type="button" onClick={onProfile}>
          {displayName}
        </button>
        <p className={`conversation-details__presence ${online ? 'is-online' : ''}`}>
          {online ? 'В сети' : 'Не в сети'}
        </p>
        {profile?.bio && <p className="conversation-details__bio">{profile.bio}</p>}
        <div className="conversation-details__actions">
          <button type="button" aria-label="Аудиозвонок из профиля" onClick={onAudioCall}><Phone size={17} /></button>
          <button type="button" aria-label="Видеозвонок из профиля" onClick={onVideoCall}><Video size={18} /></button>
          <button type="button" aria-label="Открыть галерею" onClick={() => onGallery('all')}><Image size={17} /></button>
        </div>
        <button type="button" className="conversation-details__security" onClick={onProfile}>
          <ShieldCheck size={23} />
          <span>
            <strong>{keyChanged ? 'Ключ изменился' : 'Сквозное шифрование'}</strong>
            <small>Проверить ключ контакта</small>
          </span>
        </button>
        <div className="conversation-details__tabs" aria-label="Вложения и ссылки">
          {sections.map(([key, label]) => (
            <button type="button" key={key} aria-pressed={section === key} onClick={() => setSection(key)}>
              {label}
            </button>
          ))}
        </div>
        {section === 'links' ? (
          links.length ? <ul className="conversation-details__links">{links.map((link) => (
            <li key={link}><a href={link} target="_blank" rel="noopener noreferrer"><Link2 size={15} />{new URL(link).hostname}</a></li>
          ))}</ul> : <p className="conversation-details__empty">Ссылок пока нет</p>
        ) : recent.length ? (
          <div className={`conversation-details__items ${section === 'media' ? 'is-media' : ''}`}>
            {recent.map(({ attachment }) => {
              const category = getAttachmentCategory(attachment);
              const Icon = category === 'videos' ? Video : category === 'voice' ? Mic : File;
              return (
                <button type="button" key={attachment.id} title={attachment.name}
                  aria-label={`Открыть в галерее: ${attachment.name}`} onClick={() => onGallery(category)}>
                  {category === 'photos' ? <PhotoPreview attachment={attachment} onPreview={onPreview} /> : <Icon size={20} />}
                  {section !== 'media' && <span>{attachment.name}</span>}
                </button>
              );
            })}
          </div>
        ) : <p className="conversation-details__empty">Здесь пока пусто</p>}
      </div>
    </aside>
  );
}
