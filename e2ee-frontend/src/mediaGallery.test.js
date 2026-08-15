import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getAttachmentCategory,
  getConversationAttachments,
} from './mediaGallery.js';

const photo = { name: 'photo.png', type: 'image/png' };
const video = { name: 'clip.mp4', type: 'video/mp4' };
const voice = { name: 'voice-safe-id.webm', type: 'audio/webm' };
const file = { name: 'report.pdf', type: 'application/pdf' };

test('attachments are grouped for the current conversation media gallery', () => {
  const messages = [
    { id: 'photo', attachment: photo },
    { id: 'video', attachment: video },
    { id: 'voice', attachment: voice },
    { id: 'file', attachment: file },
    { id: 'text' },
  ];

  assert.equal(getAttachmentCategory(photo), 'photos');
  assert.equal(getAttachmentCategory(video), 'videos');
  assert.equal(getAttachmentCategory(voice), 'voice');
  assert.equal(getAttachmentCategory(file), 'files');
  assert.deepEqual(
    getConversationAttachments(messages, 'videos').map(({ message }) => message.id),
    ['video'],
  );
  assert.deepEqual(
    getConversationAttachments(messages, 'voice').map(({ message }) => message.id),
    ['voice'],
  );
  assert.equal(getConversationAttachments(messages).length, 4);
});
