import { useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { formatVoicePlaybackTime } from '../../../../voicePlayer';

import './VoicePlayer.css';

export default function VoicePlayer({ src }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progress = safeDuration
    ? Math.min(100, (currentTime / safeDuration) * 100)
    : 0;

  const togglePlayback = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    try {
      audio.muted = false;
      audio.volume = 1;
      setPlaybackError(false);
      await audio.play();
    } catch {
      setPlaying(false);
      setPlaybackError(true);
    }
  };

  const seek = (event) => {
    const nextTime = Number(event.target.value);
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(nextTime)) return;
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  return (
    <div className="voice-player">
      <audio
        ref={audioRef}
        preload="metadata"
        playsInline
        src={src}
        onLoadedMetadata={(event) => {
          setDuration(event.currentTarget.duration);
          setPlaybackError(false);
        }}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => {
          setPlaying(false);
          setPlaybackError(true);
        }}
        onEnded={(event) => {
          event.currentTarget.currentTime = 0;
          setCurrentTime(0);
          setPlaying(false);
        }}
      >
        Ваш браузер не поддерживает воспроизведение аудио.
      </audio>
      <button
        className="voice-player__trigger"
        type="button"
        aria-label={playing ? 'Поставить голосовое на паузу' : 'Воспроизвести голосовое'}
        title={playing ? 'Пауза' : 'Воспроизвести'}
        onClick={() => void togglePlayback()}
      >
        {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
      </button>
      <div className="voice-player__timeline">
        <input
          aria-label="Перемотать голосовое сообщение"
          type="range"
          min="0"
          max={safeDuration || 1}
          step="0.1"
          value={Math.min(currentTime, safeDuration || 1)}
          disabled={!safeDuration}
          onChange={seek}
          style={{ '--voice-progress': `${progress}%` }}
        />
        <span>
          {playbackError
            ? 'Не удалось воспроизвести аудио'
            : `${formatVoicePlaybackTime(currentTime)} / ${formatVoicePlaybackTime(safeDuration)}`}
        </span>
      </div>
    </div>
  );
}
