export function formatVoicePlaybackTime(value) {
  const secondsValue = Number(value);
  const totalSeconds = Number.isFinite(secondsValue) ? Math.max(0, Math.floor(secondsValue)) : 0;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

export function analyzeVoiceSignal(buffer, count = 40) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i),
  );
  const peaks = Array.from({ length: count }, (_, bar) => {
    const start = Math.floor(bar * buffer.length / count);
    const end = Math.floor((bar + 1) * buffer.length / count);
    let peak = 0;
    for (const channel of channels) {
      for (let i = start; i < end; i += 1) peak = Math.max(peak, Math.abs(channel[i]));
    }
    return peak;
  });
  const max = Math.max(0, ...peaks);
  const scale = Math.max(0.01, max);
  return {
    hasSignal: max >= 0.0001,
    peaks: peaks.map((peak) => Math.max(0.14, Math.sqrt(peak / scale))),
  };
}

export async function inspectVoice(src, signal) {
  const Context = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  if (!Context) return null;
  const response = await fetch(src, { signal });
  if (!response.ok) return null;
  const buffer = await new Context(1, 1, 8_000).decodeAudioData(await response.arrayBuffer());
  return { duration: buffer.duration, ...analyzeVoiceSignal(buffer) };
}
