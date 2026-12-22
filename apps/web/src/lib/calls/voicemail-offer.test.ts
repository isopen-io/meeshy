import { describe, expect, test } from 'bun:test';

import type { CallEndReason } from './call-store';
import {
  VOICEMAIL_INTENT_TTL_MS,
  VOICEMAIL_OFFER_MS,
  endedScreenMs,
  requestVoicemail,
  voicemailIntentStore,
  voicemailOfferOf,
  voicemailTakeOf,
} from './voicemail-offer';

/**
 * **LAISSER UN MESSAGE APRÈS UN APPEL QUI N'ABOUTIT PAS** (#21180) — l'offre
 * ne se fait qu'à l'appelant d'un appel 1:1 jamais décroché, et la passerelle
 * juge ensuite la déclaration (`packages/shared/utils/voicemail.ts`).
 */

type OfferInput = Parameters<typeof voicemailOfferOf>[0];

const endedCall = (overrides: Partial<OfferInput> = {}, reason: CallEndReason = 'missed'): OfferInput => ({
  callId: '65a0c0ffee0000000000abcd',
  conversationId: 'c-direct',
  direction: 'outgoing',
  isGroup: false,
  connectedAt: null,
  phase: { kind: 'ended', reason, detail: null },
  ...overrides,
});

describe('l’offre « Laisser un message » (#21180)', () => {
  test('un appel sortant 1:1 manqué, refusé ou en échec l’offre pour son appel', () => {
    for (const reason of ['missed', 'rejected', 'failed'] as const) {
      expect(voicemailOfferOf(endedCall({}, reason))).toEqual({ callId: '65a0c0ffee0000000000abcd', conversationId: 'c-direct' });
    }
  });

  test('un appel raccroché, occupé, privé de micro ou retiré ne l’offre pas', () => {
    for (const reason of ['local', 'remote', 'busy', 'permission', 'removed'] as const) {
      expect(voicemailOfferOf(endedCall({}, reason))).toBeNull();
    }
  });

  test('un appel coupé par le réseau avant réponse ne l’offre plus : il se relance (#24221, iOS isUnanswered)', () => {
    expect(voicemailOfferOf(endedCall({}, 'connectionLost'))).toBeNull();
  });

  test('un appel décroché puis perdu ne l’offre pas', () => {
    expect(voicemailOfferOf(endedCall({ connectedAt: 1_000 }, 'connectionLost'))).toBeNull();
  });

  test('l’appelé, un groupe, un appel sans identifiant ou encore vivant ne l’offrent pas', () => {
    expect(voicemailOfferOf(endedCall({ direction: 'incoming' }))).toBeNull();
    expect(voicemailOfferOf(endedCall({ isGroup: true }))).toBeNull();
    expect(voicemailOfferOf(endedCall({ callId: null }))).toBeNull();
    expect(voicemailOfferOf(endedCall({ phase: { kind: 'outgoing' } }))).toBeNull();
  });

  test('l’écran de fin tient dix secondes quand il offre la messagerie', () => {
    expect(VOICEMAIL_OFFER_MS).toBe(10_000);
    expect(endedScreenMs({ voicemail: true, retryable: false, retryMs: 12_000, plainMs: 1_500 })).toBe(10_000);
    expect(endedScreenMs({ voicemail: true, retryable: true, retryMs: 12_000, plainMs: 1_500 })).toBe(12_000);
    expect(endedScreenMs({ voicemail: false, retryable: true, retryMs: 12_000, plainMs: 1_500 })).toBe(12_000);
    expect(endedScreenMs({ voicemail: false, retryable: false, retryMs: 12_000, plainMs: 1_500 })).toBe(1_500);
  });
});

describe('la prise de messagerie attend le fil de SA conversation (#21180)', () => {
  test('demandée, elle se lit une fois dans sa conversation tant qu’elle est fraîche', () => {
    requestVoicemail({ callId: 'call-1', conversationId: 'c-1' }, 5_000);
    const intent = voicemailIntentStore.getState().intent;
    expect(voicemailTakeOf(intent, 'c-2', 5_100)).toBeNull();
    expect(voicemailTakeOf(intent, 'c-1', 5_000 + VOICEMAIL_INTENT_TTL_MS)).toBe('call-1');
    expect(voicemailTakeOf(intent, 'c-1', 5_001 + VOICEMAIL_INTENT_TTL_MS)).toBeNull();
    expect(voicemailTakeOf(null, 'c-1', 5_100)).toBeNull();
    voicemailIntentStore.setState({ intent: null });
  });
});
