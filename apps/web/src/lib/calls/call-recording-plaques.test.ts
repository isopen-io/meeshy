import { beforeAll, describe, expect, test } from 'bun:test';

import type { CallRecordingView } from '@/lib/calls/call-recording';
import { loadCallRecordingCatalog } from '@/lib/i18n-call-recording-catalog';

import { RECORDING_PLAQUE_IDS, recordingConsentPlaque, recordingNoticePlaque, recordingWaitingPlaque } from './call-recording-plaques';

/**
 * LES TROIS PLAQUES DE L'ENREGISTREMENT (#24229, `CallRecordingPlaques` d'iOS) : la question à qui doit
 * consentir, l'attente chez qui n'a plus à répondre, l'avis de fin — mêmes identifiants, mêmes réponses.
 */
beforeAll(async () => {
  await loadCallRecordingCatalog('fr');
});

const base = { callId: 'call-1', recordingKind: 'audio' as const, recordingId: 'rec-1' };

const views: Readonly<Record<'idle' | 'asking' | 'mustAnswer' | 'waiting' | 'recording', CallRecordingView>> = {
  idle: { kind: 'idle' },
  asking: { kind: 'asking', callId: 'call-1', recordingKind: 'audio' },
  mustAnswer: { ...base, kind: 'pending', requesterId: 'u-peer', mine: false, mustAnswer: true },
  waiting: { ...base, kind: 'pending', requesterId: 'u-me', mine: true, mustAnswer: false },
  recording: { ...base, kind: 'recording', recorderId: 'u-peer', mine: false },
};

describe('les cinq phases d’un enregistrement, et leur plaque', () => {
  const consent = (view: CallRecordingView) => recordingConsentPlaque({ view, language: 'fr', requesterName: 'Nadia' });
  const waiting = (view: CallRecordingView) => recordingWaitingPlaque({ view, language: 'fr' });

  test('la question n’est posée qu’à qui doit consentir', () => {
    expect(consent(views.mustAnswer)).toEqual({
      id: 'recording.consent',
      text: 'Nadia veut enregistrer l’appel',
      symbol: 'record.circle',
      what: { kind: 'request', accept: 'Accepter', decline: 'Refuser' },
      urgent: true,
    });
    for (const view of [views.idle, views.asking, views.waiting, views.recording]) expect(consent(view)).toBeNull();
  });

  test('l’attente de l’accord de tous se pose pendant la demande et après ma réponse, avec « Annuler » seul', () => {
    const expected = { id: 'recording.waiting', text: 'En attente de l’accord de tous…', symbol: 'record.circle', what: { kind: 'waiting', cancel: 'Annuler' } };
    expect(waiting(views.asking)).toEqual(expected);
    expect(waiting(views.waiting)).toEqual(expected);
    for (const view of [views.idle, views.mustAnswer, views.recording]) expect(waiting(view)).toBeNull();
  });

  test('une demande vidéo le dit dans la question (#8437)', () => {
    expect(consent({ ...views.mustAnswer, recordingKind: 'video' } as CallRecordingView)?.text).toBe('Nadia veut enregistrer l’appel en vidéo');
  });

  test('un avis est une annonce qui dit pourquoi ça s’est arrêté', () => {
    expect(recordingNoticePlaque({ notice: { kind: 'stopped', reason: 'refused', wasRecording: false }, language: 'fr' })).toEqual({
      id: RECORDING_PLAQUE_IDS.notice,
      text: 'Enregistrement refusé',
      symbol: 'record.circle',
      what: { kind: 'announcement' },
    });
    expect(recordingNoticePlaque({ notice: null, language: 'fr' })).toBeNull();
  });

  test('un refus dû au bout en bout le dit, il ne se confond pas avec une panne (#12963)', () => {
    const text = (code: string) => recordingNoticePlaque({ notice: { kind: 'unavailable', code } as never, language: 'fr' })?.text;
    expect(text('E2EE_RECORDING_REFUSED')).toContain('chiffrement de bout en bout');
    expect(text('NO_PEER_TO_CONSENT')).toContain('impossible');
  });
});
