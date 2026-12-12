import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { formatVoicePlaybackTime, inspectVoice } from '../../../../voicePlayer';

import './VoicePlayer.css';

const EMPTY_WAVE = Array(40).fill(0.16);

export default function VoicePlayer({ src }) {
  const audioRef = useRef(null);
  const alternate = useRef(null);
  const [alternateLoading, setAlternateLoading] = useState(false);
  const supportsAlternate = Boolean(globalThis.AudioContext || globalThis.webkitAudioContext);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [wave, setWave] = useState(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackError, setPlaybackError] = useState(false);
  const audioDuration = duration || wave?.duration || 0;
  const progress = audioDuration ? Math.min(100, 100 * currentTime / audioDuration) : 0;

  useEffect(() => {
    if (!src) return undefined;
    const controller = new AbortController();
    inspectVoice(src, controller.signal).then(result => {
      if (!controller.signal.aborted && result) setWave(result);
    }).catch(() => {
      // The audio element can still play codecs the waveform decoder cannot read.
    });
    return () => controller.abort();
  }, [src]);

  useEffect(() => () => {
    const player = alternate.current;
    alternate.current = null;
    if (player) void player.context.close().catch(() => {});
  }, [src]);

  useEffect(() => {
    if (!playing) return undefined;
    let frame;
    function tick() {
      const audio = audioRef.current;
      const player = alternate.current;
      if (player?.source) {
        setCurrentTime(Math.min(player.buffer.duration, player.context.currentTime - player.started));
      } else {
        if (!audio || audio.paused) return;
        setCurrentTime(audio.currentTime);
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const syncDuration = ({ currentTarget: audio }) => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
  };

  const stopAlternate = (player) => {
    if (!player?.source) return;
    player.source.onended = null;
    player.source.stop();
    player.source.disconnect();
    player.source = null;
  };

  const startAlternate = (player, offset) => {
    stopAlternate(player);
    const source = player.context.createBufferSource();
    source.buffer = player.buffer;
    source.connect(player.context.destination);
    const start = offset >= player.buffer.duration ? 0 : offset;
    player.source = source;
    player.started = player.context.currentTime - start;
    source.onended = () => {
      source.disconnect();
      if (alternate.current !== player || player.source !== source) return;
      player.source = null;
      alternate.current = null;
      void player.context.close().catch(() => {});
      setCurrentTime(0);
      setPlaying(false);
    };
    source.start(0, start);
    setDuration(player.buffer.duration);
    setCurrentTime(start);
    setPlaying(true);
  };

  const configurePlayback = () => {
    try {
      const session = navigator.audioSession;
      if (!session || session.type === 'play-and-record') return;
      session.type = 'auto';
      session.type = 'playback';
    } catch {
      // AudioSession is optional; the regular player stays available.
    }
  };

  const playNative = async (audio) => {
    try {
      audio.muted = false;
      if (audio.volume === 0) audio.volume = 1;
      setPlaybackError(false);
      await audio.play();
    } catch {
      setPlaying(false);
      setPlaybackError(true);
    }
  };

  const playThroughWebAudio = async (audio) => {
    audio.pause();
    configurePlayback();
    setAlternateLoading(true);
    setPlaybackError(false);
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    let player;
    try {
      const context = new Context();
      player = { context, source: null };
      alternate.current = player;
      await context.resume();
      const response = await fetch(src);
      if (!response.ok) throw new Error('Voice file unavailable');
      player.buffer = await context.decodeAudioData(await response.arrayBuffer());
      if (alternate.current !== player) return;
      startAlternate(player, currentTime);
    } catch {
      if (!player || alternate.current === player) {
        alternate.current = null;
        if (player) void player.context.close().catch(() => {});
        await playNative(audio);
      }
    } finally {
      setAlternateLoading(false);
    }
  };

  const togglePlayback = async () => {
    const audio = audioRef.current;
    if (!audio || alternateLoading) return;
    const player = alternate.current;
    if (player?.buffer) {
      if (player.source) {
        setCurrentTime(player.context.currentTime - player.started);
        stopAlternate(player);
        setPlaying(false);
      } else {
        try {
          await player.context.resume();
          if (alternate.current === player) startAlternate(player, currentTime);
        } catch {
          setPlaybackError(true);
        }
      }
      return;
    }
    if (!audio.paused) {
      audio.pause();
      return;
    }
    if (supportsAlternate) await playThroughWebAudio(audio);
    else await playNative(audio);
  };

  const seek = (event) => {
    const audio = audioRef.current;
    if (!audio || !audioDuration) return;
    const offset = Number(event.target.value);
    if (alternate.current?.buffer) {
      if (alternate.current.source) startAlternate(alternate.current, offset);
      else setCurrentTime(offset);
      return;
    }
    audio.currentTime = offset;
    setCurrentTime(audio.currentTime);
  };

  return (
    <div className="voice-player">
      <audio
        ref={audioRef}
        preload="metadata"
        playsInline
        src={src}
        onLoadedMetadata={syncDuration}
        onDurationChange={syncDuration}
        onTimeUpdate={({ currentTarget }) => {
          if (!alternate.current) setCurrentTime(currentTarget.currentTime);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => { if (!alternate.current) setPlaying(false); }}
        onError={() => { setPlaying(false); setPlaybackError(true); }}
        onEnded={({ currentTarget }) => {
          currentTarget.currentTime = 0;
          setCurrentTime(0);
          setPlaying(false);
        }}
      />
      <button
        className="voice-player__trigger"
        type="button"
        aria-label={playing ? 'Поставить голосовое на паузу' : 'Воспроизвести голосовое'}
        disabled={alternateLoading}
        onClick={() => void togglePlayback()}
      >
        {playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
      </button>
      <div className="voice-player__timeline">
        <div className="voice-player__track">
          <div className="voice-player__wave" aria-hidden="true">
            {(wave?.peaks || EMPTY_WAVE).map((peak, i) => (
              <i key={i} className={progress >= (i + 1) * 2.5 ? 'is-played' : undefined} style={{ '--peak': `${peak * 100}%` }} />
            ))}
          </div>
          <input
            aria-label="Перемотать голосовое сообщение"
            aria-valuetext={formatVoicePlaybackTime(currentTime)}
            type="range"
            min="0"
            max={audioDuration || 1}
            step="any"
            value={Math.min(currentTime, audioDuration)}
            disabled={!audioDuration}
            onChange={seek}
          />
        </div>
        <span>
          {playbackError
            ? 'Не удалось воспроизвести аудио'
            : `${formatVoicePlaybackTime(currentTime)} / ${audioDuration ? formatVoicePlaybackTime(Math.ceil(audioDuration)) : '—'}`}
        </span>
        {wave?.hasSignal === false && !playbackError && (
          <span className="voice-player__notice">В записи нет слышимого звука</span>
        )}
      </div>
    </div>
  );
}
