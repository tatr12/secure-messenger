import {
  ArrowLeft,
  Check,
  Globe2,
  LockKeyhole,
  Megaphone,
  ImagePlus,
  Plus,
  Search,
  Send,
  ThumbsDown,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { acceptsAttachmentDrop, CHAT_IMAGE_DRAG_TYPE, prepareChannelImage } from '../../../../channelImage';

import './ChannelsPanel.css';

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9_]{1,62}[a-z0-9])?$/;

function formatCount(count) {
  const value = Number(count) || 0;
  return new Intl.NumberFormat('ru-RU').format(value);
}

function formatPostTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function ChannelVisibility({ visibility }) {
  const isPrivate = visibility === 'private';
  const Icon = isPrivate ? LockKeyhole : Globe2;
  return (
    <span className="channels-panel__visibility">
      <Icon size={14} strokeWidth={1.9} />
      {isPrivate ? 'Приватный' : 'Публичный'}
    </span>
  );
}

function ChannelCard({ channel, action, onOpen, onSubscribe, onUnsubscribe }) {
  const isOwner = channel.role === 'owner';
  const isSubscribed = channel.is_subscribed;
  const busy = Boolean(action);

  return (
    <article className="channels-panel__card">
      <button
        className="channels-panel__card-main"
        type="button"
        onClick={() => void onOpen(channel)}
      >
        <div className="channels-panel__channel-mark" aria-hidden="true">
          <Megaphone size={19} strokeWidth={1.8} />
        </div>
        <span className="channels-panel__card-copy">
          <strong>{channel.title}</strong>
          <span>@{channel.slug}</span>
          {channel.description && <small>{channel.description}</small>}
        </span>
      </button>

      <div className="channels-panel__card-meta">
        <ChannelVisibility visibility={channel.visibility} />
        <span className="channels-panel__members">
          <Users size={14} strokeWidth={1.9} />
          {formatCount(channel.subscriber_count)}
        </span>
      </div>

      <div className="channels-panel__card-action">
        {isOwner ? (
          <span className="channels-panel__owner-label">Ваш канал</span>
        ) : isSubscribed ? (
          <button
            className="channels-panel__secondary-button"
            type="button"
            disabled={busy}
            onClick={() => void onUnsubscribe(channel.slug)}
          >
            <Check size={16} strokeWidth={2} />
            {action === 'unsubscribing' ? 'Отмена…' : 'Вы подписаны'}
          </button>
        ) : channel.visibility === 'public' ? (
          <button
            className="channels-panel__primary-button"
            type="button"
            disabled={busy}
            onClick={() => void onSubscribe(channel.slug)}
          >
            <Plus size={16} strokeWidth={2.1} />
            {action === 'subscribing' ? 'Подписка…' : 'Подписаться'}
          </button>
        ) : null}
      </div>
    </article>
  );
}

function ChannelPostImage({ slug, postId, onLoad }) {
  const [src, setSrc] = useState('');
  const loadImage = useEffectEvent(() => onLoad?.(slug, postId));
  useEffect(() => {
    let active = true;
    let url = '';
    Promise.resolve(loadImage()).then((blob) => {
      if (!active || !blob) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [slug, postId]);
  return src ? <img className="channels-panel__post-image" src={src} alt="Фото публикации" /> : null;
}

export default function ChannelsPanel({
  publicChannels = [],
  myChannels = [],
  loading = false,
  actions = {},
  onLoadPublicChannels,
  onLoadMyChannels,
  onCreateChannel,
  onSubscribe,
  onUnsubscribe,
  onLoadPosts,
  onLoadPostImage,
  onReadChatImage,
  onPublishPost,
  onTogglePostReaction,
}) {
  const [mode, setMode] = useState('discover');
  const [search, setSearch] = useState('');
  const [selectedSlug, setSelectedSlug] = useState('');
  const [posts, setPosts] = useState([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postBody, setPostBody] = useState('');
  const [postImage, setPostImage] = useState(null);
  const [imageError, setImageError] = useState('');
  const [imageLoading, setImageLoading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const imageRequest = useRef(0);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [draft, setDraft] = useState({
    title: '',
    slug: '',
    description: '',
    visibility: 'public',
  });
  const channelLoadRequestRef = useRef(0);
  const firstSearchRunRef = useRef(true);
  const loadersRef = useRef({});
  const selectedChannelSlugRef = useRef('');

  const channelsBySlug = useMemo(
    () => new Map([...publicChannels, ...myChannels].map((channel) => [
      channel.slug,
      channel,
    ])),
    [myChannels, publicChannels],
  );
  const selectedChannel = channelsBySlug.get(selectedSlug) || null;
  const shownChannels = mode === 'discover' ? publicChannels : myChannels;
  const canPublish = ['owner', 'admin'].includes(selectedChannel?.role);

  useEffect(() => {
    loadersRef.current = {
      onLoadMyChannels,
      onLoadPosts,
      onLoadPublicChannels,
    };
  }, [onLoadMyChannels, onLoadPosts, onLoadPublicChannels]);

  useEffect(() => {
    void loadersRef.current.onLoadPublicChannels?.('');
    void loadersRef.current.onLoadMyChannels?.();
  }, []);

  useEffect(() => {
    if (firstSearchRunRef.current) {
      firstSearchRunRef.current = false;
      return undefined;
    }
    const timeout = window.setTimeout(() => {
      void loadersRef.current.onLoadPublicChannels?.(search);
    }, 220);
    return () => window.clearTimeout(timeout);
  }, [search]);

  const clearImage = () => {
    imageRequest.current += 1;
    setPostImage(null);
    setImageError('');
    setImageLoading(false);
  };

  const attachImage = async (file, attachmentId = '') => {
    if (!file && !attachmentId) return;
    const request = ++imageRequest.current;
    setImageError('');
    setImageLoading(true);
    try {
      const blob = file || await onReadChatImage?.(attachmentId);
      const data = await prepareChannelImage(blob);
      if (request === imageRequest.current) setPostImage({ data, fromChat: Boolean(attachmentId) });
    } catch (error) {
      if (request === imageRequest.current) setImageError(error.message || 'Не удалось добавить фото.');
    } finally {
      if (request === imageRequest.current) setImageLoading(false);
    }
  };

  const openChannel = async (channel) => {
    const requestId = channelLoadRequestRef.current + 1;
    channelLoadRequestRef.current = requestId;
    selectedChannelSlugRef.current = channel.slug;
    setSelectedSlug(channel.slug);
    setPostBody('');
    clearImage();
    setPosts([]);
    setPostsLoading(true);
    try {
      const loadedPosts = await loadersRef.current.onLoadPosts?.(channel.slug);
      if (requestId === channelLoadRequestRef.current && Array.isArray(loadedPosts)) {
        setPosts(loadedPosts);
      }
    } finally {
      if (requestId === channelLoadRequestRef.current) setPostsLoading(false);
    }
  };

  const closeChannel = () => {
    channelLoadRequestRef.current += 1;
    selectedChannelSlugRef.current = '';
    setSelectedSlug('');
    setPosts([]);
    setPostBody('');
    clearImage();
  };

  const createChannel = async (event) => {
    event.preventDefault();
    const title = draft.title.trim();
    const slug = draft.slug.trim().toLowerCase();
    if (!title) {
      setCreateError('Укажите название канала.');
      return;
    }
    if (!SLUG_PATTERN.test(slug)) {
      setCreateError('Латиница, цифры и нижнее подчёркивание; от 3 до 64 символов.');
      return;
    }

    setCreateError('');
    const channel = await onCreateChannel?.({
      title,
      slug,
      description: draft.description.trim(),
      visibility: draft.visibility,
    });
    if (!channel) return;

    setCreating(false);
    setDraft({ title: '', slug: '', description: '', visibility: 'public' });
    setMode('mine');
    void openChannel(channel);
  };

  const publishPost = async (event) => {
    event.preventDefault();
    const body = postBody.trim();
    if ((!body && !postImage) || !canPublish || !selectedChannel || imageLoading
      || actions[`post:${selectedChannel.slug}`]) return;

    const targetSlug = selectedChannel.slug;
    const clientPostId = globalThis.crypto?.randomUUID?.();
    const post = await onPublishPost?.(targetSlug, {
      body,
      ...(postImage ? { image_data_url: postImage.data } : {}),
      ...(clientPostId ? { client_post_id: clientPostId } : {}),
    });
    if (!post || selectedChannelSlugRef.current !== targetSlug) return;

    setPosts((current) => (
      current.some((item) => item.id === post.id) ? current : [...current, post]
    ));
    setPostBody('');
    clearImage();
  };

  const togglePostReaction = async (post, reaction) => {
    if (!selectedChannel || !post?.id) return;

    const targetSlug = selectedChannel.slug;
    const summary = await onTogglePostReaction?.(targetSlug, post.id, reaction);
    if (!summary || selectedChannelSlugRef.current !== targetSlug) return;

    setPosts((current) => current.map((item) => (
      item.id === post.id ? { ...item, ...summary } : item
    )));
  };

  if (selectedChannel) {
    return (
      <section
        className={`channels-panel channels-panel--feed ${dragOver ? 'is-receiving-image' : ''}`}
        onDragOver={(event) => {
          if (!canPublish || !acceptsAttachmentDrop(event.dataTransfer, { chatImage: true })) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          setDragOver(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setDragOver(false);
        }}
        onDrop={(event) => {
          if (!acceptsAttachmentDrop(event.dataTransfer, { chatImage: true })) return;
          event.preventDefault();
          setDragOver(false);
          if (!canPublish || actions[`post:${selectedChannel.slug}`]) return;
          const attachmentId = event.dataTransfer.getData(CHAT_IMAGE_DRAG_TYPE);
          void attachImage(event.dataTransfer.files[0], attachmentId);
        }}
      >
        <header className="channels-panel__feed-header">
          <button
            className="channels-panel__back-button"
            type="button"
            aria-label="Вернуться к каналам"
            onClick={closeChannel}
          >
            <ArrowLeft size={19} />
          </button>
          <div className="channels-panel__feed-title">
            <span>Канал</span>
            <h1>{selectedChannel.title}</h1>
            <p>@{selectedChannel.slug}</p>
          </div>
          <div className="channels-panel__feed-actions">
            {selectedChannel.is_subscribed && selectedChannel.role !== 'owner' && (
              <button
                className="channels-panel__secondary-button"
                type="button"
                disabled={Boolean(actions[`unsubscribe:${selectedChannel.slug}`])}
                onClick={() => void onUnsubscribe?.(selectedChannel.slug)}
              >
                <Check size={16} />
                Вы подписаны
              </button>
            )}
            {!selectedChannel.is_subscribed && selectedChannel.visibility === 'public' && (
              <button
                className="channels-panel__primary-button"
                type="button"
                disabled={Boolean(actions[`subscribe:${selectedChannel.slug}`])}
                onClick={() => void onSubscribe?.(selectedChannel.slug)}
              >
                <Plus size={16} />
                Подписаться
              </button>
            )}
          </div>
        </header>

        <div className="channels-panel__channel-summary">
          <div className="channels-panel__channel-mark" aria-hidden="true">
            <Megaphone size={22} strokeWidth={1.8} />
          </div>
          <div>
            <div className="channels-panel__summary-meta">
              <ChannelVisibility visibility={selectedChannel.visibility} />
              <span className="channels-panel__members">
                <Users size={14} strokeWidth={1.9} />
                {formatCount(selectedChannel.subscriber_count)} подписчиков
              </span>
            </div>
            {selectedChannel.description && <p>{selectedChannel.description}</p>}
            <small>
              Публикации хранятся на сервере и не являются E2EE-сообщениями.
            </small>
          </div>
        </div>

        <div className="channels-panel__posts" aria-live="polite">
          {postsLoading && <p className="channels-panel__loading">Загрузка публикаций…</p>}
          {!postsLoading && posts.length === 0 && (
            <div className="channels-panel__empty-feed">
              <Megaphone size={24} strokeWidth={1.5} />
              <strong>Публикаций пока нет</strong>
              <p>{canPublish
                ? 'Напишите первую запись для подписчиков.'
                : 'Новые публикации появятся здесь.'}</p>
            </div>
          )}
          {posts.map((post) => (
            <article className="channels-panel__post" key={post.id}>
              <div className="channels-panel__post-channel">
                <div className="channels-panel__post-mark" aria-hidden="true">
                  <Megaphone size={16} strokeWidth={2} />
                </div>
                <div>
                  <strong>{post.channel?.title || selectedChannel.title}</strong>
                  <span>{formatPostTime(post.created_at)}</span>
                </div>
              </div>
              {post.has_image && (
                <ChannelPostImage slug={selectedChannel.slug} postId={post.id} onLoad={onLoadPostImage} />
              )}
              {post.body && <p>{post.body}</p>}
              <div className="channels-panel__post-reactions" aria-label="Реакции">
                {[
                  { type: 'like', label: 'Нравится', Icon: ThumbsUp, count: post.likes },
                  { type: 'dislike', label: 'Не нравится', Icon: ThumbsDown, count: post.dislikes },
                ].map(({ type, label, Icon, count }) => (
                  <button
                    className={post.my_reaction === type ? 'is-active' : ''}
                    type="button"
                    key={type}
                    aria-label={label}
                    aria-pressed={post.my_reaction === type}
                    disabled={Boolean(actions[`reaction:${selectedChannel.slug}:${post.id}`])}
                    onClick={() => void togglePostReaction(post, type)}
                  >
                    <Icon size={15} strokeWidth={2} />
                    <span>{formatCount(count)}</span>
                  </button>
                ))}
              </div>
            </article>
          ))}
        </div>

        {canPublish && (
          <form className="channels-panel__composer" onSubmit={publishPost}>
            <textarea
              value={postBody}
              maxLength={4096}
              placeholder="Напишите публикацию…"
              onChange={(event) => setPostBody(event.target.value)}
            />
            {postImage && (
              <div className="channels-panel__draft-image">
                <img src={postImage.data} alt="Фото в черновике" />
                <button type="button" aria-label="Убрать фото" onClick={clearImage}>
                  <X size={17} />
                </button>
                {postImage.fromChat && (
                  <small>После публикации фото увидят читатели канала.</small>
                )}
              </div>
            )}
            {imageLoading && <p role="status">Подготавливаем фото…</p>}
            {imageError && <p role="alert">{imageError}</p>}
            <div className="channels-panel__composer-actions">
              <label className="channels-panel__add-image">
                <ImagePlus size={17} />
                Добавить фото
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={Boolean(actions[`post:${selectedChannel.slug}`])}
                  onChange={(event) => {
                    void attachImage(event.target.files[0]);
                    event.target.value = '';
                  }}
                />
              </label>
              <button
                className="channels-panel__primary-button"
                type="submit"
                disabled={(!postBody.trim() && !postImage) || imageLoading || Boolean(actions[`post:${selectedChannel.slug}`])}
              >
                <Send size={16} />
                {actions[`post:${selectedChannel.slug}`] ? 'Публикация…' : 'Опубликовать'}
              </button>
            </div>
          </form>
        )}
      </section>
    );
  }

  return (
    <section className="channels-panel">
      <header className="channels-panel__header">
        <div>
          <span>Публикации VØIDEN</span>
          <h1>Каналы</h1>
          <p>Подписывайтесь на публичные каналы и ведите собственные.</p>
        </div>
        <button
          className="channels-panel__create-button"
          type="button"
          onClick={() => {
            setCreateError('');
            setCreating(true);
          }}
        >
          <Plus size={18} />
          Создать канал
        </button>
      </header>

      <div className="channels-panel__notice">
        <LockKeyhole size={18} strokeWidth={1.8} />
        <p>Каналы — серверные публикации. Для личного E2EE-общения используйте чаты.</p>
      </div>

      <div className="channels-panel__tabs" role="tablist" aria-label="Каналы">
        <button
          className={mode === 'discover' ? 'is-active' : ''}
          type="button"
          role="tab"
          aria-selected={mode === 'discover'}
          onClick={() => setMode('discover')}
        >
          Открыть
        </button>
        <button
          className={mode === 'mine' ? 'is-active' : ''}
          type="button"
          role="tab"
          aria-selected={mode === 'mine'}
          onClick={() => setMode('mine')}
        >
          Мои каналы
          {myChannels.length > 0 && <span>{myChannels.length}</span>}
        </button>
      </div>

      {mode === 'discover' && (
        <label className="channels-panel__search">
          <Search size={18} strokeWidth={1.8} />
          <input
            type="search"
            placeholder="Найти публичный канал"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button type="button" aria-label="Очистить поиск" onClick={() => setSearch('')}>
              <X size={16} />
            </button>
          )}
        </label>
      )}

      <div className="channels-panel__list">
        {loading && <p className="channels-panel__loading">Загрузка каналов…</p>}
        {!loading && shownChannels.length === 0 && (
          <div className="channels-panel__empty">
            <Megaphone size={26} strokeWidth={1.5} />
            <strong>{mode === 'discover'
              ? 'Публичных каналов пока нет'
              : 'Вы пока не подписаны на каналы'}</strong>
            <p>{mode === 'discover'
              ? 'Создайте первый канал или повторите поиск позже.'
              : 'Откройте каталог, чтобы найти интересные публикации.'}</p>
          </div>
        )}
        {!loading && shownChannels.map((channel) => (
          <ChannelCard
            action={actions[
              channel.is_subscribed ? `unsubscribe:${channel.slug}` : `subscribe:${channel.slug}`
            ]}
            channel={channel}
            key={channel.slug}
            onOpen={openChannel}
            onSubscribe={onSubscribe}
            onUnsubscribe={onUnsubscribe}
          />
        ))}
      </div>

      {creating && (
        <div className="channels-panel__modal-backdrop" role="presentation">
          <form className="channels-panel__modal" onSubmit={createChannel}>
            <button
              className="channels-panel__modal-close"
              type="button"
              aria-label="Закрыть создание канала"
              onClick={() => setCreating(false)}
            >
              <X size={19} />
            </button>
            <span>Новый канал</span>
            <h2>Создайте свою площадку</h2>
            <p>Первые публикации будут доступны после создания.</p>

            <label>
              Название
              <input
                autoFocus
                maxLength={80}
                placeholder="Например, VØIDEN News"
                value={draft.title}
                onChange={(event) => setDraft((current) => ({
                  ...current,
                  title: event.target.value,
                }))}
              />
            </label>
            <label>
              Адрес канала
              <span className="channels-panel__slug-input">
                <b>@</b>
                <input
                  maxLength={64}
                  placeholder="voiden_news"
                  value={draft.slug}
                  onChange={(event) => setDraft((current) => ({
                    ...current,
                    slug: event.target.value.toLowerCase(),
                  }))}
                />
              </span>
            </label>
            <label>
              Описание <em>необязательно</em>
              <textarea
                maxLength={2000}
                placeholder="О чём этот канал?"
                value={draft.description}
                onChange={(event) => setDraft((current) => ({
                  ...current,
                  description: event.target.value,
                }))}
              />
            </label>
            <fieldset>
              <legend>Видимость</legend>
              <label>
                <input
                  checked={draft.visibility === 'public'}
                  name="channel-visibility"
                  type="radio"
                  value="public"
                  onChange={() => setDraft((current) => ({ ...current, visibility: 'public' }))}
                />
                <Globe2 size={16} />
                Публичный — доступен в каталоге
              </label>
              <label>
                <input
                  checked={draft.visibility === 'private'}
                  name="channel-visibility"
                  type="radio"
                  value="private"
                  onChange={() => setDraft((current) => ({ ...current, visibility: 'private' }))}
                />
                <LockKeyhole size={16} />
                Приватный — доступ по приглашению
              </label>
            </fieldset>
            {createError && <p className="channels-panel__form-error">{createError}</p>}
            <button
              className="channels-panel__primary-button"
              type="submit"
              disabled={Boolean(actions.create)}
            >
              <Megaphone size={16} />
              {actions.create ? 'Создание…' : 'Создать канал'}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
