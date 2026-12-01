import { describe, it, expect } from '@jest/globals';
import { copiedAttachmentFields } from '../copiedAttachmentFields';

const voicemail = {
  id: 'a1', fileName: 'v.m4a', originalName: 'v.m4a', mimeType: 'audio/mp4', fileSize: 10, filePath: 'x/v.m4a', fileUrl: '/f/v.m4a',
  audioKind: 'voicemail', voicemailCallId: '65a1b2c3d4e5f60718293a4b',
};

describe('une messagerie copiée ne suit plus aucun appel (#21180)', () => {
  it.each(['forward', 'broadcast'] as const)('devient un vocal ordinaire, sans rattachement, en %s', (mode) => {
    const copy = copiedAttachmentFields(voicemail, mode);
    expect(copy.audioKind).toBe('voice');
    expect(copy).not.toHaveProperty('voicemailCallId');
  });

  it('laisse les autres natures voyager telles quelles', () => {
    expect(copiedAttachmentFields({ ...voicemail, audioKind: 'talkie' }, 'forward').audioKind).toBe('talkie');
  });
});
