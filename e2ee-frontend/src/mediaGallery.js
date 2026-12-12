import {
  isPlayableVoiceMessage,
  isPreviewableImage,
  isPreviewableVideo,
} from './attachmentPresentation.js';

export function getAttachmentCategory(attachment) {
  if (isPreviewableImage(attachment)) return 'photos';
  if (isPreviewableVideo(attachment)) return 'videos';
  if (isPlayableVoiceMessage(attachment)) return 'voice';
  return 'files';
}

export function getConversationAttachments(messages = [], category = 'all') {
  return messages
    .filter((message) => message?.attachment)
    .filter((message) => (
      category === 'all' || getAttachmentCategory(message.attachment) === category
    ))
    .map((message) => ({ message, attachment: message.attachment }));
}
