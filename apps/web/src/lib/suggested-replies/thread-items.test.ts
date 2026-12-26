import { describe, expect, test } from 'bun:test';

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { buildSuggestedReplyContext, planSuggestedReplies } from '@meeshy/shared/utils/suggested-replies/index';

import type { Message } from '@/lib/api/types';

import { suggestedReplyItemsOf, suggestedReplyWitnessOf } from './thread-items';

const NOW = Date.parse('2026-12-26T10:00:00Z');

const message = (over: Partial<Message> = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c1',
    senderId: 'u-other',
    content: 'Hello, are you coming tonight?',
    originalLanguage: 'en',
    messageType: 'text',
    messageSource: 'user',
    translations: [],
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    isEncrypted: false,
    createdAt: new Date(NOW - 60_000),
    ...over,
  }) as unknown as Message;

const viewer = { id: 'u-me', handle: 'moi' } as const;

const itemsOf = (messages: readonly Message[], over: Partial<Parameters<typeof suggestedReplyItemsOf>[0]> = {}) =>
  suggestedReplyItemsOf({ messages, viewer, displayLanguages: ['fr'], endToEndConversation: false, now: NOW, ...over });

const nothingShown = suggestedReplyWitnessOf({ shown: new Set(), displayed: new Set() });

describe('suggestedReplyItemsOf — le fil tel que le lecteur l’a lu', () => {
  test('le texte d’un message est celui que la bulle SERT : la traduction de la langue affichée, et sa langue', () => {
    const translations = [{ targetLanguage: 'fr', translatedContent: 'Salut, tu viens ce soir ?' }] as unknown as Message['translations'];
    const [item] = itemsOf([message({ translations })]);
    expect(item).toMatchObject({ id: 'm1', role: 'other', speaker: 'u-other', text: 'Salut, tu viens ce soir ?', language: 'fr', kind: 'text' });
  });

  test('sans langue affichée (l’original par défaut), le texte servi est l’original, dans sa langue', () => {
    const translations = [{ targetLanguage: 'fr', translatedContent: 'Salut, tu viens ce soir ?' }] as unknown as Message['translations'];
    const [item] = itemsOf([message({ translations })], { displayLanguages: [] });
    expect(item).toMatchObject({ text: 'Hello, are you coming tonight?', language: 'en' });
  });

  test('la langue choisie au geste sur un message prime, comme dans la bulle', () => {
    const translations = [
      { targetLanguage: 'fr', translatedContent: 'Salut, tu viens ce soir ?' },
      { targetLanguage: 'es', translatedContent: '¿Hola, vienes esta noche?' },
    ] as unknown as Message['translations'];
    const [item] = itemsOf([message({ translations })], { chosenOf: (id) => (id === 'm1' ? 'es' : undefined) });
    expect(item).toMatchObject({ text: '¿Hola, vienes esta noche?', language: 'es' });
  });

  test('mon message est « me », un avis système est « system »', () => {
    const items = itemsOf([
      message({ id: 'a', senderId: 'u-me' }),
      message({ id: 'b', messageType: 'system', messageSource: 'system', content: 'Awa a rejoint le groupe' }),
    ]);
    expect(items.map((item) => item.role)).toEqual(['me', 'system']);
  });

  test('un vocal porte sa transcription servie et sa durée en secondes', () => {
    const attachments = [
      { id: 'a1', mimeType: 'audio/webm', duration: 12_400, transcription: { text: 'On se retrouve où ?', language: 'fr' } },
    ] as unknown as NonNullable<Message['attachments']>;
    const [item] = itemsOf([message({ content: '', attachments })]);
    expect(item).toMatchObject({ kind: 'voice', text: 'On se retrouve où ?', language: 'fr', durationSeconds: 12.4 });
  });

  test('un appel manqué reçu est une prise de parole de l’appelant, sans texte', () => {
    const metadata = { kind: 'call', callId: 'k1', initiatorId: 'u-other', callType: 'audio', outcome: 'missed', durationSeconds: 0 };
    const [item] = itemsOf([message({ messageType: 'system', messageSource: 'system', content: 'Appel manqué', metadata })]);
    expect(item).toMatchObject({ role: 'other', speaker: 'u-other', kind: 'missed-call', text: null });
  });

  test('un lieu et un sticker se disent par leur nature', () => {
    const items = itemsOf([
      message({ id: 'l', content: '', location: { latitude: 1, longitude: 2 } }),
      message({ id: 's', content: '', messageType: 'sticker' }),
    ]);
    expect(items.map((item) => item.kind)).toEqual(['location', 'sticker']);
  });

  test('une réponse à mon message ou une mention de moi s’adresse à moi', () => {
    const mine = message({ id: 'mine', senderId: 'u-me' });
    const items = itemsOf([
      mine,
      message({ id: 'r', replyToId: 'mine' }),
      message({ id: 'm', mentionedUsers: [{ userId: 'u-me', username: 'moi', displayName: null, avatar: null }] }),
      message({ id: 'h', validatedMentions: ['moi'] }),
      message({ id: 'n' }),
    ]);
    expect(items.map((item) => item.addressesMe === true)).toEqual([false, true, true, true, false]);
  });

  test('l’échéance d’un éphémère vient de la loi du fil, pour ce lecteur ; sans elle, aucune', () => {
    const asked: { readonly id: string; readonly isMine: boolean; readonly now: number }[] = [];
    const deadlineOf = (subject: Message, isMine: boolean, now: number): number | null => {
      asked.push({ id: subject.id, isMine, now });
      return subject.id === 'e' ? NOW + 30_000 : null;
    };
    const items = itemsOf([message({ id: 'e', ephemeralDuration: 30 }), message({ id: 'n', senderId: 'u-me' })], { deadlineOf });
    expect(items.map((item) => item.expiresAt)).toEqual([NOW + 30_000, null]);
    expect(asked).toEqual([
      { id: 'e', isMine: false, now: NOW },
      { id: 'n', isMine: true, now: NOW },
    ]);
    expect(itemsOf([message({ id: 'e', ephemeralDuration: 30 })])[0]?.expiresAt).toBeNull();
  });

  test('un message chiffré de bout en bout est scellé : le web ne le déchiffre jamais', () => {
    const [item] = itemsOf([message({ isEncrypted: true, encryptionMode: 'e2ee' })]);
    expect(item?.endToEnd).toBe(true);
  });

  test('dans une conversation chiffrée de bout en bout, tout est scellé', () => {
    const [item] = itemsOf([message()], { endToEndConversation: true });
    expect(item?.endToEnd).toBe(true);
  });

  test('les protections du message se lisent : flou (colonne, bit ou pièce), vue unique, flamme, suppression', () => {
    const items = itemsOf([
      message({ id: 'b1', isBlurred: true }),
      message({ id: 'b2', effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED }),
      message({ id: 'b3', attachments: [{ id: 'p', mimeType: 'image/jpeg', isBlurred: true }] as unknown as NonNullable<Message['attachments']> }),
      message({ id: 'v', isViewOnce: true }),
      message({ id: 'd', deletedAt: new Date(NOW - 1000) }),
    ]);
    expect(items.map((item) => item.blurred === true)).toEqual([true, true, true, false, false]);
    expect(items.find((item) => item.id === 'v')?.nature).toBe('view-once');
    expect(items.find((item) => item.id === 'd')?.deleted).toBe(true);
  });
});

describe('le témoin — un contenu protégé n’entre qu’une fois ouvert par ce lecteur', () => {
  test('un flou non révélé reste hors du contexte ; révélé, il y entre', () => {
    const items = itemsOf([message({ id: 'secret', isBlurred: true, content: 'Le code est caché' }), message({ id: 'last' })]);
    const closed = buildSuggestedReplyContext({ items, witness: nothingShown, now: NOW });
    expect(closed.entries.map((entry) => entry.text)).toEqual(['Hello, are you coming tonight?']);

    const open = buildSuggestedReplyContext({
      items,
      witness: suggestedReplyWitnessOf({ shown: new Set(['secret']), displayed: new Set() }),
      now: NOW,
    });
    expect(open.entries.map((entry) => entry.text)).toEqual(['Le code est caché', 'Hello, are you coming tonight?']);
    expect(open.protectedIds).toEqual(['secret']);
  });

  test('une vue unique non ouverte en dernier rend le silence ; ouverte, la suggestion se calcule', () => {
    const items = itemsOf([message({ id: 'once', isViewOnce: true, content: 'Tu viens ?' })]);
    const base = { items, now: NOW, readerLanguage: 'fr', enabled: true, composerEmpty: true, anchorDisplayed: true, readOnly: false, isGroup: false };
    expect(planSuggestedReplies({ ...base, witness: nothingShown })).toEqual({ kind: 'silent', reason: 'last-unopened-protected' });
    const opened = planSuggestedReplies({ ...base, witness: suggestedReplyWitnessOf({ shown: new Set(['once']), displayed: new Set() }) });
    expect(opened.kind).toBe('suggest');
  });

  test('une flamme n’entre qu’affichée ; le web ne déchiffre rien', () => {
    const witness = suggestedReplyWitnessOf({ shown: new Set(['x']), displayed: new Set(['f']) });
    expect(witness).toEqual({ displayed: ['f'], revealed: ['x'], opened: ['x'], decrypted: [] });
  });

  test('un message chiffré de bout en bout en dernier rend le silence, quoi que dise le témoin', () => {
    const items = itemsOf([message({ id: 'e', isEncrypted: true, encryptionMode: 'e2ee' })]);
    const plan = planSuggestedReplies({
      items,
      witness: suggestedReplyWitnessOf({ shown: new Set(['e']), displayed: new Set(['e']) }),
      now: NOW,
      readerLanguage: 'fr',
      enabled: true,
      composerEmpty: true,
      anchorDisplayed: true,
      readOnly: false,
      isGroup: false,
    });
    expect(plan).toEqual({ kind: 'silent', reason: 'last-unreadable-e2ee' });
  });
});
