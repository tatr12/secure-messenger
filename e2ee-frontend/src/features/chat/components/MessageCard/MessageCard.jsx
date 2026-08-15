import { forwardRef, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CheckCheck,
  Clock3,
  Download,
  File,
  Forward,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  PhoneCall,
  PhoneOff,
  Reply,
  RotateCcw,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { formatAttachmentSize } from '../../../../attachmentCrypto';
import {
  isPlayableVoiceMessage,
  isPreviewableImage,
  isPreviewableVideo,
} from '../../../../attachmentPresentation';
import { MESSAGE_REACTIONS } from '../../messageEvents';
import { getMessageStatusLabel } from '../../messageStatus';
import VoicePlayer from '../VoicePlayer/VoicePlayer';

import './MessageCard.css';

function highlightText(text, query) {
  const source = String(text ?? '');
  const cleanQuery = query.trim();
  if (!cleanQuery) return source;

  const normalizedSource = source.toLocaleLowerCase('ru-RU');
  const normalizedQuery = cleanQuery.toLocaleLowerCase('ru-RU');
  const parts = [];
  let cursor = 0;
  let matchIndex = normalizedSource.indexOf(normalizedQuery, cursor);

  while (matchIndex !== -1) {
    if (matchIndex > cursor) {
      parts.push(source.slice(cursor, matchIndex));
    }
    const matchEnd = matchIndex + cleanQuery.length;
    parts.push(
      <mark key={`${matchIndex}-${matchEnd}`}>
        {source.slice(matchIndex, matchEnd)}
      </mark>,
    );
    cursor = matchEnd;
    matchIndex = normalizedSource.indexOf(normalizedQuery, cursor);
  }

  if (cursor < source.length) parts.push(source.slice(cursor));
  return parts;
}

function revokeObjectUrl(objectUrlRef) {
  if (!objectUrlRef.current) return;
  URL.revokeObjectURL(objectUrlRef.current);
  objectUrlRef.current = '';
}

const MessageCard = forwardRef(function MessageCard({
  text,
  time,
  isMine = false,
  status = "",
  message,
  currentUsername,
  edited = false,
  deleted = false,
  replyTo = null,
  reactions = [],
  attachment = null,
  attachmentProcessing = false,
  highlightQuery = '',
  onRetry,
  onReply,
  onOpenReplyTarget,
  onEdit,
  onDelete,
  onDeleteForSelf,
  onForward,
  onToggleReaction,
  onDownloadAttachment,
  onPreviewAttachment,
  messageDeleting = false,
  interactionDisabled = false,
  focused = false,
}, ref) {
  const [actionsOpen, setActionsOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [attachmentPreview, setAttachmentPreview] = useState(null);
  const [inlineImageUrl, setInlineImageUrl] = useState('');
  const [voiceUrl, setVoiceUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [imageActionsVisible, setImageActionsVisible] = useState(false);
  const attachmentElementRef = useRef(null);
  const voiceElementRef = useRef(null);
  const videoElementRef = useRef(null);
  const inlineImageUrlRef = useRef('');
  const voiceUrlRef = useRef('');
  const videoUrlRef = useRef('');
  const dialogPreviewUrlRef = useRef('');
  const previewAttachmentRef = useRef(onPreviewAttachment);
  const attachmentRef = useRef(attachment);
  const isMountedRef = useRef(true);
  const isImageAttachment = isPreviewableImage(attachment);
  const isVoiceAttachment = isPlayableVoiceMessage(attachment);
  const isVideoAttachment = isPreviewableVideo(attachment);
  const statusLabel = getMessageStatusLabel(status);
  const statusIcon = {
    sending: <Clock3 size={13} />,
    sent: <Check size={14} />,
    delivered: <CheckCheck size={14} />,
    read: <CheckCheck size={14} />,
  }[status];
  const actionsAvailable = (
    !interactionDisabled &&
    !deleted &&
    !['sending', 'error'].includes(status)
  );
  const canDeleteForSelf = Number.isInteger(message?.serverId);
  const isPhotoOnly = (
    isImageAttachment &&
    !String(text ?? '').trim() &&
    !replyTo &&
    !message.forwarded
  );
  const isVoiceOnly = (
    isVoiceAttachment &&
    !String(text ?? '').trim() &&
    !replyTo &&
    !message.forwarded
  );
  const isVideoOnly = (
    isVideoAttachment &&
    !String(text ?? '').trim() &&
    !replyTo &&
    !message.forwarded
  );

  const releaseAttachmentPreview = () => {
    revokeObjectUrl(dialogPreviewUrlRef);
    setAttachmentPreview(null);
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      revokeObjectUrl(inlineImageUrlRef);
      revokeObjectUrl(voiceUrlRef);
      revokeObjectUrl(videoUrlRef);
      revokeObjectUrl(dialogPreviewUrlRef);
    };
  }, []);

  useEffect(() => {
    previewAttachmentRef.current = onPreviewAttachment;
  }, [onPreviewAttachment]);

  useEffect(() => {
    attachmentRef.current = attachment;
  }, [attachment]);

  useEffect(() => {
    if (!isImageAttachment || !attachmentElementRef.current) return undefined;

    let cancelled = false;
    const loadInlinePreview = async () => {
      const currentAttachment = attachmentRef.current;
      if (!currentAttachment) return;

      const blob = await previewAttachmentRef.current?.(currentAttachment, {
        notifyOnError: false,
      });
      if (!blob || cancelled || !isMountedRef.current) return;

      revokeObjectUrl(inlineImageUrlRef);
      const objectUrl = URL.createObjectURL(blob);
      inlineImageUrlRef.current = objectUrl;
      setInlineImageUrl(objectUrl);
    };

    const observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void loadInlinePreview();
      }, { rootMargin: '160px 0px' })
      : null;

    if (observer) {
      observer.observe(attachmentElementRef.current);
    } else {
      void loadInlinePreview();
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      revokeObjectUrl(inlineImageUrlRef);
    };
  }, [attachment?.id, attachment?.type, isImageAttachment]);

  useEffect(() => {
    if (!isVoiceAttachment || !voiceElementRef.current) return undefined;

    let cancelled = false;
    const loadVoice = async () => {
      const currentAttachment = attachmentRef.current;
      if (!currentAttachment) return;

      const blob = await previewAttachmentRef.current?.(currentAttachment, {
        notifyOnError: false,
      });
      if (!blob || cancelled || !isMountedRef.current) return;

      revokeObjectUrl(voiceUrlRef);
      const objectUrl = URL.createObjectURL(blob);
      voiceUrlRef.current = objectUrl;
      setVoiceUrl(objectUrl);
    };

    const observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void loadVoice();
      }, { rootMargin: '160px 0px' })
      : null;

    if (observer) observer.observe(voiceElementRef.current);
    else void loadVoice();

    return () => {
      cancelled = true;
      observer?.disconnect();
      revokeObjectUrl(voiceUrlRef);
    };
  }, [attachment?.id, attachment?.type, isVoiceAttachment]);

  useEffect(() => {
    if (!isVideoAttachment || !videoElementRef.current) return undefined;

    let cancelled = false;
    const loadVideo = async () => {
      const currentAttachment = attachmentRef.current;
      if (!currentAttachment) return;

      const blob = await previewAttachmentRef.current?.(currentAttachment, {
        notifyOnError: false,
      });
      if (!blob || cancelled || !isMountedRef.current) return;

      revokeObjectUrl(videoUrlRef);
      const objectUrl = URL.createObjectURL(blob);
      videoUrlRef.current = objectUrl;
      setVideoUrl(objectUrl);
    };

    const observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void loadVideo();
      }, { rootMargin: '160px 0px' })
      : null;

    if (observer) observer.observe(videoElementRef.current);
    else void loadVideo();

    return () => {
      cancelled = true;
      observer?.disconnect();
      revokeObjectUrl(videoUrlRef);
    };
  }, [attachment?.id, attachment?.type, isVideoAttachment]);

  const openAttachmentPreview = async () => {
    if (!isImageAttachment && !isVideoAttachment) return;

    const previewUrl = isImageAttachment ? inlineImageUrl : videoUrl;
    const kind = isImageAttachment ? 'image' : 'video';

    if (previewUrl) {
      setAttachmentPreview({
        name: attachment.name,
        size: attachment.size,
        url: previewUrl,
        kind,
      });
      return;
    }

    const blob = await onPreviewAttachment?.(attachment);
    if (!blob || !isMountedRef.current) return;

    revokeObjectUrl(dialogPreviewUrlRef);
    const objectUrl = URL.createObjectURL(blob);
    dialogPreviewUrlRef.current = objectUrl;
    setAttachmentPreview({
      name: attachment.name,
      size: attachment.size,
      url: objectUrl,
      kind,
    });
  };

  const runAction = (action) => {
    setActionsOpen(false);
    setDeleteConfirm(false);
    action?.(message);
  };

  if (deleted) return null;

  if (message.type === 'call') {
    const callEnded = message.call?.phase === 'ended';
    const isVideoCall = message.call?.mediaType === 'video';
    const callLabel = isVideoCall ? 'Видеозвонок' : 'Аудиозвонок';
    return (
      <article ref={ref} className="call-message">
        <span className={`call-message__icon ${callEnded ? 'is-ended' : ''}`}>
          {callEnded ? <PhoneOff size={16} /> : isVideoCall ? <Video size={16} /> : <PhoneCall size={16} />}
        </span>
        <div className="call-message__content">
          <strong>{callEnded ? `${callLabel} завершён` : message.text}</strong>
          {callEnded && message.call?.durationLabel && (
            <span>Длительность: {message.call.durationLabel}</span>
          )}
        </div>
        <time>{time}</time>
      </article>
    );
  }

  return (
    <article
      ref={ref}
      className={`message-card ${isMine ? 'is-mine' : ''} ${isPhotoOnly ? 'is-photo-only' : ''} ${isVoiceOnly ? 'is-voice-only' : ''} ${isVideoOnly ? 'is-video-only' : ''} ${status === 'error' ? 'has-error' : ''} ${focused ? 'is-focused' : ''}`}
    >
      {replyTo && !replyTo.deleted && (
        <button
          className="message-card__reply"
          type="button"
          disabled={!replyTo.available}
          title={replyTo.available ? 'Перейти к исходному сообщению' : undefined}
          onClick={() => onOpenReplyTarget?.(replyTo)}
        >
          <strong>
            {replyTo.from === currentUsername ? 'Вы' : 'Собеседник'}
          </strong>
          <span>
            {!replyTo.available ? 'Сообщение не загружено' : replyTo.text}
          </span>
        </button>
      )}

      {message.forwarded && (
        <p className="message-card__forwarded">
          <Forward size={13} />
          Переслано
        </p>
      )}
      {attachment && (
        <div
          ref={isImageAttachment
            ? attachmentElementRef
            : isVideoAttachment
              ? videoElementRef
              : null}
          className={`message-card__attachment ${
            inlineImageUrl ? 'has-image-preview' : ''
          } ${videoUrl ? 'has-video-preview' : ''} ${
            isVoiceAttachment ? 'is-voice-message' : ''
          }`}
        >
              {isImageAttachment ? (
                <>
                  {inlineImageUrl ? (
                    <button
                      className="message-card__image-preview"
                      type="button"
                      aria-label={imageActionsVisible
                        ? `Открыть ${attachment.name}`
                        : `Показать действия с ${attachment.name}`}
                      title={imageActionsVisible
                        ? 'Открыть изображение'
                        : 'Показать действия'}
                      onClick={() => {
                        if (imageActionsVisible) {
                          void openAttachmentPreview();
                          return;
                        }
                        setImageActionsVisible(true);
                        setDeleteConfirm(false);
                      }}
                    >
                      <img
                        src={inlineImageUrl}
                        alt={`Расшифрованное изображение: ${attachment.name}`}
                      />
                    </button>
                  ) : (
                    <div className="message-card__image-loading" aria-live="polite">
                      {attachmentProcessing
                        ? <LoaderCircle className="is-spinning" size={20} />
                        : 'Загружаем защищённое фото…'}
                    </div>
                  )}
                  {imageActionsVisible && actionsAvailable && (
                    <div className="message-card__image-actions">
                      <button
                        className="message-card__image-actions-trigger"
                        type="button"
                        aria-label="Действия с фотографией"
                        aria-expanded={actionsOpen}
                        onClick={() => {
                          setDeleteConfirm(false);
                          setActionsOpen((current) => !current);
                        }}
                      >
                        <MoreHorizontal size={18} />
                      </button>
                    </div>
                  )}
                </>
              ) : isVoiceAttachment ? (
                <div
                  className="message-card__voice"
                  ref={voiceElementRef}
                  aria-label="Голосовое сообщение"
                >
                  <div>
                    {voiceUrl ? (
                      <VoicePlayer key={voiceUrl} src={voiceUrl} />
                    ) : (
                      <small>
                        {attachmentProcessing
                          ? <LoaderCircle className="is-spinning" size={14} />
                          : 'Расшифровываем аудио…'}
                      </small>
                    )}
                  </div>
                </div>
              ) : isVideoAttachment ? (
                videoUrl ? (
                  <video
                    className="message-card__video"
                    controls
                    controlsList="nodownload"
                    playsInline
                    preload="metadata"
                    src={videoUrl}
                    aria-label={`Зашифрованное видео: ${attachment.name}`}
                  >
                    Ваш браузер не поддерживает воспроизведение видео.
                  </video>
                ) : (
                  <div className="message-card__image-loading" aria-live="polite">
                    {attachmentProcessing
                      ? <LoaderCircle className="is-spinning" size={20} />
                      : 'Расшифровываем защищённое видео…'}
                  </div>
                )
              ) : (
                <div className="message-card__attachment-details">
                  <span className="message-card__attachment-icon">
                    <File size={21} />
                  </span>
                  <span className="message-card__attachment-info">
                    <strong>{attachment.name}</strong>
                    <small>
                      {formatAttachmentSize(attachment.size)} · E2EE
                    </small>
                  </span>
                  <span className="message-card__attachment-actions">
                    <button
                      type="button"
                      aria-label={`Скачать ${attachment.name}`}
                      title="Расшифровать и скачать"
                      disabled={attachmentProcessing}
                      onClick={() => onDownloadAttachment?.(attachment)}
                    >
                      {attachmentProcessing
                        ? <LoaderCircle className="is-spinning" size={18} />
                        : <Download size={18} />}
                    </button>
                  </span>
                </div>
              )}
        </div>
      )}
      {text && (
        <p className="message-card__text">
          {highlightText(text, highlightQuery)}
        </p>
      )}

      {reactions.length > 0 && (
        <div className="message-card__reactions">
          {reactions.map((reaction) => (
            <button
              key={reaction.emoji}
              className={reaction.reactedByMe ? 'is-mine' : ''}
              type="button"
              aria-label={`${reaction.emoji}, реакций: ${reaction.count}`}
              disabled={interactionDisabled}
              onClick={() => onToggleReaction?.(message, reaction.emoji)}
            >
              <span>{reaction.emoji}</span>
              {reaction.count}
            </button>
          ))}
        </div>
      )}

      <div className="message-card__meta">
        {edited && <span>изменено</span>}
        <time>{time}</time>

        {isMine && (
          status === 'error' ? (
            <button
              className="message-status message-status--retry"
              type="button"
              title="Повторить отправку"
              aria-label="Повторить отправку сообщения"
              onClick={onRetry}
            >
              <RotateCcw size={13} />
              Повторить
            </button>
          ) : (
            <span
              className={`message-status message-status--${status}`}
              title={statusLabel}
              aria-label={statusLabel}
            >
              {statusIcon}
            </span>
          )
        )}

        {actionsAvailable && (
          <div className={`message-card__actions ${
            isImageAttachment ? 'is-image-actions' : ''
          }`}>
            {!isImageAttachment && (
              <button
                className="message-card__actions-trigger"
                type="button"
                aria-label="Действия с сообщением"
                aria-expanded={actionsOpen}
                onClick={() => {
                  setDeleteConfirm(false);
                  setActionsOpen((current) => !current);
                }}
              >
                <MoreHorizontal size={16} />
              </button>
            )}

            {actionsOpen && (
              <div className="message-card__menu" role="menu">
                {deleteConfirm ? (
                  <div className="message-card__delete-confirm">
                    <strong>Удалить сообщение?</strong>
                    <div>
                      {canDeleteForSelf && (
                        <button
                          type="button"
                          disabled={messageDeleting}
                          onClick={() => runAction(onDeleteForSelf)}
                        >
                          Только у меня
                        </button>
                      )}
                      {isMine && (
                        <button
                          className="is-danger"
                          type="button"
                          disabled={messageDeleting}
                          onClick={() => runAction(onDelete)}
                        >
                          У всех
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={messageDeleting}
                        onClick={() => setDeleteConfirm(false)}
                      >
                        Отмена
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div
                      className="message-card__reaction-picker"
                      aria-label="Добавить реакцию"
                    >
                      {MESSAGE_REACTIONS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          aria-label={`Реакция ${emoji}`}
                          onClick={() => {
                            setActionsOpen(false);
                            onToggleReaction?.(message, emoji);
                          }}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runAction(onReply)}
                    >
                      <Reply size={15} />
                      Ответить
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runAction(onForward)}
                    >
                      <Forward size={15} />
                      Переслать
                    </button>
                    {(isImageAttachment || isVideoAttachment) && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => runAction(openAttachmentPreview)}
                      >
                        {isVideoAttachment ? <Video size={15} /> : <File size={15} />}
                        {isVideoAttachment ? 'Открыть видео' : 'Открыть фото'}
                      </button>
                    )}
                    {attachment && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={attachmentProcessing}
                        onClick={() => runAction(() => (
                          onDownloadAttachment?.(attachment)
                        ))}
                      >
                        <Download size={15} />
                        {isVoiceAttachment
                          ? 'Сохранить аудио'
                          : isVideoAttachment
                            ? 'Сохранить видео'
                            : isImageAttachment
                              ? 'Сохранить фото'
                              : 'Сохранить файл'}
                      </button>
                    )}
                    {isMine && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => runAction(onEdit)}
                      >
                        <Pencil size={15} />
                        Редактировать
                      </button>
                    )}
                    {(isMine || canDeleteForSelf) && (
                      <button
                        className="is-danger"
                        type="button"
                        role="menuitem"
                        onClick={() => setDeleteConfirm(true)}
                      >
                        <Trash2 size={15} />
                        Удалить
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {attachmentPreview && createPortal(
        <div
          className="attachment-preview"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              releaseAttachmentPreview();
            }
          }}
        >
          <section
            className="attachment-preview__dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`Просмотр ${attachmentPreview.name}`}
          >
            <header className="attachment-preview__header">
              <div>
                <strong>{attachmentPreview.name}</strong>
                <span>
                  {formatAttachmentSize(attachmentPreview.size)} · E2EE
                </span>
              </div>
              <button
                type="button"
                aria-label="Закрыть просмотр"
                title="Закрыть"
                onClick={releaseAttachmentPreview}
              >
                <X size={20} />
              </button>
            </header>
            {attachmentPreview.kind === 'video' ? (
              <video
                className="attachment-preview__video"
                controls
                controlsList="nodownload"
                playsInline
                preload="metadata"
                src={attachmentPreview.url}
                aria-label={`Зашифрованное видео: ${attachmentPreview.name}`}
              >
                Ваш браузер не поддерживает воспроизведение видео.
              </video>
            ) : (
              <img
                className="attachment-preview__image"
                src={attachmentPreview.url}
                alt={`Расшифрованное изображение: ${attachmentPreview.name}`}
              />
            )}
          </section>
        </div>,
        document.body,
      )}
    </article>
  );
});

export default MessageCard;
