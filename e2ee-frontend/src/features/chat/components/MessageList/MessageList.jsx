import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { groupMessagesByDay } from '../../messageDates';
import DaySeparator from '../DaySeparator/DaySeparator';
import MessageCard from '../MessageCard/MessageCard';
import UserAvatar from '../../../../ui/UserAvatar/UserAvatar';

import './MessageList.css';

export default function MessageList({
  messages = [],
  username,
  partnerProfile,
  partnerName,
  highlightQuery = '',
  emptyMessage = 'Нет сообщений',
  onRetryMessage,
  hasOlderMessages = false,
  historyLoading = false,
  onLoadOlderMessages,
  onReplyMessage,
  onEditMessage,
  onDeleteMessage,
  onDeleteMessageForSelf,
  onForwardMessage,
  onToggleReaction,
  onDownloadAttachment,
  onPreviewAttachment,
  attachmentProcessing = {},
  messageActions = {},
  interactionDisabled = false,
  focusMessageId = null,
  onOpenReplyTarget,
  onFocusHandled,
}) {
  const listRef = useRef(null);
  const scrollMetricsRef = useRef(null);
  const messageRefs = useRef(new Map());
  const focusTimerRef = useRef(null);
  const [focusedMessageId, setFocusedMessageId] = useState(null);
  const visibleMessages = useMemo(
    () => messages.filter((message) => !message.deleted),
    [messages],
  );
  const messageGroups = useMemo(
    () => groupMessagesByDay(visibleMessages),
    [visibleMessages],
  );
  const firstMessageId = visibleMessages[0]?.id ?? null;
  const lastMessageId = visibleMessages.at(-1)?.id ?? null;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;

    const previous = scrollMetricsRef.current;
    if (
      previous &&
      previous.firstMessageId !== firstMessageId &&
      previous.lastMessageId === lastMessageId
    ) {
      list.scrollTop += list.scrollHeight - previous.scrollHeight;
    } else if (!previous || previous.lastMessageId !== lastMessageId) {
      list.scrollTop = list.scrollHeight;
    }

    scrollMetricsRef.current = {
      firstMessageId,
      lastMessageId,
      scrollHeight: list.scrollHeight,
    };
  }, [firstMessageId, lastMessageId, visibleMessages]);

  useEffect(() => () => {
    window.clearTimeout(focusTimerRef.current);
  }, []);

  useLayoutEffect(() => {
    if (!focusMessageId) return;

    const target = messageRefs.current.get(focusMessageId);
    if (!target) {
      onFocusHandled?.();
      return;
    }

    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setFocusedMessageId(focusMessageId);
    window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => {
      setFocusedMessageId(null);
    }, 1700);
    onFocusHandled?.();
  }, [focusMessageId, onFocusHandled, visibleMessages]);

  return (
    <div className="message-list" ref={listRef}>
      {hasOlderMessages && (
        <button
          className="message-list__load-older"
          type="button"
          disabled={historyLoading}
          onClick={onLoadOlderMessages}
        >
          {historyLoading ? 'Загружаем…' : 'Загрузить предыдущие сообщения'}
        </button>
      )}

      {visibleMessages.length === 0 ? (
        <div className="message-list__empty">{emptyMessage}</div>
      ) : (
        messageGroups.map((group) => (
          <div className="message-list__day" key={group.key}>
            <DaySeparator label={group.label} />
            {group.messages.map((message, index) => {
              const mine = message.from === username || message.isMine;
              const call = message.type === 'call';
              const showAvatar = !mine && !call && group.messages[index - 1]?.from !== message.from;
              return (
                <div key={message.id} className={`message-row ${mine ? 'is-mine' : ''} ${call ? 'is-call' : ''}`}>
                  {showAvatar && (
                    <UserAvatar
                      className="message-row__avatar"
                      avatarUrl={partnerProfile?.avatar_url}
                      displayName={partnerName}
                      username={message.from}
                      size="sm"
                    />
                  )}
                  <MessageCard
                    ref={(node) => {
                      if (node) messageRefs.current.set(message.id, node);
                      else messageRefs.current.delete(message.id);
                    }}
                    message={message}
                    text={message.text || message.content}
                    time={message.time}
                    isMine={message.from === username || message.isMine}
                    currentUsername={username}
                    status={message.status}
                    edited={message.edited}
                    deleted={message.deleted}
                    replyTo={message.replyTo}
                    reactions={message.reactions}
                    attachment={message.attachment}
                    attachmentProcessing={Boolean(
                      attachmentProcessing[message.attachment?.id]
                    )}
                    highlightQuery={highlightQuery}
                    onRetry={() => onRetryMessage?.(message.id)}
                    onReply={onReplyMessage}
                    onOpenReplyTarget={onOpenReplyTarget}
                    onEdit={onEditMessage}
                    onDelete={onDeleteMessage}
                    onDeleteForSelf={onDeleteMessageForSelf}
                    onForward={onForwardMessage}
                    onToggleReaction={onToggleReaction}
                    onDownloadAttachment={onDownloadAttachment}
                    onPreviewAttachment={onPreviewAttachment}
                    messageDeleting={Boolean(messageActions[`message:${message.id}`])}
                    interactionDisabled={interactionDisabled}
                    focused={focusedMessageId === message.id}
                  />
                </div>
              );
            })}
          </div>
        ))
      )}
    </div>
  );
}
