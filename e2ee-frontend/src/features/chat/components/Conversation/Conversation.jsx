import { useMemo, useState } from 'react';
import { AlertTriangle, Search, ShieldCheck, X } from 'lucide-react';
import {
  getConversationMessages,
  searchConversationMessages,
} from '../../conversationMessages';
import Composer from '../Composer/Composer';
import ForwardDialog from '../ForwardDialog/ForwardDialog';
import MediaGallery from '../MediaGallery/MediaGallery';
import MessageList from '../MessageList/MessageList';
import TopBar from '../TopBar/TopBar';

import ConversationDetails from './ConversationDetails';

import './Conversation.css';

export default function Conversation({
  messages = [],
  activeChatUser,
  activeChatDisplayName,
  activeChatProfile = null,
  sendMessage,
  sendAttachment,
  attachmentUploading,
  attachmentProcessing,
  username,
  onOpenProfile,
  onStartAudioCall,
  onStartVideoCall,
  onRetryMessage,
  hasOlderMessages,
  historyLoading,
  onLoadOlderMessages,
  chatPreference,
  preferenceSaving,
  onTogglePin,
  onToggleMute,
  onToggleArchive,
  onClearChat,
  onDeleteChatForBoth,
  chatDeleting,
  onEditMessage,
  onDeleteMessage,
  onDeleteMessageForSelf,
  onForwardMessage,
  onToggleReaction,
  onDownloadAttachment,
  onPreviewAttachment,
  chatPartners,
  contacts,
  userCache,
  userProfiles,
  historyPartners,
  messageActions,
  contactKeyWarning = null,
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [messageSearch, setMessageSearch] = useState('');
  const [composerContext, setComposerContext] = useState(null);
  const [forwardCandidate, setForwardCandidate] = useState(null);
  const [galleryCategory, setGalleryCategory] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [replyFocusId, setReplyFocusId] = useState(null);
  const conversationMessages = useMemo(
    () => getConversationMessages(messages, username, activeChatUser),
    [activeChatUser, messages, username],
  );
  const visibleMessages = useMemo(
    () => searchConversationMessages(conversationMessages, messageSearch),
    [conversationMessages, messageSearch],
  );
  const keyVerificationRequired = Boolean(contactKeyWarning);

  const toggleSearch = () => {
    if (searchOpen) setMessageSearch('');
    setSearchOpen(!searchOpen);
  };

  const submitComposer = async (text, { file } = {}) => {
    if (keyVerificationRequired) return false;
    if (composerContext?.mode === 'edit') {
      const saved = onEditMessage?.(composerContext.message.id, text);
      if (saved !== false) setComposerContext(null);
      return saved;
    }

    const options = {
      replyTo: composerContext?.mode === 'reply'
        ? composerContext.message.id
        : null,
    };
    const sent = file
      ? await sendAttachment(file, text, options)
      : sendMessage(text, options);
    if (sent !== false) setComposerContext(null);
    return sent;
  };

  return (
    <section className="conversation">
      <div className="conversation__header">
        <TopBar
          displayName={activeChatDisplayName}
          username={activeChatUser}
          avatarUrl={activeChatProfile?.avatar_url}
          status={activeChatProfile?.is_online ? 'В сети' : 'Не в сети'}
          online={activeChatProfile?.is_online === true}
          searchOpen={searchOpen}
          onToggleSearch={toggleSearch}
          onAudioCall={onStartAudioCall}
          onVideoCall={onStartVideoCall}
          onOpenProfile={onOpenProfile}
          onOpenMedia={() => setGalleryCategory('all')}
          detailsOpen={detailsOpen}
          onToggleDetails={() => setDetailsOpen(!detailsOpen)}
          chatPreference={chatPreference}
          preferenceSaving={preferenceSaving}
          onTogglePin={onTogglePin}
          onToggleMute={onToggleMute}
          onToggleArchive={onToggleArchive}
          onClearChat={onClearChat}
          onDeleteChatForBoth={onDeleteChatForBoth}
          chatDeleting={chatDeleting}
        />

        {searchOpen && (
          <label className="conversation__search">
            <Search size={17} />
            <input
              type="search"
              placeholder="Поиск в этом диалоге"
              value={messageSearch}
              onChange={(event) => setMessageSearch(event.target.value)}
              autoFocus
            />
            <span>
              {messageSearch.trim()
                ? `${visibleMessages.length} из ${conversationMessages.length}`
                : `${conversationMessages.length} сообщений`}
            </span>
            <button
              type="button"
              aria-label="Закрыть поиск"
              onClick={toggleSearch}
            >
              <X size={17} />
            </button>
          </label>
        )}

        {keyVerificationRequired && (
          <section className="conversation__key-warning" role="alert">
            <AlertTriangle size={19} />
            <div>
              <strong>Ключ контакта изменился</strong>
              <span>
                Входящие сообщения не расшифровываются, а новые сообщения
                приостановлены до сверки нового отпечатка.
              </span>
            </div>
            <button type="button" onClick={onOpenProfile}>
              <ShieldCheck size={16} />
              Сверить ключ
            </button>
          </section>
        )}
      </div>

      <MessageList
        messages={visibleMessages}
        username={username}
        partnerProfile={activeChatProfile}
        partnerName={activeChatDisplayName}
        highlightQuery={messageSearch}
        emptyMessage={
          messageSearch.trim() ? 'Совпадений не найдено' : 'Нет сообщений'
        }
        onRetryMessage={onRetryMessage}
        hasOlderMessages={hasOlderMessages && !messageSearch.trim()}
        historyLoading={historyLoading}
        onLoadOlderMessages={onLoadOlderMessages}
        onReplyMessage={(message) => {
          setComposerContext({ mode: 'reply', message });
        }}
        onEditMessage={(message) => {
          setComposerContext({ mode: 'edit', message });
        }}
        onDeleteMessage={(message) => {
          onDeleteMessage?.(message.id);
          if (composerContext?.message.id === message.id) {
            setComposerContext(null);
          }
        }}
        onDeleteMessageForSelf={(message) => {
          onDeleteMessageForSelf?.(message.id);
          if (composerContext?.message.id === message.id) {
            setComposerContext(null);
          }
        }}
        onForwardMessage={(message) => setForwardCandidate(message)}
        onToggleReaction={(message, emoji) => {
          onToggleReaction?.(message.id, emoji);
        }}
        onDownloadAttachment={onDownloadAttachment}
        onPreviewAttachment={onPreviewAttachment}
        attachmentProcessing={attachmentProcessing}
        messageActions={messageActions}
        interactionDisabled={keyVerificationRequired}
        focusMessageId={replyFocusId}
        onOpenReplyTarget={(replyTo) => {
          setMessageSearch('');
          setReplyFocusId(replyTo.id);
        }}
        onFocusHandled={() => setReplyFocusId(null)}
      />

      <Composer
        key={composerContext
          ? `${composerContext.mode}:${composerContext.message.id}`
          : 'message'}
        onSend={submitComposer}
        context={composerContext}
        onCancelContext={() => setComposerContext(null)}
        uploading={attachmentUploading}
        disabled={keyVerificationRequired}
      />

      {forwardCandidate && (
        <ForwardDialog
          message={forwardCandidate}
          chatPartners={chatPartners}
          contacts={contacts}
          userCache={userCache}
          userProfiles={userProfiles}
          historyPartners={historyPartners}
          currentUsername={username}
          onForward={onForwardMessage}
          onClose={() => setForwardCandidate(null)}
        />
      )}

      {galleryCategory && (
        <MediaGallery
          messages={conversationMessages}
          onPreviewAttachment={onPreviewAttachment}
          onDownloadAttachment={onDownloadAttachment}
          initialCategory={galleryCategory}
          onClose={() => setGalleryCategory(null)}
        />
      )}
      {detailsOpen && (
        <ConversationDetails
          profile={activeChatProfile}
          username={activeChatUser}
          displayName={activeChatDisplayName}
          messages={conversationMessages}
          keyChanged={keyVerificationRequired}
          onClose={() => setDetailsOpen(false)}
          onProfile={onOpenProfile}
          onAudioCall={onStartAudioCall}
          onVideoCall={onStartVideoCall}
          onGallery={setGalleryCategory}
          onPreview={onPreviewAttachment}
        />
      )}
    </section>
  );
}
