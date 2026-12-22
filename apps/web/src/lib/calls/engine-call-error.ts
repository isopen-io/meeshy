import { classerErreurAppel } from '@meeshy/shared/types/call-join-refusal';

import type { ActiveCall } from './call-store';

/** Le refus d'une jointure que son ACCUSÉ a déjà jugé : la passerelle l'émet ensuite en `call:error`. */
export type JoinRefusal = { readonly callId: string; readonly code: string };

export type CallErrorEffect = 'ignore' | 'echo' | 'reset' | 'end' | 'fail' | 'notice';

type ReceivedError = { readonly callId: string | null; readonly code: string };

/**
 * **CE QU'UN `call:error` REÇU FAIT À L'APPEL DU MOTEUR** (#18657) — la loi partagée
 * (`classerErreurAppel`) appliquée à la phase de l'appel, comme iOS
 * (`CallSignalingRouter.observeCallErrors` → `CallErrorDisposition`).
 *
 * - une erreur d'un AUTRE appel ne le touche jamais (`CallError.callId`) ;
 * - `CALL_ENDED` attribué termine ; pendant la sonnerie, l'appel entrant s'EFFACE,
 *   comme sur `call:ended` — il n'a jamais été décroché, il n'a pas d'écran de fin ;
 * - l'ÉCHO d'un refus de jointure déjà jugé par son accusé ne se redit pas : la
 *   rejointe de reconnexion et la jointure de sonnerie laissent l'appel vivant sur ce
 *   refus, par décision (`EffetDuRefus`), et la passerelle acquitte PUIS émet
 *   (`CallEventsHandler`, `call:join`). C'est le `isTransientDuringResume` d'iOS, jugé
 *   par l'accusé lui-même plutôt que par une liste de codes ;
 * - une erreur FATALE attribuée ne termine que la mise en relation : un appel établi
 *   ne raccroche pas sur le refus d'une requête dont le web ne tient pas le registre
 *   (iOS : `CallAccessoryRequestLog`) — elle se DIT ;
 * - tout le reste se dit, sauf à un appel qui sonne encore.
 */
export function callErrorEffect(error: ReceivedError, call: ActiveCall, answered: JoinRefusal | null): CallErrorEffect {
  if (call.phase.kind === 'ended') return 'ignore';
  if (error.callId !== null && error.callId !== call.callId) return 'ignore';
  const attributed = error.callId !== null;
  const ringing = call.phase.kind === 'incoming';
  const disposition = classerErreurAppel(error.code, call.phase.kind === 'reconnecting');
  if (disposition === 'fin' && attributed) return ringing ? 'reset' : 'end';
  if (answered !== null && answered.callId === error.callId && answered.code === error.code) return 'echo';
  if (disposition === 'ignorer' || ringing) return 'ignore';
  const settingUp = call.phase.kind === 'outgoing' || call.phase.kind === 'connecting';
  if (disposition === 'fatale' && settingUp && (attributed || call.callId === null)) return 'fail';
  return 'notice';
}
