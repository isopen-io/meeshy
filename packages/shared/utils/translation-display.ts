import type { TranslationRequest, TranslationStageKind } from '../types/translation-request.js';
import { resolvePrismTranslation } from './conversation-helpers.js';
import { isSameLanguage, normalizeLanguageForDedup } from './language-normalize.js';
import { isTranslationFailureFinal, isTranslationRequestSettled } from './translation-request.js';

/**
 * LA LOI D'AFFICHAGE (#26311) — quelle version d'un contenu on montre.
 *
 * Étape actuelle du produit : l'ORIGINAL par défaut. Le Prisme reste la cible ;
 * il devient le mode automatique. `resolvePrismTranslation` élit toujours la
 * traduction ; cette loi décide si on a le DROIT de l'élire, et avec quelles
 * langues. Aucun écran ne tranche lui-même.
 *
 * Priorité : choix sur ce contenu, réglage de la conversation, réglage du
 * compte, règles servies par le serveur, original. Un réglage PRÉSENT mais
 * illisible vaut « original » et arrête la descente : un défaut ne se devine pas.
 *
 * Miroirs : Swift `TranslationDisplay`, Kotlin `TranslationDisplay` ; vecteurs
 * communs `fixtures/reading-modes/translation-display.vectors.json`.
 */
export const ACCOUNT_TRANSLATION_DISPLAYS = ['original', 'translated'] as const;
export type AccountTranslationDisplay = (typeof ACCOUNT_TRANSLATION_DISPLAYS)[number];

export const CONVERSATION_TRANSLATION_DISPLAYS = ['inherit', 'original', 'translated'] as const;
export type ConversationTranslationDisplay = (typeof CONVERSATION_TRANSLATION_DISPLAYS)[number];

export const TRANSLATABLE_CONTENT_KINDS = [
  'message',
  'voice',
  'caption',
  'post',
  'comment',
  'story',
  'transcript',
] as const;
export type TranslatableContentKind = (typeof TRANSLATABLE_CONTENT_KINDS)[number];

export const TRANSLATION_ENGINES = ['device', 'meeshy'] as const;
export type TranslationEngine = (typeof TRANSLATION_ENGINES)[number];

/** Une paire passée en automatique par défaut par le serveur. `*` vaut pour tout contenu ou tout moteur. */
export type TranslationDefaultRule = {
  readonly source: string;
  readonly target: string;
  readonly kind: TranslatableContentKind | '*';
  readonly engine: TranslationEngine | '*';
};

export type StoredTranslation = {
  readonly text: string;
  readonly engine?: TranslationEngine | null;
  readonly sourceVersion?: string | null;
};

export type TranslationDisplayChoice =
  | { readonly kind: 'original' }
  | { readonly kind: 'language'; readonly language: string };

export type TranslationDisplayReason = 'choice' | 'conversation' | 'account' | 'server' | 'default';

export type TranslationDisplayInput = {
  readonly choice?: TranslationDisplayChoice | null;
  readonly conversationDisplay?: unknown;
  readonly accountDisplay?: unknown;
  readonly defaultRules?: readonly TranslationDefaultRule[] | null;
  readonly kind: TranslatableContentKind;
  readonly originalLanguage?: string | null;
  readonly contentVersion?: string | null;
  readonly translations?: Readonly<Record<string, StoredTranslation>> | null;
  readonly interfaceLanguage?: string | null;
  readonly readerLanguages: readonly string[];
};

export type TranslationDisplay =
  | {
      readonly version: 'original';
      readonly reason: TranslationDisplayReason;
      /** La langue choisie sur ce contenu, qui n'est pas encore là. */
      readonly awaiting: string | null;
    }
  | {
      readonly version: 'translation';
      readonly reason: TranslationDisplayReason;
      readonly language: string;
      readonly text: string;
    };

type Gate = 'pass' | 'original' | 'translated';

const accountGate = (value: unknown): Gate => {
  if (value === null || value === undefined) return 'pass';
  return value === 'translated' ? 'translated' : 'original';
};

const conversationGate = (value: unknown): Gate =>
  value === 'inherit' ? 'pass' : accountGate(value);

/** Une traduction dont la version est connue ET diffère de celle du texte n'est plus la sienne. */
export const isTranslationCurrent = (
  translation: Pick<StoredTranslation, 'sourceVersion'>,
  contentVersion: string | null | undefined,
): boolean =>
  !translation.sourceVersion || !contentVersion || translation.sourceVersion === contentVersion;

const currentTranslations = (
  translations: Readonly<Record<string, StoredTranslation>> | null | undefined,
  contentVersion: string | null | undefined,
): ReadonlyArray<readonly [string, StoredTranslation]> =>
  Object.entries(translations ?? {}).filter(([, value]) => isTranslationCurrent(value, contentVersion));

const texts = (entries: ReadonlyArray<readonly [string, StoredTranslation]>): Record<string, string> =>
  Object.fromEntries(entries.map(([language, value]) => [language, value.text]));

/** La chaîne du mode automatique : la langue de l'interface d'abord, puis celles du profil. */
export function automaticLanguages(
  interfaceLanguage: string | null | undefined,
  readerLanguages: readonly string[],
): readonly string[] {
  const all = [interfaceLanguage ?? '', ...readerLanguages]
    .filter((language) => language.trim() !== '')
    .map(normalizeLanguageForDedup);
  return [...new Set(all)];
}

/**
 * Le mode où l'on est AVANT de regarder le contenu — ce que lit un appelant qui
 * n'a pas encore ses traductions en main (le serveur qui compose une
 * notification, une liste qui prépare ses lignes). `rules` : ni la conversation
 * ni le compte n'ont tranché, les règles du serveur décident paire par paire.
 */
export function translationDisplayMode(input: {
  readonly conversationDisplay?: unknown;
  readonly accountDisplay?: unknown;
}): { readonly mode: 'original' | 'translated' | 'rules'; readonly reason: TranslationDisplayReason } {
  const conversation = conversationGate(input.conversationDisplay);
  if (conversation !== 'pass') return { mode: conversation, reason: 'conversation' };
  const account = accountGate(input.accountDisplay);
  if (account !== 'pass') return { mode: account, reason: 'account' };
  return { mode: 'rules', reason: 'server' };
}

export function matchesTranslationDefaultRule(
  rules: readonly TranslationDefaultRule[] | null | undefined,
  candidate: {
    readonly source: string | null | undefined;
    readonly target: string;
    readonly kind: TranslatableContentKind;
    readonly engine?: TranslationEngine | null;
  },
): boolean {
  if (!candidate.source) return false;
  const source = normalizeLanguageForDedup(candidate.source);
  const target = normalizeLanguageForDedup(candidate.target);
  const engine = candidate.engine ?? 'meeshy';
  return (rules ?? []).some(
    (rule) =>
      normalizeLanguageForDedup(rule.source) === source &&
      normalizeLanguageForDedup(rule.target) === target &&
      (rule.kind === '*' || rule.kind === candidate.kind) &&
      (rule.engine === '*' || rule.engine === engine),
  );
}

export function resolveTranslationDisplay(input: TranslationDisplayInput): TranslationDisplay {
  const entries = currentTranslations(input.translations, input.contentVersion);
  const elect = (
    preferredLanguages: readonly string[],
    candidates: ReadonlyArray<readonly [string, StoredTranslation]>,
  ) =>
    resolvePrismTranslation({
      translations: texts(candidates),
      originalLanguage: input.originalLanguage ?? null,
      preferredLanguages,
    });

  if (input.choice?.kind === 'original') return { version: 'original', reason: 'choice', awaiting: null };
  if (input.choice?.kind === 'language') {
    const wanted = normalizeLanguageForDedup(input.choice.language);
    if (input.originalLanguage && normalizeLanguageForDedup(input.originalLanguage) === wanted) {
      return { version: 'original', reason: 'choice', awaiting: null };
    }
    const chosen = elect([wanted], entries);
    return chosen
      ? { version: 'translation', reason: 'choice', ...chosen }
      : { version: 'original', reason: 'choice', awaiting: wanted };
  }

  const { mode, reason } = translationDisplayMode(input);
  if (mode === 'original') return { version: 'original', reason, awaiting: null };

  const candidates =
    mode === 'translated'
      ? entries
      : entries.filter(([language, value]) =>
          matchesTranslationDefaultRule(input.defaultRules, {
            source: input.originalLanguage,
            target: language,
            kind: input.kind,
            engine: value.engine ?? null,
          }),
        );
  const served = elect(automaticLanguages(input.interfaceLanguage, input.readerLanguages), candidates);
  if (served) return { version: 'translation', reason, ...served };
  return { version: 'original', reason: mode === 'translated' ? reason : 'default', awaiting: null };
}

export type TranslationActionState = 'ready' | 'request' | 'pending' | 'waiting' | 'failed' | 'unavailable';

export type TranslationAction =
  | { readonly action: 'none' }
  | { readonly action: 'show-original' }
  | {
      readonly action: 'translate';
      readonly language: string;
      readonly state: TranslationActionState;
      /** L'étape qui court, quand la demande la dit. */
      readonly stage?: TranslationStageKind;
      /** 0..1, quand le moteur la mesure. */
      readonly progress?: number;
    };

/** Une demande telle que le registre de l'appareil la garde ; la marque n'en lit jamais le contenu. */
export type RequestedTranslation = {
  readonly request: Pick<TranslationRequest, 'targetLanguage' | 'state' | 'stages' | 'failure' | 'engine'>;
  /** Le serveur ne l'a pas encore, et peut la recevoir. */
  readonly isUnsent: boolean;
};

export type TranslationActionInput = TranslationDisplayInput & {
  readonly canRequest: boolean;
  /**
   * Les demandes de CE contenu, dans sa version courante. Sans elles, la marque
   * ne dit que `ready`, `request` et `pending`.
   */
  readonly requests?: readonly RequestedTranslation[] | null;
  /** Le réseau de l'appareil. Absent : joignable. */
  readonly isOnline?: boolean;
};

type RequestedMark = Pick<Extract<TranslationAction, { readonly action: 'translate' }>, 'state' | 'stage' | 'progress'>;

/** Une langue choisie qui n'est pas encore là, et dont aucune demande ne dit plus. */
const AWAITED: RequestedMark = { state: 'pending' };

/**
 * Entre plusieurs demandes vers la même langue : ce qui court, puis ce qui
 * attend le réseau, l'échec à retenter, l'indisponible.
 */
const REQUESTED_STATES: readonly TranslationActionState[] = ['pending', 'waiting', 'failed', 'unavailable'];

/**
 * Ce qu'une demande fait dire à la marque, ou `null` : conclue sans échec, elle
 * n'ajoute rien et la marque suit le texte. « En attente du réseau » veut les
 * trois : pas partie, à servir par Meeshy, appareil hors ligne. `isUnsent` seul
 * est vrai aussi pendant l'envoi, et pour ce que l'appareil traduit lui-même.
 */
const requestedMark = (
  { request, isUnsent }: RequestedTranslation,
  input: TranslationActionInput,
): RequestedMark | null => {
  if (request.state === 'failed') {
    const isFinal = request.failure !== null && isTranslationFailureFinal(request.failure);
    return { state: input.canRequest && !isFinal ? 'failed' : 'unavailable' };
  }
  if (isTranslationRequestSettled(request.state)) return null;
  if (isUnsent && request.engine === 'meeshy' && input.isOnline === false) return { state: 'waiting' };
  const running = request.stages.find((stage) => stage.state === 'running');
  if (running === undefined) return { state: 'pending' };
  const measured = running.progress === undefined ? {} : { progress: running.progress };
  return { state: 'pending', stage: running.kind, ...measured };
};

const requestedMarkFor = (input: TranslationActionInput, language: string): RequestedMark | null => {
  const marks = (input.requests ?? [])
    .filter(({ request }) => isSameLanguage(request.targetLanguage, language))
    .flatMap((entry) => requestedMark(entry, input) ?? []);
  return REQUESTED_STATES.flatMap((state) => marks.filter((mark) => mark.state === state))[0] ?? null;
};

/**
 * L'action unique posée sous un contenu : « Voir en français », « Voir
 * l'original », ou rien.
 *
 * Rien sur un contenu que le lecteur sait lire, ni quand sa langue est inconnue
 * (la feuille reste au menu), ni quand rien n'est prêt et qu'aucun moteur n'a le
 * droit de traduire. Un lecteur qui vient de demander l'original garde le chemin
 * du retour, même sur une langue qu'il lit.
 *
 * Tant que la version visée n'est pas là, la demande qui la vise dit ce qui se
 * passe (#26426) : elle court (`pending`, avec son étape), elle attend le réseau
 * (`waiting`), elle a échoué et se retente (`failed`), ou elle n'aboutira pas
 * (`unavailable`). Elle se dit même quand plus aucun moteur n'a le droit de
 * demander : ce que la personne a demandé ne disparaît pas sans un mot.
 */
export function translationAction(input: TranslationActionInput): TranslationAction {
  const display = resolveTranslationDisplay(input);
  if (display.version === 'translation') return { action: 'show-original' };
  if (!input.originalLanguage || !input.interfaceLanguage) return { action: 'none' };

  const source = normalizeLanguageForDedup(input.originalLanguage);
  const target = normalizeLanguageForDedup(input.interfaceLanguage);
  if (display.awaiting) {
    const awaited = requestedMarkFor(input, display.awaiting) ?? AWAITED;
    return { action: 'translate', language: display.awaiting, ...awaited };
  }
  if (source === target) return { action: 'none' };

  const reads = automaticLanguages(input.interfaceLanguage, input.readerLanguages);
  if (reads.includes(source) && input.choice?.kind !== 'original') return { action: 'none' };

  const ready = currentTranslations(input.translations, input.contentVersion).some(
    ([language, value]) => normalizeLanguageForDedup(language) === target && value.text.trim() !== '',
  );
  if (ready) return { action: 'translate', language: target, state: 'ready' };
  const requested = requestedMarkFor(input, target);
  if (requested !== null) return { action: 'translate', language: target, ...requested };
  return input.canRequest ? { action: 'translate', language: target, state: 'request' } : { action: 'none' };
}

/** La piste jouée est celle de la langue AFFICHÉE ; sans elle, l'audio original (`null`). */
export function trackLanguageForDisplay(
  display: TranslationDisplay,
  trackLanguages: readonly string[],
): string | null {
  if (display.version === 'original') return null;
  const shown = normalizeLanguageForDedup(display.language);
  return trackLanguages.find((language) => normalizeLanguageForDedup(language) === shown) ?? null;
}
