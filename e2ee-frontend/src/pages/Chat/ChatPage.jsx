
import { useState } from 'react';
import {
  Eye,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Settings,
} from 'lucide-react';
import AccountCenter from '../../features/account/components/AccountCenter/AccountCenter';
import ChatList from '../../features/chat/components/ChatList/ChatList';
import Conversation from '../../features/chat/components/Conversation/Conversation';
import Sidebar from '../../features/chat/components/Sidebar/Sidebar';
import ContactsPanel from '../../features/contacts/components/ContactsPanel/ContactsPanel';
import AudioCallDialog from '../../features/calls/components/AudioCallDialog/AudioCallDialog';
import CallHistoryPanel from '../../features/calls/components/CallHistoryPanel/CallHistoryPanel';
import ChannelsPanel from '../../features/channels/components/ChannelsPanel/ChannelsPanel';
import PartnerProfileDialog from '../../features/profile/components/PartnerProfileDialog/PartnerProfileDialog';
import UserAvatar from '../../ui/UserAvatar/UserAvatar';

import './ChatPage.css';

export default function ChatPage({ messenger }) {
  const [logoutConfirm, setLogoutConfirm] = useState(false);
  const [accountMenu, setAccountMenu] = useState(false);
  const [accountView, setAccountView] = useState(null);
  const [activeSection, setActiveSection] = useState('chats');

  const openAccountCenter = (view) => {
    setAccountMenu(false);
    setAccountView(view);
    if (view === 'sessions') messenger.loadSessions();
  };

  const openChatFromContacts = async (contactUsername) => {
    const started = await messenger.tryStartChat(contactUsername);
    if (started) {
      messenger.setSearchQuery('');
      setActiveSection('chats');
    }
    return started;
  };
  const activeChatProfile = messenger.userProfiles[messenger.activeChatUser] ||
    messenger.contacts.find(
      (contact) => contact.username === messenger.activeChatUser,
    ) ||
    null;
  const callPeerProfile = messenger.userProfiles[messenger.audioCall.peer] ||
    messenger.contacts.find(
      (contact) => contact.username === messenger.audioCall.peer,
    ) ||
    null;

  return (
    <main className="chat-page">
      <Sidebar
        activeSection={activeSection}
        onSectionChange={(section) => {
          if (section === 'chats') {
            setActiveSection('chats');
            return;
          }
          if (section === 'contacts') {
            setActiveSection('contacts');
            messenger.setSearchQuery('');
            messenger.loadContacts();
            return;
          }
          if (section === 'calls') {
            setActiveSection('calls');
            return;
          }
          if (section === 'channels') {
            setActiveSection('channels');
            void messenger.loadPublicChannels('');
            void messenger.loadMyChannels();
            return;
          }
          const sectionNames = {
            files: 'Файлы',
          };
          messenger.showNotification(
            `${sectionNames[section]} будут реализованы отдельным этапом.`,
            'info',
          );
        }}
        onOpenSettings={() => openAccountCenter('settings')}
        onOpenAccount={() => setAccountMenu((current) => !current)}
        avatarUrl={messenger.avatarUrl}
        displayName={messenger.displayName}
        username={messenger.username}
      />

      {accountMenu && (
        <>
          <button
            className="account-menu__backdrop"
            type="button"
            aria-label="Закрыть меню аккаунта"
            onClick={() => setAccountMenu(false)}
          />
          <div className="account-menu">
            <div className="account-header">
              <UserAvatar
                avatarUrl={messenger.avatarUrl}
                displayName={messenger.displayName}
                username={messenger.username}
                online
              />

              <div>
                <div className="account-name">
                  {messenger.displayName || messenger.username}
                </div>
                <div className="account-login">@{messenger.username}</div>
                <div className="account-status">● В сети</div>
              </div>
            </div>

            <div className="account-divider" />

            <button
              className="account-action"
              type="button"
              onClick={() => openAccountCenter('profile')}
            >
              <Eye size={17} />
              Посмотреть профиль
            </button>
            <button
              className="account-action"
              type="button"
              onClick={() => openAccountCenter('settings')}
            >
              <Settings size={17} />
              Настройки
            </button>
            <button
              className="account-action"
              type="button"
              onClick={() => openAccountCenter('sessions')}
            >
              <MonitorSmartphone size={17} />
              Устройства и сессии
            </button>

            <div className="account-divider" />

            <button
              className="account-action"
              type="button"
              onClick={() => {
                setAccountMenu(false);
                messenger.switchAccount();
              }}
            >
              <RefreshCw size={17} />
              Сменить аккаунт
            </button>
            <button
              className="account-action account-action--danger"
              type="button"
              onClick={() => {
                setAccountMenu(false);
                setLogoutConfirm(true);
              }}
            >
              <LogOut size={17} />
              Выйти
            </button>
          </div>
        </>
      )}

      {accountView && (
        <AccountCenter
          key={accountView}
          initialView={accountView}
          profile={{
            username: messenger.username,
            displayName: messenger.displayName,
            email: messenger.email,
            bio: messenger.bio,
            avatarUrl: messenger.avatarUrl,
          }}
          sessions={messenger.sessions}
          sessionsLoading={messenger.sessionsLoading}
          onClose={() => setAccountView(null)}
          onLoadSessions={messenger.loadSessions}
          onRevokeSession={messenger.revokeDeviceSession}
          onRevokeOtherSessions={messenger.revokeOtherDeviceSessions}
          onSaveProfile={messenger.changeProfileData}
          onChangeAvatar={messenger.changeAvatar}
          e2eeKey={messenger.e2eeKey}
          onRotateE2EEKey={messenger.rotateE2EEKey}
        />
      )}

      {messenger.viewingPartnerProfile && (
        <PartnerProfileDialog
          profile={messenger.viewingPartnerProfile}
          isContact={
            messenger.viewingPartnerProfile.isContact ||
            messenger.contacts.some(
              (contact) => (
                contact.username === messenger.viewingPartnerProfile.username
              ),
            )
          }
          contactAction={
            messenger.contactActions[
              messenger.viewingPartnerProfile.username
            ] || ''
          }
          onClose={() => messenger.setViewingPartnerProfile(null)}
          onVerifyKey={messenger.verifyPartnerKey}
          onStartChat={openChatFromContacts}
          onStartAudioCall={messenger.startAudioCall}
          onStartVideoCall={messenger.startVideoCall}
          onAddContact={async () => {
            const added = await messenger.addContact(
              messenger.viewingPartnerProfile.username,
            );
            if (added) {
              messenger.setViewingPartnerProfile((current) => (
                current ? { ...current, isContact: true } : current
              ));
            }
          }}
          onRemoveContact={async () => {
            const removed = await messenger.removeContact(
              messenger.viewingPartnerProfile.username,
            );
            if (removed) {
              messenger.setViewingPartnerProfile((current) => (
                current ? { ...current, isContact: false } : current
              ));
            }
            return removed;
          }}
        />
      )}

      {logoutConfirm && (
        <div className="logout-overlay">
          <div className="logout-dialog">
            <h3>Выйти из аккаунта?</h3>
            <p>Вы сможете войти снова в любое время</p>
            <button
              type="button"
              onClick={() => {
                setLogoutConfirm(false);
                setAccountMenu(false);
                messenger.logout();
              }}
            >
              Выйти
            </button>
            <button
              type="button"
              onClick={() => setLogoutConfirm(false)}
            >
              Отмена
            </button>
          </div>
        </div>
      )}

      {activeSection === 'contacts' ? (
        <ContactsPanel
          contacts={messenger.contacts}
          contactsLoading={messenger.contactsLoading}
          contactActions={messenger.contactActions}
          searchQuery={messenger.searchQuery}
          searchResults={messenger.searchResults}
          setSearchQuery={messenger.setSearchQuery}
          onAddContact={messenger.addContact}
          onRemoveContact={messenger.removeContact}
          onStartChat={openChatFromContacts}
          onOpenProfile={messenger.inspectPartnerProfile}
        />
      ) : activeSection === 'channels' ? (
        <ChannelsPanel
          publicChannels={messenger.publicChannels}
          myChannels={messenger.myChannels}
          loading={messenger.channelsLoading}
          actions={messenger.channelActions}
          onLoadPublicChannels={messenger.loadPublicChannels}
          onLoadMyChannels={messenger.loadMyChannels}
          onCreateChannel={messenger.createChannel}
          onSubscribe={messenger.subscribeToChannel}
          onUnsubscribe={messenger.unsubscribeFromChannel}
          onLoadPosts={messenger.loadChannelPosts}
          onPublishPost={messenger.publishChannelPost}
          onTogglePostReaction={messenger.toggleChannelPostReaction}
        />
      ) : activeSection === 'calls' ? (
        <CallHistoryPanel
          messages={messenger.allMessages}
          username={messenger.username}
          contacts={messenger.contacts}
          userProfiles={messenger.userProfiles}
          callInProgress={messenger.audioCall.status !== 'idle'}
          onOpenProfile={messenger.inspectPartnerProfile}
          onStartChat={openChatFromContacts}
          onStartAudioCall={messenger.startAudioCall}
          onStartVideoCall={messenger.startVideoCall}
        />
      ) : (
        <>
          <ChatList
            chatPartners={messenger.chatPartners}
            userCache={messenger.userCache}
            activeChatUser={messenger.activeChatUser}
            setActiveChatUser={messenger.setActiveChatUser}
            messages={messenger.allMessages}
            username={messenger.username}
            unreadCounts={messenger.unreadCounts}
            historyPartners={messenger.historyPartners}
            chatPreferences={messenger.chatPreferences}
            contacts={messenger.contacts}
            userProfiles={messenger.userProfiles}
            onOpenContacts={() => {
              messenger.setSearchQuery('');
              messenger.loadContacts();
              setActiveSection('contacts');
            }}
            onOpenProfile={messenger.inspectPartnerProfile}
          />

          {messenger.activeChatUser ? (
            <Conversation
              key={messenger.activeChatUser}
              messages={messenger.allMessages || []}
              activeChatUser={messenger.activeChatUser}
              activeChatDisplayName={
                messenger.userCache[messenger.activeChatUser] ||
                messenger.activeChatUser
              }
              activeChatProfile={activeChatProfile}
              username={messenger.username}
              onOpenProfile={() =>
                messenger.inspectPartnerProfile(messenger.activeChatUser)
              }
              onStartAudioCall={() => {
                void messenger.startAudioCall(messenger.activeChatUser);
              }}
              onStartVideoCall={() => {
                void messenger.startVideoCall(messenger.activeChatUser);
              }}
              sendMessage={(text, options) => (
                messenger.sendMessage(
                  messenger.activeChatUser,
                  text,
                  options,
                )
              )}
              sendAttachment={(file, caption, options) => (
                messenger.sendAttachment(
                  messenger.activeChatUser,
                  file,
                  caption,
                  options,
                )
              )}
              attachmentUploading={messenger.attachmentUploading}
              attachmentProcessing={messenger.attachmentProcessing}
              onDownloadAttachment={messenger.downloadAttachment}
              onPreviewAttachment={messenger.previewAttachment}
              onRetryMessage={messenger.retryMessage}
              onEditMessage={(messageId, text) => (
                messenger.editMessage(
                  messenger.activeChatUser,
                  messageId,
                  text,
                )
              )}
              onDeleteMessage={(messageId) => (
                messenger.deleteMessageForEveryone(
                  messenger.activeChatUser,
                  messageId,
                )
              )}
              onDeleteMessageForSelf={(messageId) => (
                messenger.deleteMessageForSelf(
                  messenger.activeChatUser,
                  messageId,
                )
              )}
              onForwardMessage={messenger.forwardMessage}
              onToggleReaction={(messageId, emoji) => (
                messenger.toggleMessageReaction(
                  messenger.activeChatUser,
                  messageId,
                  emoji,
                )
              )}
              hasOlderMessages={messenger.hasOlderMessages}
              historyLoading={messenger.historyLoading}
              onLoadOlderMessages={messenger.loadOlderMessages}
              chatPreference={
                messenger.chatPreferences[messenger.activeChatUser] || {}
              }
              preferenceSaving={Boolean(
                messenger.chatPreferenceSaving[messenger.activeChatUser]
              )}
              onTogglePin={() => {
                const preference =
                  messenger.chatPreferences[messenger.activeChatUser] || {};
                messenger.saveChatPreference(messenger.activeChatUser, {
                  pinned: !preference.pinned,
                });
              }}
              onToggleMute={() => {
                const preference =
                  messenger.chatPreferences[messenger.activeChatUser] || {};
                messenger.saveChatPreference(messenger.activeChatUser, {
                  muted: !preference.muted,
                });
              }}
              onToggleArchive={() => {
                const preference =
                  messenger.chatPreferences[messenger.activeChatUser] || {};
                messenger.saveChatPreference(messenger.activeChatUser, {
                  archived: !preference.archived,
                });
              }}
              onClearChat={() => messenger.clearChatForSelf(
                messenger.activeChatUser,
              )}
              onDeleteChatForBoth={() => messenger.deleteChatForBoth(
                messenger.activeChatUser,
              )}
              chatDeleting={Boolean(
                messenger.conversationActions[
                  `chat:${messenger.activeChatUser}`
                ],
              )}
              chatPartners={messenger.chatPartners}
              contacts={messenger.contacts}
              userCache={messenger.userCache}
              userProfiles={messenger.userProfiles}
              historyPartners={messenger.historyPartners}
              messageActions={messenger.conversationActions}
              contactKeyWarning={
                messenger.contactKeyWarnings[messenger.activeChatUser] || null
              }
            />
          ) : (
            <div className="empty-chat">
              <h2>Выберите чат</h2>
              <p>Выберите собеседника слева, чтобы начать переписку</p>
            </div>
          )}
        </>
      )}

      <AudioCallDialog
        call={messenger.audioCall}
        remoteStream={messenger.remoteAudioStream}
        localStream={messenger.localCallStream}
        profile={callPeerProfile}
        onAccept={() => {
          void messenger.acceptAudioCall();
        }}
        onDecline={messenger.declineAudioCall}
        onEnd={messenger.endAudioCall}
        onToggleMicrophone={messenger.toggleCallMicrophone}
        onShareScreen={() => {
          void messenger.shareCallScreen();
        }}
        onStopScreenShare={() => {
          void messenger.stopCallScreenShare();
        }}
      />

    </main>
  );
}
