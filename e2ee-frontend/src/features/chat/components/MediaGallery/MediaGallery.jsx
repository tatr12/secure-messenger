import { useEffect, useRef, useState } from 'react';
import {
  Download,
  File,
  LoaderCircle,
  Mic,
  Video,
  X,
} from 'lucide-react';
import { formatAttachmentSize } from '../../../../attachmentCrypto';
import {
  getAttachmentCategory,
  getConversationAttachments,
} from '../../../../mediaGallery';

import './MediaGallery.css';

const FILTERS = [
  { id: 'all', label: 'Все' },
  { id: 'photos', label: 'Фото' },
  { id: 'videos', label: 'Видео' },
  { id: 'voice', label: 'Аудио' },
  { id: 'files', label: 'Файлы' },
];

function revokeObjectUrl(urlRef) {
  if (!urlRef.current) return;
  URL.revokeObjectURL(urlRef.current);
  urlRef.current = '';
}

function VisualTile({ attachment, category, onPreviewAttachment, onOpen }) {
  const [previewUrl, setPreviewUrl] = useState('');
  const elementRef = useRef(null);
  const previewUrlRef = useRef('');
  const onPreviewRef = useRef(onPreviewAttachment);

  useEffect(() => {
    onPreviewRef.current = onPreviewAttachment;
  }, [onPreviewAttachment]);

  useEffect(() => () => revokeObjectUrl(previewUrlRef), []);

  useEffect(() => {
    const element = elementRef.current;
    if (!element) return undefined;
    let cancelled = false;
    const loadPreview = async () => {
      const blob = await onPreviewRef.current?.(attachment, {
        notifyOnError: false,
      });
      if (!blob || cancelled) return;
      revokeObjectUrl(previewUrlRef);
      const objectUrl = URL.createObjectURL(blob);
      previewUrlRef.current = objectUrl;
      setPreviewUrl(objectUrl);
    };
    const observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void loadPreview();
      }, { rootMargin: '160px 0px' })
      : null;
    if (observer) observer.observe(element);
    else void loadPreview();

    return () => {
      cancelled = true;
      observer?.disconnect();
      revokeObjectUrl(previewUrlRef);
    };
  }, [attachment]);

  const openPreview = async () => {
    if (previewUrl) {
      onOpen({ attachment, category, url: previewUrl });
      return;
    }
    const blob = await onPreviewAttachment?.(attachment);
    if (!blob) return;
    const objectUrl = URL.createObjectURL(blob);
    onOpen({ attachment, category, url: objectUrl, ownUrl: true });
  };

  const isVideo = category === 'videos';
  const label = isVideo ? 'видео' : 'фото';

  return (
    <button
      className="media-gallery__visual"
      ref={elementRef}
      type="button"
      aria-label={`Открыть ${label}: ${attachment.name}`}
      onClick={openPreview}
    >
      {previewUrl ? (
        isVideo ? (
          <video muted playsInline preload="metadata" src={previewUrl}>
            Ваш браузер не поддерживает предпросмотр видео.
          </video>
        ) : (
          <img src={previewUrl} alt={`Расшифрованное фото: ${attachment.name}`} />
        )
      ) : (
        <LoaderCircle className="is-spinning" size={18} />
      )}
    </button>
  );
}

export default function MediaGallery({
  initialCategory = 'all',
  messages = [],
  onPreviewAttachment,
  onDownloadAttachment,
  onClose,
}) {
  const [filter, setFilter] = useState(initialCategory);
  const [mediaPreview, setMediaPreview] = useState(null);
  const attachments = getConversationAttachments(messages, filter);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const closeMediaPreview = () => {
    if (mediaPreview?.ownUrl) URL.revokeObjectURL(mediaPreview.url);
    setMediaPreview(null);
  };

  useEffect(() => () => {
    if (mediaPreview?.ownUrl) URL.revokeObjectURL(mediaPreview.url);
  }, [mediaPreview]);

  return (
    <div className="media-gallery__overlay" onClick={onClose}>
      <section
        className="media-gallery"
        role="dialog"
        aria-modal="true"
        aria-labelledby="media-gallery-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="media-gallery__header">
          <div>
            <span>VØIDEN</span>
            <h2 id="media-gallery-title">Медиа и файлы</h2>
          </div>
          <button type="button" aria-label="Закрыть" onClick={onClose}>
            <X size={19} />
          </button>
        </header>

        <nav className="media-gallery__filters" aria-label="Тип вложений">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              className={filter === item.id ? 'is-active' : ''}
              type="button"
              onClick={() => setFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {attachments.length === 0 ? (
          <div className="media-gallery__empty">В этом диалоге пока нет вложений.</div>
        ) : (
          <div className="media-gallery__items">
            {attachments.map(({ message, attachment }) => {
              const category = getAttachmentCategory(attachment);
              const isPhoto = category === 'photos';
              const isVideo = category === 'videos';
              const isVoice = category === 'voice';
              if (isPhoto || isVideo) {
                return (
                  <VisualTile
                    key={message.id}
                    attachment={attachment}
                    category={category}
                    onPreviewAttachment={onPreviewAttachment}
                    onOpen={setMediaPreview}
                  />
                );
              }
              return (
                <article className="media-gallery__file" key={message.id}>
                  <span className="media-gallery__file-icon">
                    {isVoice ? <Mic size={18} /> : isVideo ? <Video size={18} /> : <File size={18} />}
                  </span>
                  <div>
                    <strong>{isVoice ? 'Голосовое сообщение' : attachment.name}</strong>
                    <small>{formatAttachmentSize(attachment.size)} · E2EE</small>
                  </div>
                  <button
                    type="button"
                    aria-label={`Скачать ${attachment.name}`}
                    title="Расшифровать и скачать"
                    onClick={() => onDownloadAttachment?.(attachment)}
                  >
                    <Download size={17} />
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {mediaPreview && (
        <div
          className="media-gallery__preview"
          role="presentation"
          onClick={(event) => {
            event.stopPropagation();
            closeMediaPreview();
          }}
        >
          {mediaPreview.category === 'videos' ? (
            <video
              controls
              controlsList="nodownload"
              playsInline
              preload="metadata"
              src={mediaPreview.url}
              aria-label={`Зашифрованное видео: ${mediaPreview.attachment.name}`}
              onClick={(event) => event.stopPropagation()}
            >
              Ваш браузер не поддерживает воспроизведение видео.
            </video>
          ) : (
            <img
              src={mediaPreview.url}
              alt={`Расшифрованное фото: ${mediaPreview.attachment.name}`}
              onClick={(event) => event.stopPropagation()}
            />
          )}
          <button
            type="button"
            aria-label="Закрыть просмотр"
            onClick={(event) => {
              event.stopPropagation();
              closeMediaPreview();
            }}
          >
            <X size={20} />
          </button>
        </div>
      )}
    </div>
  );
}
