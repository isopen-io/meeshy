import { createStore } from 'zustand/vanilla';

import type { ActiveCall, CallEndReason } from './call-store';

/**
 * **LAISSER UN MESSAGE APRÈS UN APPEL QUI N'ABOUTIT PAS** (#21180, planche
 * `docs/product/planche-origine-et-audios.html` § 5) — l'écran de fin de
 * l'APPELANT d'un appel 1:1 jamais décroché propose « Laisser un message »
 * pendant dix secondes (défaut tracé sur #21180). Le toucher ouvre le fil de la
 * conversation et y lance le dictaphone du fil, plafonné à 75 s comme tout
 * vocal (`capture-limits.ts`) ; la pièce part `audioKind = voicemail` avec
 * l'appel qu'elle suit, et la passerelle juge la déclaration
 * (`packages/shared/utils/voicemail.ts`) : refusée, elle reste un vocal.
 */

export const VOICEMAIL_OFFER_MS = 10_000;

/** Le fil s'ouvre dans la seconde ; une demande que personne n'a prise en une minute est périmée. */
export const VOICEMAIL_INTENT_TTL_MS = 60_000;

const UNANSWERED: ReadonlySet<CallEndReason> = new Set<CallEndReason>(['missed', 'rejected', 'failed']);

export type VoicemailOffer = { readonly callId: string; readonly conversationId: string };

/**
 * iOS `CallEndedVoicemail.unlessSealed` : le web ne scelle pas (#12975), l'offre
 * n'existe donc pas vers une conversation dont le clair est retenu. Le moteur la
 * lit UNE fois, à la fin, et la pose sur l'appel (`ActiveCall.voicemail`) ; la
 * tenue, l'écran de fin et l'appel réduit lisent ce champ (#26110).
 */
export function voicemailOfferOf(
  call: Pick<ActiveCall, 'callId' | 'conversationId' | 'direction' | 'isGroup' | 'connectedAt' | 'phase'>,
  servesPlaintext: (conversationId: string) => boolean,
): VoicemailOffer | null {
  if (call.phase.kind !== 'ended' || !UNANSWERED.has(call.phase.reason)) return null;
  if (call.direction !== 'outgoing' || call.isGroup || call.connectedAt !== null) return null;
  if (call.callId === null || call.conversationId === '' || !servesPlaintext(call.conversationId)) return null;
  return { callId: call.callId, conversationId: call.conversationId };
}

/** iOS `CallEndedHold.seconds` : la tenue de l'écran de fin, prolongée jusqu'à la fenêtre de la messagerie quand elle est offerte. */
export function endedScreenMs(input: { readonly voicemail: boolean; readonly retryable: boolean; readonly retryMs: number; readonly plainMs: number }): number {
  const settle = input.retryable ? input.retryMs : input.plainMs;
  return input.voicemail ? Math.max(VOICEMAIL_OFFER_MS, settle) : settle;
}

export type VoicemailIntent = VoicemailOffer & { readonly at: number };

export const voicemailIntentStore = createStore<{ readonly intent: VoicemailIntent | null }>(() => ({ intent: null }));

export function requestVoicemail(offer: VoicemailOffer, now: number = Date.now()): void {
  voicemailIntentStore.setState({ intent: { ...offer, at: now } });
}

export function forgetVoicemailIntent(): void {
  voicemailIntentStore.setState({ intent: null });
}

/** L'appel dont le fil de `conversationId` doit enregistrer la messagerie, `null` sinon. */
export function voicemailTakeOf(intent: VoicemailIntent | null, conversationId: string, now: number): string | null {
  if (intent === null || intent.conversationId !== conversationId) return null;
  return now - intent.at <= VOICEMAIL_INTENT_TTL_MS ? intent.callId : null;
}
