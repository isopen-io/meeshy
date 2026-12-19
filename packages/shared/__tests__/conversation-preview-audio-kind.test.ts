import { describe, expect, it } from 'vitest';
import {
  composeConversationPreview,
  renderConversationPreviewText,
  type ConversationPreviewInput,
} from '../utils/conversation-preview';
import { CONVERSATION_PREVIEW_LANGUAGES, conversationPreviewString } from '../utils/conversation-preview-strings';

/**
 * La NATURE déclarée d'un audio (#21184) décide de son aperçu ; absente, la
 * devinette par le nom de fichier d'aujourd'hui reste intacte. Ces cas vivent
 * hors du fichier de cas commun, que l'iOS relit sans connaître encore
 * `audioKind`.
 */
const inputWith = (attachment: Record<string, unknown>, content = '', language = 'fr'): ConversationPreviewInput => ({
  viewerId: 'u-me',
  language,
  preferredLanguages: [language],
  now: '2026-11-30T10:00:00.000Z',
  lastMessage: {
    id: 'm-1', senderId: 'u-alice', senderName: 'Alice', createdAt: '2026-11-30T09:59:00.000Z',
    messageType: 'audio', originalLanguage: language, content, attachment,
  },
} as unknown as ConversationPreviewInput);

const textOf = (attachment: Record<string, unknown>, content = '', language = 'fr') => {
  const input = inputWith(attachment, content, language);
  return renderConversationPreviewText(composeConversationPreview(input), language);
};

describe('aperçu d’un audio selon sa nature (#21184)', () => {
  it('dit « Talkie » et sa durée pour un talkie', () => {
    expect(textOf({ mimeType: 'audio/mp4', originalName: 'talkie_2026-11-30_1012.m4a', audioKind: 'talkie', duration: 9000 }))
      .toBe('Alice : 📻 Talkie · 0:09');
  });

  it('dit la messagerie d’un appel manqué et sa durée', () => {
    expect(textOf({ mimeType: 'audio/mp4', originalName: 'voice.m4a', audioKind: 'voicemail', duration: 31000 }))
      .toBe('Alice : ☎ Message après un appel manqué · 0:31');
  });

  it('montre le nom d’un fichier audio déclaré file, même s’il ressemble à un vocal', () => {
    expect(textOf({ mimeType: 'audio/mp4', originalName: 'Réunion.m4a', audioKind: 'file', duration: 60000 }))
      .toBe('Alice : 🎵 Réunion.m4a · 1:00');
    expect(textOf({ mimeType: 'audio/mp4', originalName: 'voice_note.m4a', audioKind: 'file' }))
      .toBe('Alice : 🎵 voice_note.m4a');
  });

  it('dit « Message vocal » pour un vocal déclaré voice, même nommé', () => {
    expect(textOf({ mimeType: 'audio/mp4', originalName: 'Réunion.m4a', audioKind: 'voice', duration: 12000 }))
      .toBe('Alice : 🎤 Message vocal · 0:12');
  });

  it('garde la devinette par le nom quand la nature est absente ou inconnue', () => {
    expect(textOf({ mimeType: 'audio/mp4', originalName: 'Réunion.m4a', duration: 60000 }))
      .toBe('Alice : 🎵 Réunion.m4a · 1:00');
    expect(textOf({ mimeType: 'audio/mp4', originalName: 'voice_123.m4a', duration: 12000 }))
      .toBe('Alice : 🎤 Message vocal · 0:12');
    expect(textOf({ mimeType: 'audio/mp4', originalName: 'Réunion.m4a', audioKind: 'podcast', duration: 60000 }))
      .toBe('Alice : 🎵 Réunion.m4a · 1:00');
    expect(textOf({ mimeType: 'audio/mp4', originalName: 'voice_1.m4a', audioKind: 'constructor', duration: 12000 }))
      .toBe('Alice : 🎤 Message vocal · 0:12');
  });

  it('a ses libellés dans les sept langues, au singulier et au pluriel', () => {
    CONVERSATION_PREVIEW_LANGUAGES.forEach((lang) => {
      ['attachment.talkie', 'attachment.voicemail'].forEach((key) => {
        expect(conversationPreviewString(lang, key as never).trim().length, `${lang}/${key}`).toBeGreaterThan(0);
        expect(conversationPreviewString(lang, `${key}.many` as never, { count: 3 }), `${lang}/${key}.many`).toContain('3');
      });
    });
  });
});
