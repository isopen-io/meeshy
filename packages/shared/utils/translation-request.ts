import type {
  TranslationFailureCode,
  TranslationRequest,
  TranslationRequestState,
  TranslationStage,
  TranslationTarget,
} from '../types/translation-request.js';
import { normalizeLanguageForDedup } from './language-normalize.js';

/** Au-delà, une demande sans nouvelle n'est plus « en cours » : elle a échoué (#26284 : 30 min, le plafond du traducteur). */
export const TRANSLATION_REQUEST_MAX_SILENCE_MS = 30 * 60 * 1000;

const SETTLED: ReadonlySet<TranslationRequestState> = new Set(['partial', 'ready', 'failed', 'cancelled']);

export const isTranslationRequestSettled = (state: TranslationRequestState): boolean => SETTLED.has(state);

const FINAL_FAILURES: ReadonlySet<TranslationFailureCode> = new Set(['unsupported-pair', 'not-allowed', 'content-gone']);

/** Refaire la même demande ne peut rien changer à ces refus. Miroirs : `TranslationRequest.Failure.isFinal` (Swift, Kotlin). */
export const isTranslationFailureFinal = (failure: TranslationFailureCode): boolean => FINAL_FAILURES.has(failure);

export const translationRequestKey = (request: {
  readonly target: TranslationTarget;
  readonly contentVersion: string;
  readonly targetLanguage: string;
}): string =>
  [
    request.target.kind,
    request.target.id,
    request.target.part ?? '',
    request.contentVersion,
    normalizeLanguageForDedup(request.targetLanguage),
  ].join('|');

/**
 * L'état d'une demande se DÉRIVE de ses étapes. Partiel : quelque chose de
 * lisible est arrivé (le texte) et une étape suivante a échoué. Une transcription
 * seule n'est pas une traduction : si le texte échoue, la demande échoue.
 */
export function translationRequestState(stages: readonly TranslationStage[]): TranslationRequestState {
  const kept = stages.filter((stage) => stage.state !== 'skipped');
  if (kept.length === 0) return 'ready';
  const stateOf = (kind: TranslationStage['kind']) => kept.find((stage) => stage.kind === kind)?.state;
  if (stateOf('transcription') === 'failed' || stateOf('text') === 'failed') return 'failed';
  if (kept.every((stage) => stage.state === 'pending')) return 'pending';
  if (kept.some((stage) => stage.state === 'pending' || stage.state === 'running')) return 'running';
  if (kept.every((stage) => stage.state === 'ready')) return 'ready';
  return stateOf('text') === 'ready' ? 'partial' : 'failed';
}

/**
 * Réconcilie la mémoire locale avec ce que le serveur sert. Une version de texte
 * différente l'emporte toujours si elle vient du serveur ; à version égale, un
 * état conclu ne redevient jamais « en cours » sauf demande plus récente ; sinon
 * le plus récent gagne.
 */
export function reconcileTranslationRequest(
  local: TranslationRequest,
  served: TranslationRequest | null,
): TranslationRequest {
  if (served === null) return local;
  if (served.contentVersion !== local.contentVersion) return served;
  const isRetry = Date.parse(served.requestedAt) > Date.parse(local.requestedAt);
  if (isTranslationRequestSettled(local.state) && !isTranslationRequestSettled(served.state) && !isRetry) return local;
  return Date.parse(served.updatedAt) >= Date.parse(local.updatedAt) ? served : local;
}

export function expireSilentTranslationRequest(request: TranslationRequest, now: number): TranslationRequest {
  if (isTranslationRequestSettled(request.state)) return request;
  if (now - Date.parse(request.updatedAt) <= TRANSLATION_REQUEST_MAX_SILENCE_MS) return request;
  const stages = request.stages.map((stage) =>
    stage.state === 'pending' || stage.state === 'running'
      ? { kind: stage.kind, state: 'failed' as const, failure: 'timeout' as const }
      : stage,
  );
  return {
    ...request,
    stages,
    state: translationRequestState(stages),
    failure: 'timeout',
    updatedAt: new Date(now).toISOString(),
  };
}

export type TranslationAnnouncement = {
  readonly tone: 'success' | 'warning' | 'error';
  readonly opens: 'content' | 'sheet';
  readonly failure: TranslationFailureCode | null;
};

/**
 * Ce que la pilule dit d'une demande conclue, ou `null`. Muette pour une
 * traduction automatique, pour un état qui change déjà sous les yeux du lecteur,
 * pour un contenu protégé, et pour ce qui a déjà été annoncé.
 */
export function translationAnnouncement(input: {
  readonly state: TranslationRequestState;
  readonly failure: TranslationFailureCode | null;
  readonly isAutomatic: boolean;
  readonly isVisible: boolean;
  readonly isProtected: boolean;
  readonly wasAnnounced: boolean;
}): TranslationAnnouncement | null {
  if (input.isAutomatic || input.isVisible || input.isProtected || input.wasAnnounced) return null;
  if (input.state === 'ready') return { tone: 'success', opens: 'content', failure: null };
  if (input.state === 'partial') return { tone: 'warning', opens: 'content', failure: input.failure };
  if (input.state === 'failed') return { tone: 'error', opens: 'sheet', failure: input.failure };
  return null;
}
