import { describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import { clearPrintOf } from '@/lib/clear-print';
import { createEndToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';

import { endToEndRegimeOf, sealForgedPlaintext } from './end-to-end-sealed';

/**
 * #24341 — LES RÉACTIONS ET L'ÉPINGLE QU'UNE PAGE SERVIE PRÊTE À UNE LIGNE
 * CHIFFRÉE DE BOUT EN BOUT NE SE MONTRENT PAS. Jumelle d'Android
 * (`ServedSignalAdmission.firstServed`) : le serveur ne sait rien des gestes
 * d'une telle ligne, donc ce qu'il en dit ne vient d'aucun membre.
 */
const ID = 'c-e2ee';
const ACTIVATED = Date.parse('2026-10-20T10:00:00.000Z');
const PINNED_AT = new Date('2026-12-18T10:00:00.000Z');
const GESTURES = { reactionSummary: { '👍': 2 }, reactionCount: 2, currentUserReactions: ['👍'], pinnedAt: PINNED_AT, pinnedBy: 'u-bruno' };

const message = (extra: Readonly<Record<string, unknown>>): Message =>
  ({
    id: 'm-1',
    conversationId: ID,
    senderId: 'p-bruno',
    content: 'bonjour',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEncrypted: false,
    translations: [],
    createdAt: new Date('2026-10-21T10:00:00.000Z'),
    ...extra,
  }) as unknown as Message;

const ledger = () => createEndToEndRegimeLedger({ storage: null }).getState();
const sealedRegime = () => endToEndRegimeOf({ conversationId: ID, servedMode: 'e2ee', servedSince: new Date(ACTIVATED) }, ledger());
const clearRegime = () => endToEndRegimeOf({ conversationId: ID, servedMode: null, servedSince: null }, ledger());

const gesturesOf = (shown: Message | undefined) => {
  const row = (shown ?? {}) as unknown as Readonly<Record<string, unknown>>;
  return [row.reactionSummary, row.reactionCount, row.currentUserReactions, row.pinnedAt, row.pinnedBy];
};
const NONE = [undefined, 0, undefined, undefined, undefined];

describe('les gestes servis en clair sur une ligne scellée', () => {
  test('un message e2ee se montre sans réactions ni épingle servies', () => {
    const [shown] = sealForgedPlaintext([message({ isEncrypted: true, encryptionMode: 'e2ee', content: '[Encrypted]', ...GESTURES })], sealedRegime());
    expect(gesturesOf(shown)).toEqual(NONE);
    expect(shown).toMatchObject({ id: 'm-1', isEncrypted: true, encryptionMode: 'e2ee' });
  });

  test('un clair forgé après l’activation non plus', () => {
    const [shown] = sealForgedPlaintext([message(GESTURES)], sealedRegime());
    expect(gesturesOf(shown)).toEqual(NONE);
  });

  test('un clair d’avant l’activation, reconnu par son empreinte, garde son texte et perd les gestes servis', () => {
    const before = message({ createdAt: new Date('2026-10-19T10:00:00.000Z') });
    const regime = { ...sealedRegime(), clearKnown: new Set([clearPrintOf(before)!]) };
    const [shown] = sealForgedPlaintext([{ ...before, ...GESTURES } as unknown as Message], regime);
    expect(shown?.content).toBe('bonjour');
    expect(gesturesOf(shown)).toEqual(NONE);
  });

  test('un avis système d’une conversation chiffrée ne porte pas de geste servi', () => {
    const [shown] = sealForgedPlaintext([message({ messageType: 'system', messageSource: 'system', ...GESTURES })], sealedRegime());
    expect(shown?.content).toBe('bonjour');
    expect(gesturesOf(shown)).toEqual(NONE);
  });

  test('une ligne scellée se montre sans gestes servis même si la conversation ne se sait pas chiffrée', () => {
    const sealedWithoutMode = message({ isEncrypted: true, content: '[Encrypted]', ...GESTURES });
    const literalUnderServer = message({ id: 'm-2', isEncrypted: true, encryptionMode: 'server', content: '[Encrypted]', ...GESTURES });
    const shown = sealForgedPlaintext([sealedWithoutMode, literalUnderServer], { ...clearRegime(), sealed: false });
    expect(shown.map(gesturesOf)).toEqual([NONE, NONE]);
  });

  test('une ligne server, hybrid ou en clair d’une conversation en clair garde ses réactions et son épingle, à la même référence', () => {
    const rows = [
      message(GESTURES),
      message({ id: 'm-2', isEncrypted: true, encryptionMode: 'server', ...GESTURES }),
      message({ id: 'm-3', isEncrypted: true, encryptionMode: 'hybrid', ...GESTURES }),
    ];
    expect(sealForgedPlaintext(rows, { ...clearRegime(), sealed: false })).toBe(rows);
  });

  test('rien à retirer ⇒ le même tableau', () => {
    const rows = [message({ messageType: 'system', messageSource: 'system' })];
    expect(sealForgedPlaintext(rows, sealedRegime())).toBe(rows);
  });
});
