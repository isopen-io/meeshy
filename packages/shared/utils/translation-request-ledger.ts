import type { TranslationFailureCode, TranslationRequest, TranslationStage, TranslationTarget } from '../types/translation-request.js';
import { normalizeLanguageForDedup } from './language-normalize.js';
import type { TranslationEngine } from './translation-display.js';
import { expireSilentTranslationRequest, isTranslationRequestSettled, reconcileTranslationRequest } from './translation-request.js';

/**
 * LE REGISTRE DES DEMANDES DE CET APPAREIL (#26314, #26433) — ce que devient
 * chaque demande : posée, partie, conclue, annoncée, expirée. Une VALEUR, et des
 * règles qui en rendent une autre. Le client la range par compte, l'efface à la
 * déconnexion et parle au serveur. Aucun texte n'y entre.
 *
 * Miroirs : Swift et Kotlin `TranslationRequestLedger` ; vecteurs communs
 * `fixtures/reading-modes/translation-request-ledger.vectors.json`.
 */
export type TranslationPlace =
  | { readonly kind: 'message'; readonly conversationId: string; readonly messageId: string }
  | { readonly kind: 'post'; readonly postId: string; readonly commentId?: string }
  | { readonly kind: 'story'; readonly storyId: string; readonly commentId?: string };

export type TranslationEntry = {
  readonly request: TranslationRequest;
  /** Où le contenu se lit ; `null` quand la demande vient d'un autre appareil. */
  readonly place: TranslationPlace | null;
  readonly isAnnounced: boolean;
  /** Le serveur ne l'a pas encore, et peut la recevoir : elle repart au prochain retour. */
  readonly isUnsent: boolean;
};

export type TranslationEntries = Readonly<Record<string, TranslationEntry>>;

export const MAX_TRANSLATION_ENTRIES = 200;

/** La version d'une demande que le serveur n'a pas encore vue. */
const LOCAL_VERSION = 'local';

export const translationEntryKey = (target: TranslationTarget, language: string): string =>
  [target.kind, target.id, target.part ?? '', normalizeLanguageForDedup(language)].join('|');

/** Le registre de ces entrées, borné aux plus récentes. */
export const translationLedgerOf = (entries: readonly TranslationEntry[]): TranslationEntries =>
  Object.fromEntries(
    [...entries]
      .sort((a, b) => Date.parse(b.request.updatedAt) - Date.parse(a.request.updatedAt))
      .slice(0, MAX_TRANSLATION_ENTRIES)
      .map((entry) => [translationEntryKey(entry.request.target, entry.request.targetLanguage), entry]),
  );

const put = (entries: TranslationEntries, entry: TranslationEntry): TranslationEntries =>
  translationLedgerOf(Object.values({ ...entries, [translationEntryKey(entry.request.target, entry.request.targetLanguage)]: entry }));

export function beginTranslationRequest(
  entries: TranslationEntries,
  input: {
    readonly target: TranslationTarget;
    readonly language: string;
    readonly place: TranslationPlace | null;
    readonly engine: TranslationEngine;
    /** Le contenu a le droit de quitter l'appareil. */
    readonly mayReachServer: boolean;
    readonly now: number;
  },
): TranslationEntries {
  const at = new Date(input.now).toISOString();
  return put(entries, {
    request: {
      target: input.target,
      sourceLanguage: null,
      targetLanguage: input.language,
      contentVersion: LOCAL_VERSION,
      engine: input.engine,
      stages: [{ kind: 'text', state: 'pending' }],
      state: 'pending',
      failure: null,
      requestedAt: at,
      updatedAt: at,
    },
    place: input.place,
    isAnnounced: false,
    isUnsent: input.mayReachServer,
  });
}

/**
 * Ce que le serveur dit d'une demande. Une demande déjà conclue que cet appareil
 * n'a jamais vue a été annoncée ailleurs : elle entre muette.
 */
export function receiveTranslationRequest(entries: TranslationEntries, served: TranslationRequest): TranslationEntries {
  const known = entries[translationEntryKey(served.target, served.targetLanguage)];
  if (known === undefined) return put(entries, { request: served, place: null, isAnnounced: isTranslationRequestSettled(served.state), isUnsent: false });
  const request = known.request.contentVersion === LOCAL_VERSION ? served : reconcileTranslationRequest(known.request, served);
  return put(entries, { ...known, request, isUnsent: false });
}

const settledStage = (stage: TranslationStage, failure: TranslationFailureCode | null): TranslationStage => {
  if (stage.state === 'ready' || stage.state === 'skipped') return stage;
  return failure === null ? { kind: stage.kind, state: 'ready' } : { kind: stage.kind, state: 'failed', failure };
};

/** L'appareil conclut lui-même ; `failure` nul : prête. Une demande conclue ne se conclut pas deux fois. */
export function settleTranslationRequest(entries: TranslationEntries, key: string, failure: TranslationFailureCode | null, now: number): TranslationEntries {
  const entry = entries[key];
  if (entry === undefined || isTranslationRequestSettled(entry.request.state)) return entries;
  return put(entries, {
    ...entry,
    isUnsent: false,
    request: {
      ...entry.request,
      state: failure === null ? 'ready' : 'failed',
      failure,
      stages: entry.request.stages.map((stage) => settledStage(stage, failure)),
      updatedAt: new Date(now).toISOString(),
    },
  });
}

export function announceTranslationRequest(entries: TranslationEntries, key: string): TranslationEntries {
  const entry = entries[key];
  return entry === undefined || entry.isAnnounced ? entries : put(entries, { ...entry, isAnnounced: true });
}

/** Une demande sans nouvelle depuis trop longtemps a échoué ; l'écran ne tourne pas sans fin. */
export function expireTranslationRequests(entries: TranslationEntries, now: number): TranslationEntries {
  const known = Object.values(entries);
  const next = known.map((entry) => {
    const request = expireSilentTranslationRequest(entry.request, now);
    return request === entry.request ? entry : { ...entry, request, isUnsent: false };
  });
  return next.every((entry, index) => entry === known[index]) ? entries : translationLedgerOf(next);
}

/** Gardée sur l'appareil et à servir par Meeshy : elle repart au retour du réseau ou de l'app. */
export const isTranslationRequestToSend = ({ request, isUnsent }: TranslationEntry): boolean => isUnsent && request.engine === 'meeshy';

/** Conclue, et pas encore dite à la personne. */
export const isTranslationEndToAnnounce = ({ request, isAnnounced }: TranslationEntry): boolean => !isAnnounced && isTranslationRequestSettled(request.state);

/** Le contenu où cette demande se lit : un vocal répond de son message, un commentaire de lui-même. */
export const translationContentId = ({ request, place }: TranslationEntry): string => {
  if (place === null) return request.target.id;
  if (place.kind === 'message') return place.messageId;
  return place.commentId ?? (place.kind === 'post' ? place.postId : place.storyId);
};

/**
 * Les demandes d'un contenu, dans sa version courante. Le registre ne range pas
 * la version du texte : une demande d'avant la dernière modification ne dit plus
 * rien de ce qu'on lit.
 */
export const translationEntriesForContent = (
  entries: TranslationEntries,
  content: { readonly id: string; readonly editedAt?: string | number | Date | null | undefined },
): readonly TranslationEntry[] => {
  const since = content.editedAt == null ? -Infinity : new Date(content.editedAt).getTime();
  return Object.values(entries).filter((entry) => translationContentId(entry) === content.id && Date.parse(entry.request.requestedAt) >= since);
};

const SERVER_FAILURES: Readonly<Record<string, TranslationFailureCode>> = {
  TRANSLATION_GONE: 'content-gone',
  TRANSLATION_PROTECTED: 'not-allowed',
  TRANSLATION_ENCRYPTED: 'not-allowed',
  TRANSLATION_REQUESTER_CONSENT_REQUIRED: 'consent-required',
  TRANSLATION_NOTHING_TO_TRANSLATE: 'unsupported-pair',
  TRANSLATION_UNSUPPORTED_TARGET: 'unsupported-pair',
  TRANSLATION_UNSUPPORTED_PAIR: 'unsupported-pair',
};

/** Le refus du serveur, par son code ; un code inconnu ou absent se lit comme une panne. */
export const translationFailureOfServerCode = (code: string | null | undefined): TranslationFailureCode => SERVER_FAILURES[code ?? ''] ?? 'unavailable';
