import { useEffect, useRef, useState } from 'react';

import {
  Mic,
  Paperclip,
  Square,
  Smile,
  Send,
  X,
} from 'lucide-react';
import {
  formatAttachmentSize,
  MAX_ATTACHMENT_BYTES,
} from '../../../../attachmentCrypto';
import {
  isPlayableVoiceMessage,
  isPreviewableImage,
  isPreviewableVideo,
} from '../../../../attachmentPresentation';
import {
  createVoiceFileName,
  formatRecordingDuration,
  getVoiceSignalLevel,
  hasVoiceSignal,
  MAX_VOICE_RECORDING_MS,
  selectVoiceMimeType,
} from '../../../../voiceRecording';
import { acceptsAttachmentDrop } from '../../../../channelImage';
import VoicePlayer from '../VoicePlayer/VoicePlayer';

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
  const [recording, setRecording] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [microphoneLevel, setMicrophoneLevel] = useState(0);
  const fileInputRef = useRef(null);
  const selectedFilePreviewUrlRef = useRef('');
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const recordingChunksRef = useRef([]);
  const recordingStartedAtRef = useRef(0);
  const recordingTimerRef = useRef(null);
  const microphoneMonitorTimerRef = useRef(null);
  const microphoneAudioContextRef = useRef(null);
  const microphoneSourceRef = useRef(null);
  const microphoneAnalyserRef = useRef(null);
  const microphoneSignalDetectedRef = useRef(false);
  const discardRecordingRef = useRef(false);
  const isMountedRef = useRef(true);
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

  const clearRecordingTimer = () => {
    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  };

  const stopMicrophoneMonitor = () => {
    if (microphoneMonitorTimerRef.current) {
      window.clearInterval(microphoneMonitorTimerRef.current);
      microphoneMonitorTimerRef.current = null;
    }
    microphoneSourceRef.current?.disconnect();
    microphoneAnalyserRef.current?.disconnect();
    microphoneSourceRef.current = null;
    microphoneAnalyserRef.current = null;

    const audioContext = microphoneAudioContextRef.current;
    microphoneAudioContextRef.current = null;
    if (audioContext && audioContext.state !== 'closed') {
      void audioContext.close().catch(() => {});
    }
    if (isMountedRef.current) setMicrophoneLevel(0);
  };

  const startMicrophoneMonitor = (stream) => {
    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextConstructor) return;

    try {
      const audioContext = new AudioContextConstructor();
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.7;
      const samples = new Uint8Array(analyser.fftSize);
      source.connect(analyser);
      microphoneAudioContextRef.current = audioContext;
      microphoneSourceRef.current = source;
      microphoneAnalyserRef.current = analyser;
      void audioContext.resume().catch((error) => {
        console.warn('[Voice] Не удалось запустить индикатор микрофона', error);
      });

      microphoneMonitorTimerRef.current = window.setInterval(() => {
        analyser.getByteTimeDomainData(samples);
        const level = getVoiceSignalLevel(samples);
        if (hasVoiceSignal(level)) microphoneSignalDetectedRef.current = true;
        if (isMountedRef.current) setMicrophoneLevel(level);
      }, 100);
    } catch (error) {
      stopMicrophoneMonitor();
      console.warn('[Voice] Не удалось измерить уровень микрофона', error);
    }
  };

  const stopRecordingStream = () => {
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      discardRecordingRef.current = true;
      clearRecordingTimer();
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.stop();
      }
      mediaRecorderRef.current = null;
      recordingChunksRef.current = [];
      stopRecordingStream();
      stopMicrophoneMonitor();
      if (selectedFilePreviewUrlRef.current) {
        URL.revokeObjectURL(selectedFilePreviewUrlRef.current);
      }
    };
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
    if (
      isPreviewableImage(file) ||
      isPlayableVoiceMessage(file) ||
      isPreviewableVideo(file)
    ) {
      const objectUrl = URL.createObjectURL(file);
      selectedFilePreviewUrlRef.current = objectUrl;
      setSelectedFilePreviewUrl(objectUrl);
    }
  };

  const stopVoiceRecording = ({ discard = false } = {}) => {
    discardRecordingRef.current = discard;
    clearRecordingTimer();
    const recorder = mediaRecorderRef.current;
    if (recorder?.state && recorder.state !== 'inactive') {
      recorder.stop();
      return;
    }
    stopRecordingStream();
    stopMicrophoneMonitor();
    if (isMountedRef.current) {
      setRecording(false);
      setRecordingDuration(0);
    }
  };

  const startVoiceRecording = async () => {
    if (busy || context?.mode === 'edit' || selectedFile || recording) return;
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) {
      setFileError('Запись голоса не поддерживается этим браузером');
      return;
    }

    setFileError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          autoGainControl: true,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      if (!isMountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const microphoneTrack = stream.getAudioTracks()[0];
      if (!microphoneTrack || microphoneTrack.readyState !== 'live') {
        stream.getTracks().forEach((track) => track.stop());
        setFileError('Выбранный микрофон недоступен');
        return;
      }
      microphoneTrack.enabled = true;
      mediaStreamRef.current = stream;
      microphoneSignalDetectedRef.current = false;
      startMicrophoneMonitor(stream);
      const mimeType = selectVoiceMimeType(MediaRecorder.isTypeSupported);
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recordingChunksRef.current = [];
      discardRecordingRef.current = false;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const chunks = recordingChunksRef.current;
        const discarded = discardRecordingRef.current;
        const hadVoiceSignal = microphoneSignalDetectedRef.current;
        const recordedFor = Date.now() - recordingStartedAtRef.current;
        const recordedMimeType = recorder.mimeType || mimeType || 'audio/webm';
        recordingChunksRef.current = [];
        mediaRecorderRef.current = null;
        clearRecordingTimer();
        stopRecordingStream();
        stopMicrophoneMonitor();

        if (!isMountedRef.current) return;
        setRecording(false);
        setRecordingDuration(0);
        if (discarded) return;
        if (recordedFor >= 750 && !hadVoiceSignal) {
          setFileError(
            'Микрофон не передал звук. Проверьте доступ и выбранное устройство.',
          );
          return;
        }

        const blob = new Blob(chunks, { type: recordedMimeType });
        if (blob.size < 1) {
          setFileError('Не удалось записать голосовое сообщение');
          return;
        }
        selectFile(new File(
          [blob],
          createVoiceFileName(recordedMimeType),
          { type: recordedMimeType },
        ));
      };
      recorder.start();
      recordingStartedAtRef.current = Date.now();
      setRecordingDuration(0);
      setRecording(true);
      recordingTimerRef.current = window.setInterval(() => {
        if (!isMountedRef.current) return;
        const elapsed = Date.now() - recordingStartedAtRef.current;
        setRecordingDuration(elapsed);
        if (elapsed >= MAX_VOICE_RECORDING_MS) stopVoiceRecording();
      }, 250);
    } catch (error) {
      stopRecordingStream();
      stopMicrophoneMonitor();
      mediaRecorderRef.current = null;
      console.warn('[Voice] Не удалось получить доступ к микрофону', error);
      setFileError('Не удалось получить доступ к микрофону');
    }
  };

  return (
    <form
      className="composer"
      onSubmit={handleSubmit}
      onDragOver={(event) => {
        if (!acceptsAttachmentDrop(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = busy || recording || context?.mode === 'edit' ? 'none' : 'copy';
      }}
      onDrop={(event) => {
        if (!acceptsAttachmentDrop(event.dataTransfer)) return;
        event.preventDefault();
        if (!busy && !recording && context?.mode !== 'edit') {
          selectFile(event.dataTransfer.files[0]);
        }
      }}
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

      {recording && (
        <div className="composer__voice-recording" role="status">
          <span className="composer__voice-recording-dot" />
          <strong>Запись голосового сообщения</strong>
          <span className="composer__voice-level" aria-hidden="true">
            <span
              style={{
                transform: `scaleX(${Math.max(0.04, microphoneLevel)})`,
              }}
            />
          </span>
          <time>{formatRecordingDuration(recordingDuration)}</time>
          <button
            type="button"
            aria-label="Отменить запись"
            title="Отменить запись"
            onClick={() => stopVoiceRecording({ discard: true })}
          >
            <X size={17} />
          </button>
        </div>
      )}

      {(selectedFile || fileError) && (
        <div
          className={`composer__attachment ${fileError ? 'has-error' : ''} ${
            isPlayableVoiceMessage(selectedFile) ? 'is-voice' : ''
          }`}
        >
          {selectedFilePreviewUrl && isPreviewableImage(selectedFile) && (
            <img
              className="composer__attachment-preview"
              src={selectedFilePreviewUrl}
              alt="Предпросмотр выбранного изображения"
            />
          )}
          {selectedFilePreviewUrl && isPlayableVoiceMessage(selectedFile) && (
            <div className="composer__voice-preview">
              <VoicePlayer key={selectedFilePreviewUrl} src={selectedFilePreviewUrl} />
            </div>
          )}
          {selectedFilePreviewUrl && isPreviewableVideo(selectedFile) && (
            <video
              className="composer__attachment-preview-video"
              controls
              controlsList="nodownload"
              playsInline
              preload="metadata"
              src={selectedFilePreviewUrl}
            >
              Ваш браузер не поддерживает предпросмотр видео.
            </video>
          )}
          <div>
            <strong>
              {fileError || (isPlayableVoiceMessage(selectedFile)
                ? 'Голосовое сообщение'
                : selectedFile.name)}
            </strong>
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
        disabled={busy || recording || context?.mode === 'edit'}
        onClick={() => fileInputRef.current?.click()}
      >
        <Paperclip size={19} strokeWidth={1.8} />
      </button>

      <button
        className={`composer__voice-trigger ${recording ? 'is-recording' : ''}`}
        type="button"
        aria-label={recording ? 'Остановить запись' : 'Записать голосовое сообщение'}
        title={recording ? 'Остановить запись' : 'Записать голосовое сообщение'}
        disabled={busy || Boolean(selectedFile) || context?.mode === 'edit'}
        onClick={() => {
          if (recording) stopVoiceRecording();
          else void startVoiceRecording();
        }}
      >
        {recording ? <Square size={16} fill="currentColor" /> : <Mic size={19} />}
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
          disabled={busy || recording}
        />
      </label>

      <button
        className="composer__send"
        type="submit"
        aria-label="Отправить"
        title="Отправить"
        disabled={busy || recording || (!text.trim() && !selectedFile) || Boolean(fileError)}
      >
        <Send size={18} strokeWidth={1.9} />
      </button>
    </form>
  );
}
