import { describe, expect, test } from 'bun:test';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import type { SocketIOMessage } from '@meeshy/shared/types/socketio-events/message';

import { decodeMessage } from '@/lib/api/decode';
import { rawMessageFromSocket } from '@/lib/api/realtime-apply';
import type { Message } from '@/lib/api/types';

import vectors from '../../../../../packages/shared/fixtures/kernel-kept-gate.vectors.json';

import { keptFactsOf, keptRefusalOf, offersWholeMessage, type KernelKeptFacts, type KernelKeptRefusal } from './kernel-kept-gate';

const NOW = Date.parse('2026-12-24T10:00:00Z');

describe('le portillon d’un message gardé (#26055)', () => {
  vectors.cases.forEach(({ _label, facts, refusal }) => {
    test(`vecteur partagé : ${_label}`, () => expect(keptRefusalOf(facts satisfies KernelKeptFacts)).toBe(refusal as KernelKeptRefusal | null));
  });
});

const written = {
  id: '64f0c0ffee0000000000a001',
  conversationId: 'c-awa',
  senderId: 'p-awa',
  content: 'À demain',
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  isEdited: false,
  isViewOnce: false,
  isBlurred: false,
  effectFlags: 0,
  isEncrypted: false,
  attachments: [],
  createdAt: new Date('2026-12-24T09:00:00Z'),
} as unknown as Message;
const piece = { id: 'a1', isViewOnce: false, isBlurred: false, isEncrypted: false };

const refusal = (change: Readonly<Record<string, unknown>> = {}, context: { readonly hasAccess?: boolean; readonly failed?: boolean } = {}): KernelKeptRefusal | null =>
  keptRefusalOf(keptFactsOf({ ...written, ...change } as Message, { hasAccess: true, failed: false, now: NOW, ...context }));

describe('ce que le fil sait d’un message, lu fermé', () => {
  test('un message servi en entier se garde', () => expect(refusal()).toBeNull());

  test('un lieu qui vient d’arriver, dit fixe, se garde sans rouvrir la conversation (#26614)', () => {
    const arrived = (more: Readonly<Record<string, unknown>>) =>
      decodeMessage(rawMessageFromSocket({ ...written, messageType: 'location', location: { latitude: 4, longitude: 9 }, ...more } as unknown as SocketIOMessage));
    const refusalOfArrived = (more: Readonly<Record<string, unknown>>) => keptRefusalOf(keptFactsOf(arrived(more), { hasAccess: true, failed: false, now: NOW }));
    expect([refusalOfArrived({ locationKind: 'fixed' }), refusalOfArrived({ locationKind: 'live' }), refusalOfArrived({})]).toEqual([null, 'livePlace', 'livePlace']);
  });

  test('un message que le fil ne montre plus est parti', () => expect(keptRefusalOf(keptFactsOf(undefined, { hasAccess: true, failed: false, now: NOW }))).toBe('gone'));

  for (const [label, change, expected] of [
    ['supprimé', { deletedAt: new Date(NOW) }, 'gone'],
    ['échu', { expiresAt: new Date(NOW - 1) }, 'gone'],
    ['dont l’échéance ne se lit pas', { expiresAt: 'bientôt' }, 'gone'],
    ['qui disparaîtra', { ephemeralDuration: 30 }, 'protected'],
    ['qui part après lecture', { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ }, 'protected'],
    ['à vue unique', { isViewOnce: true }, 'protected'],
    ['à vue unique, dit par ses seuls effets', { effectFlags: MESSAGE_EFFECT_FLAGS.VIEW_ONCE }, 'protected'],
    ['flouté', { isBlurred: true }, 'protected'],
    ['flouté, dit par ses seuls effets', { effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED }, 'protected'],
    ['dont une pièce est à vue unique', { attachments: [{ ...piece, isViewOnce: true }] }, 'protected'],
    ['dont une pièce parmi d’autres est floutée', { attachments: [piece, { ...piece, id: 'a2', effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED }] }, 'protected'],
    ['une position en direct', { messageType: 'location', location: { latitude: 4, longitude: 9 }, metadata: { liveLocation: { durationMinutes: 15, startedAt: '', expiresAt: '' } } }, 'livePlace'],
    ['un lieu dont rien ne dit s’il est en direct', { messageType: 'location', location: { latitude: 4, longitude: 9 } }, 'livePlace'],
    ['un lieu dit en direct', { messageType: 'location', location: { latitude: 4, longitude: 9 }, locationKind: 'live' }, 'livePlace'],
    ['un lieu dit fixe, mais dont la fiche est en direct', { messageType: 'location', location: { latitude: 4, longitude: 9 }, locationKind: 'fixed', metadata: { liveLocation: { durationMinutes: 15 } } }, 'livePlace'],
    ['un lieu d’une sorte que cette version ne connaît pas', { messageType: 'location', location: { latitude: 4, longitude: 9 }, locationKind: 'zone' }, 'livePlace'],
    ['du système', { messageType: 'system' }, 'notAPerson'],
    ['écrit par une machine', { messageSource: 'ads' }, 'notAPerson'],
    ['chiffré, que ce navigateur ne lit pas', { isEncrypted: true }, 'undecrypted'],
    ['scellé, dit par son seul mode', { encryptionMode: 'e2ee' }, 'undecrypted'],
    ['dont une pièce est chiffrée', { attachments: [{ ...piece, isEncrypted: true }] }, 'undecrypted'],
    ['d’un type que cette version ne connaît pas', { messageType: 'hologram' }, 'unknownType'],
    ['encore en route', { id: 'cid_5b0c' }, 'notSent'],
  ] as readonly (readonly [string, Readonly<Record<string, unknown>>, KernelKeptRefusal])[]) {
    test(`un message ${label}`, () => expect(refusal(change)).toBe(expected));
  }

  for (const [field, expected] of [
    ['messageSource', 'notAPerson'],
    ['messageType', 'notAPerson'],
    ['isViewOnce', 'protected'],
    ['isBlurred', 'protected'],
    ['effectFlags', 'protected'],
  ] as readonly (readonly [string, KernelKeptRefusal])[]) {
    test(`« ${field} » absent : le message ne se garde pas`, () => expect(refusal({ [field]: undefined })).toBe(expected));
  }

  for (const field of ['isViewOnce', 'isBlurred', 'isEncrypted']) {
    test(`« ${field} » absent d’une pièce : le message ne se garde pas`, () => expect(refusal({ attachments: [piece, { ...piece, id: 'a2', [field]: undefined }] })).toBe(field === 'isEncrypted' ? 'undecrypted' : 'protected'));
  }

  test('une pièce qui ne dit rien de ses effets n’en a pas : sa vue unique et son flou, eux, sont dits', () => {
    expect(refusal({ attachments: [{ ...piece, effectFlags: undefined }] })).toBeNull();
  });

  test('un envoi en échec, ou une conversation qu’on ne lit plus', () => {
    expect(refusal({}, { failed: true })).toBe('notSent');
    expect(refusal({}, { hasAccess: false })).toBe('gone');
  });

  test('l’entrée se montre pour un message qui se garde, et pour un type inconnu dont le refus dit quoi faire', () => {
    expect([null, 'unknownType', 'protected', 'gone', 'livePlace', 'notAPerson', 'notSent', 'undecrypted'].map((found) => offersWholeMessage(found as KernelKeptRefusal | null))).toEqual([true, true, false, false, false, false, false, false]);
  });
});
