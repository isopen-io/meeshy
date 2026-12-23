import { E2EE_RECORDING_REFUSED } from '@meeshy/shared/types/call-recording';

import type { CallRecordingNotice, CallRecordingView } from './call-recording';
import type { CallPlaque } from './call-plaque';
import { callRecordingQuestion } from './call-recording-question';
import { translateCallRecording as translate } from '@/lib/i18n-call-recording-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **L'ENREGISTREMENT DANS LA PLAQUE DE LA BARRE DU BAS** (#24229 ; `CallRecordingPlaques` d'iOS) — la
 * question à qui doit consentir, l'attente chez qui n'a plus à répondre (elle ne s'annule que), et l'avis de
 * fin. Loi pure : l'indicateur « Enregistrement en cours », lui, reste en haut (`call-recording-layer.tsx`).
 */
export const RECORDING_PLAQUE_IDS = { consent: 'recording.consent', waiting: 'recording.waiting', notice: 'recording.notice' } as const;

export const RECORDING_SYMBOL = 'record.circle';

export function recordingConsentPlaque({ view, language, requesterName }: { readonly view: CallRecordingView; readonly language: InterfaceLanguage; readonly requesterName: string | null }): CallPlaque | null {
  if (view.kind !== 'pending' || !view.mustAnswer) return null;
  return {
    id: RECORDING_PLAQUE_IDS.consent,
    text: callRecordingQuestion({ language, recordingKind: view.recordingKind, requesterName }),
    symbol: RECORDING_SYMBOL,
    what: { kind: 'request', accept: translate(language, 'callRecording.accept'), decline: translate(language, 'callRecording.refuse') },
    urgent: true,
  };
}

export function recordingWaitingPlaque({ view, language }: { readonly view: CallRecordingView; readonly language: InterfaceLanguage }): CallPlaque | null {
  const waits = view.kind === 'asking' || (view.kind === 'pending' && !view.mustAnswer);
  if (!waits) return null;
  return { id: RECORDING_PLAQUE_IDS.waiting, text: translate(language, 'callRecording.waiting'), symbol: RECORDING_SYMBOL, what: { kind: 'waiting', cancel: translate(language, 'callRecording.cancel') } };
}

type NoticeKey =
  | 'callRecording.saved'
  | 'callRecording.saveFailed'
  | 'callRecording.unavailable'
  | 'callRecording.sealed'
  | 'callRecording.stopped.refused'
  | 'callRecording.stopped.timeout'
  | 'callRecording.stopped.joined'
  | 'callRecording.stopped.other';

const noticeKey = (notice: CallRecordingNotice): NoticeKey => {
  if (notice.kind === 'saved') return 'callRecording.saved';
  if (notice.kind === 'save-failed') return 'callRecording.saveFailed';
  if (notice.kind === 'unavailable') return notice.code === E2EE_RECORDING_REFUSED ? 'callRecording.sealed' : 'callRecording.unavailable';
  if (notice.reason === 'refused') return 'callRecording.stopped.refused';
  if (notice.reason === 'timeout') return 'callRecording.stopped.timeout';
  if (notice.reason === 'participant-joined') return 'callRecording.stopped.joined';
  return 'callRecording.stopped.other';
};

export function recordingNoticePlaque({ notice, language }: { readonly notice: CallRecordingNotice | null; readonly language: InterfaceLanguage }): CallPlaque | null {
  return notice === null ? null : { id: RECORDING_PLAQUE_IDS.notice, text: translate(language, noticeKey(notice)), symbol: RECORDING_SYMBOL, what: { kind: 'announcement' } };
}
