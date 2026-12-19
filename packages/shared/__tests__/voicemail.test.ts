import { describe, it, expect } from 'vitest';
import {
  VOICEMAIL_ADMISSION_WINDOW_MS,
  isAdmittedVoicemail,
  parseDeclaredVoicemailCallId,
  voicemailRefusal,
  type VoicemailCallFacts,
} from '../utils/voicemail.js';

const ENDED_AT = new Date('2026-12-01T10:00:00.000Z');
const CALL_ID = '65a1b2c3d4e5f60718293a4b';

const missedCall = (overrides: Partial<VoicemailCallFacts> = {}): VoicemailCallFacts => ({
  conversationId: 'conv-1',
  initiatorId: 'caller',
  mode: 'p2p',
  status: 'missed',
  endReason: 'missed',
  answeredAt: null,
  startedAt: new Date(ENDED_AT.getTime() - 38_000),
  endedAt: ENDED_AT,
  voicemailMessageId: null,
  ...overrides,
});

const attempt = (call: VoicemailCallFacts | null, overrides: Partial<Parameters<typeof voicemailRefusal>[0]> = {}) =>
  voicemailRefusal({
    call,
    conversationId: 'conv-1',
    conversationType: 'direct',
    senderUserId: 'caller',
    now: new Date(ENDED_AT.getTime() + 60_000),
    ...overrides,
  });

describe('admission d’un message de messagerie (#21180)', () => {
  it('admet le message de l’appelant après un appel manqué, refusé ou injoignable de la conversation directe', () => {
    expect(attempt(missedCall())).toBeNull();
    expect(attempt(missedCall({ status: 'rejected', endReason: 'rejected' }))).toBeNull();
    expect(attempt(missedCall({ status: 'failed', endReason: 'failed' }))).toBeNull();
    expect(attempt(missedCall({ status: 'ended', endReason: 'missed' }))).toBeNull();
  });

  it('refuse un appel inconnu, d’une autre conversation, ou hors d’une conversation directe', () => {
    expect(attempt(null)).toBe('unknown-call');
    expect(attempt(missedCall({ conversationId: 'conv-2' }))).toBe('other-conversation');
    expect(attempt(missedCall(), { conversationType: 'group' })).toBe('not-direct');
    expect(attempt(missedCall({ mode: 'sfu' }))).toBe('not-direct');
  });

  it('refuse celui qui n’a pas appelé', () => {
    expect(attempt(missedCall(), { senderUserId: 'callee' })).toBe('not-the-caller');
  });

  it('refuse un appel qui a abouti, ou qui n’est pas encore terminé', () => {
    expect(attempt(missedCall({ status: 'ended', endReason: 'completed', answeredAt: ENDED_AT }))).toBe('call-answered');
    expect(attempt(missedCall({ status: 'failed', endReason: 'connectionLost', answeredAt: ENDED_AT }))).toBe('call-answered');
    expect(attempt(missedCall({ status: 'ringing', endReason: null, endedAt: null }))).toBe('call-not-ended');
    expect(attempt(missedCall({ status: 'ended', endReason: 'garbageCollected' }))).toBe('call-not-ended');
  });

  it('borne la fenêtre à quinze minutes après la fin de l’appel', () => {
    expect(VOICEMAIL_ADMISSION_WINDOW_MS).toBe(15 * 60_000);
    const atTheEdge = new Date(ENDED_AT.getTime() + VOICEMAIL_ADMISSION_WINDOW_MS);
    expect(attempt(missedCall(), { now: atTheEdge })).toBeNull();
    expect(attempt(missedCall(), { now: new Date(atTheEdge.getTime() + 1) })).toBe('too-late');
  });

  it('n’admet qu’une messagerie par appel', () => {
    expect(attempt(missedCall({ voicemailMessageId: 'msg-before' }))).toBe('already-left');
  });
});

describe('déclaration du rattachement à un appel', () => {
  it('ne retient qu’un identifiant d’appel bien formé', () => {
    expect(parseDeclaredVoicemailCallId(CALL_ID)).toBe(CALL_ID);
    expect(parseDeclaredVoicemailCallId(` ${CALL_ID} `)).toBe(CALL_ID);
    expect(parseDeclaredVoicemailCallId('call-1')).toBeNull();
    expect(parseDeclaredVoicemailCallId(42)).toBeNull();
    expect(parseDeclaredVoicemailCallId(undefined)).toBeNull();
    expect(parseDeclaredVoicemailCallId({ callId: CALL_ID })).toBeNull();
  });
});

describe('messagerie admise', () => {
  it('exige la nature ET l’appel que la liaison a gardés', () => {
    expect(isAdmittedVoicemail({ audioKind: 'voicemail', voicemailCallId: CALL_ID })).toBe(true);
    expect(isAdmittedVoicemail({ audioKind: 'voicemail', voicemailCallId: null })).toBe(false);
    expect(isAdmittedVoicemail({ audioKind: 'voice', voicemailCallId: CALL_ID })).toBe(false);
    expect(isAdmittedVoicemail({})).toBe(false);
  });
});
