import { useEffect, useRef, useState } from 'react';

import {
  Paperclip,
  Smile,
  Send,
  X,
} from 'lucide-react';
import {
  formatAttachmentSize,
  MAX_ATTACHMENT_BYTES,
} from '../../../../attachmentCrypto';
import { isPreviewableImage } from '../../../../attachmentPresentation';

import './Composer.css';

export default function Composer({
  onSend,
  context,
  onCancelContext,
  uploading = false,
  disabled = false,
}) {
  const [text, setText] = useState(
    context?.mode === 'edit' ? context.message.text : '',
  );
  const [selectedFile, setSelectedFile] = useState(null);
  const [selectedFilePreviewUrl, setSelectedFilePreviewUrl] = useState('');
  const [fileError, setFileError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef(null);
  const selectedFilePreviewUrlRef = useRef('');
  const busy = uploading || submitting || disabled;

  const revokeSelectedFilePreview = () => {
    if (selectedFilePreviewUrlRef.current) {
      URL.revokeObjectURL(selectedFilePreviewUrlRef.current);
      selectedFilePreviewUrlRef.current = '';
    }
    setSelectedFilePreviewUrl('');
  };

  const clearSelectedFile = () => {
    revokeSelectedFilePreview();
    setSelectedFile(null);
    setFileError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  useEffect(() => () => {
    if (selectedFilePreviewUrlRef.current) {
      URL.revokeObjectURL(selectedFilePreviewUrlRef.current);
    }
  }, []);

  const handleSubmit = async (event) => {
    event.preventDefault();

    const value = text.trim();

    if ((!value && !selectedFile) || busy || fileError) return;

    setSubmitting(true);
    try {
      const accepted = await onSend?.(value, { file: selectedFile });
      if (accepted !== false) {
        setText('');
        clearSelectedFile();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const selectFile = (file) => {
    setFileError('');
    if (!file) return;
    if (file.size < 1) {
      revokeSelectedFilePreview();
      setSelectedFile(null);
      setFileError('Нельзя отправить пустой файл');
      return;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      revokeSelectedFilePreview();
      setSelectedFile(null);
      setFileError('Максимальный размер файла — 5 МБ');
      return;
    }
    revokeSelectedFilePreview();
    setSelectedFile(file);
    if (isPreviewableImage(file)) {
      const objectUrl = URL.createObjectURL(file);
      selectedFilePreviewUrlRef.current = objectUrl;
      setSelectedFilePreviewUrl(objectUrl);
    }
  };

  return (
    <form
      className="composer"
      onSubmit={handleSubmit}
    >
      {context && (
        <div className="composer__context">
          <div>
            <strong>
              {context.mode === 'edit'
                ? 'Редактирование сообщения'
                : 'Ответ на сообщение'}
            </strong>
            <span>
              {context.message.deleted
                ? 'Сообщение удалено'
                : context.message.text}
            </span>
          </div>
          <button
            type="button"
            aria-label="Отменить действие"
            title="Отменить"
            onClick={() => {
              if (context.mode === 'edit') setText('');
              onCancelContext?.();
            }}
          >
            <X size={17} />
          </button>
        </div>
      )}

      {(selectedFile || fileError) && (
        <div className={`composer__attachment ${fileError ? 'has-error' : ''}`}>
          {selectedFilePreviewUrl && (
            <img
              className="composer__attachment-preview"
              src={selectedFilePreviewUrl}
              alt="Предпросмотр выбранного изображения"
            />
          )}
          <div>
            <strong>{fileError || selectedFile.name}</strong>
            {selectedFile && (
              <span>{formatAttachmentSize(selectedFile.size)}</span>
            )}
          </div>
          <button
            type="button"
            aria-label="Убрать вложение"
            onClick={clearSelectedFile}
          >
            <X size={17} />
          </button>
        </div>
      )}

      <input
        ref={fileInputRef}
        className="composer__file-input"
        type="file"
        tabIndex={-1}
        onChange={(event) => selectFile(event.target.files?.[0])}
      />

      <button 
        type="button" 
        aria-label="Добавить файл" 
        title="Добавить файл"
        disabled={busy || context?.mode === 'edit'}
        onClick={() => fileInputRef.current?.click()}
      >
        <Paperclip size={19} strokeWidth={1.8} />
      </button>

      <label className="composer__field">
        <Smile size={18} strokeWidth={1.8} />

        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={busy
            ? disabled
              ? 'Сверьте новый ключ контакта, чтобы продолжить'
              : 'Шифруем и отправляем…'
            : context?.mode === 'edit'
              ? 'Новый текст...'
              : 'Сообщение...'}
          aria-label="Сообщение"
          autoFocus={Boolean(context)}
          disabled={busy}
        />
      </label>

      <button
        className="composer__send"
        type="submit"
        aria-label="Отправить"
        title="Отправить"
        disabled={busy || (!text.trim() && !selectedFile) || Boolean(fileError)}
      >
        <Send size={18} strokeWidth={1.9} />
      </button>
    </form>
  );
}
