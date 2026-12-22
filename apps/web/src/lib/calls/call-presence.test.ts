import { describe, expect, test } from 'bun:test';

import { callPresence } from './call-presence';
import type { ActiveCall, CallPhase } from './call-store';

/**
 * #24243 — la loi pure que lisent la ligne de liste et la bulle du fil (miroir d'`ActiveCallIdentity.presence`,
 * iOS #24185) : les quatre présences, par `callId` et par `conversationId`.
 */

const callIn = (phase: CallPhase, overrides: Partial<ActiveCall> = {}): ActiveCall =>
  ({ callId: 'call-1', conversationId: 'c-1', phase, ...overrides }) as ActiveCall;

const PHASES: ReadonlyArray<readonly [string, CallPhase, 'in-the-call' | 'ringing-here' | 'ended-here']> = [
  ['sortant (ça sonne chez l’autre)', { kind: 'outgoing' }, 'in-the-call'],
  ['connexion', { kind: 'connecting' }, 'in-the-call'],
  ['connecté', { kind: 'connected' }, 'in-the-call'],
  ['reconnexion', { kind: 'reconnecting' }, 'in-the-call'],
  ['entrant (l’onglet sonne)', { kind: 'incoming' }, 'ringing-here'],
  ['terminé', { kind: 'ended', reason: 'remote', detail: null }, 'ended-here'],
];

describe('callPresence — par callId', () => {
  test('aucun appel dans l’onglet : not-in', () => {
    expect(callPresence(null, { callId: 'call-1' })).toBe('not-in');
  });

  for (const [name, phase, expected] of PHASES) {
    test(`le même appel, ${name} : ${expected}`, () => {
      expect(callPresence(callIn(phase), { callId: 'call-1' })).toBe(expected);
    });
  }

  test('un AUTRE appel : not-in, quelle que soit la phase', () => {
    for (const [, phase] of PHASES) expect(callPresence(callIn(phase), { callId: 'call-2' })).toBe('not-in');
  });

  test('un appel sortant dont la passerelle n’a pas encore servi l’identifiant ne ressemble à aucun appel annoncé', () => {
    expect(callPresence(callIn({ kind: 'outgoing' }, { callId: null }), { callId: 'call-1' })).toBe('not-in');
  });

  test('une surface sans identifiant servi ne ressemble à aucun appel, même à un appel sortant encore sans identifiant', () => {
    expect(callPresence(callIn({ kind: 'connected' }), { callId: null })).toBe('not-in');
    expect(callPresence(callIn({ kind: 'outgoing' }, { callId: null }), { callId: null })).toBe('not-in');
  });
});

describe('callPresence — par conversationId', () => {
  test('aucun appel dans l’onglet : not-in', () => {
    expect(callPresence(null, { conversationId: 'c-1' })).toBe('not-in');
  });

  for (const [name, phase, expected] of PHASES) {
    test(`la même conversation, ${name} : ${expected}`, () => {
      expect(callPresence(callIn(phase), { conversationId: 'c-1' })).toBe(expected);
    });
  }

  test('une AUTRE conversation : not-in', () => {
    for (const [, phase] of PHASES) expect(callPresence(callIn(phase), { conversationId: 'c-2' })).toBe('not-in');
  });
});
