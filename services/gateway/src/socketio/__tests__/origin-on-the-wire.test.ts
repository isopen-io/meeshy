/**
 * L'ORIGINE VOYAGE SUR LE FIL (#21177, #21184).
 *
 * `message:new` porte l'origine du texte — aucune clé quand elle est inconnue,
 * pour qu'un message ancien garde une charge identique à celle d'hier — et
 * chaque pièce socket son origine et sa nature d'audio, `null` quand inconnues
 * (comme `lensSlug` : la garde d'inventaire veut toute clé du select servie).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { buildMessageNewPayload } from '../messageNewPayload';
import { serializeAttachmentForSocket } from '../serializeAttachmentForSocket';
import { attachmentSocketSelect } from '../../services/attachments/attachmentIncludes';
import { makeContractMessage } from './helpers/message-new-parity-fixtures';

const payloadOf = (overrides: Record<string, unknown>) =>
  buildMessageNewPayload(makeContractMessage(overrides), { conversationId: 'conv-1', translations: [], attachments: [] });

const piece = (overrides: Record<string, unknown>) =>
  serializeAttachmentForSocket({
    id: 'att-1', messageId: 'msg-1', mimeType: 'audio/mp4', fileSize: 1, fileUrl: 'u.m4a',
    transcription: null, translations: null, createdAt: new Date('2026-11-30T10:00:00Z'), ...overrides,
  }) as unknown as Record<string, unknown>;

describe('message:new — origine du texte', () => {
  it('sert l’origine retenue', () => {
    expect(payloadOf({ origin: 'pasted' }).origin).toBe('pasted');
  });

  it('ne pose aucune clé pour une origine inconnue', () => {
    expect('origin' in payloadOf({ origin: null })).toBe(false);
    expect(JSON.stringify(payloadOf({ origin: null }))).not.toContain('"origin"');
  });
});

describe('pièce socket — origine et nature', () => {
  it('sert origine, nature et capturedInApp', () => {
    const served = piece({ origin: 'captured', audioKind: 'voice', capturedInApp: true });
    expect(served.origin).toBe('captured');
    expect(served.audioKind).toBe('voice');
    expect(served.capturedInApp).toBe(true);
  });

  it('sert null quand elles sont inconnues', () => {
    const served = piece({ origin: null, audioKind: null, capturedInApp: true });
    expect(served.origin).toBeNull();
    expect(served.audioKind).toBeNull();
    expect(served.capturedInApp).toBe(true);
  });

  it('les charge dans le select du canal socket', () => {
    expect(attachmentSocketSelect).toMatchObject({ origin: true, audioKind: true });
  });
});
