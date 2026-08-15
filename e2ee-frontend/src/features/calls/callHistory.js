function getTimestamp(value) {
  const timestamp = new Date(value || '').getTime();
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

export function buildCallHistory(messages = [], currentUsername = '') {
  const username = String(currentUsername).trim().toLowerCase();

  return messages
    .filter((message) => (
      message?.type === 'call' &&
      message.call?.phase === 'ended' &&
      message.from &&
      message.to
    ))
    .map((message) => {
      const isOutgoing = message.from === username;
      const peer = isOutgoing ? message.to : message.from;
      return {
        id: message.call.callId || message.id,
        callId: message.call.callId || null,
        peer,
        direction: isOutgoing ? 'outgoing' : 'incoming',
        mediaType: message.call.mediaType,
        durationSeconds: message.call.durationSeconds,
        durationLabel: message.call.durationLabel || '',
        endedAt: message.createdAt || null,
        time: message.time || '',
      };
    })
    .sort((first, second) => getTimestamp(second.endedAt) - getTimestamp(first.endedAt));
}

export function formatCallHistoryDate(value, fallback = '') {
  const date = new Date(value || '');
  if (Number.isNaN(date.getTime())) return fallback || 'Без даты';

  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
