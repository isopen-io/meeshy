import type { TranslationFailureCode, TranslationRequest, TranslationStageKind } from '../types/translation-request.js';
import { isSameLanguage, normalizeLanguageForDedup } from './language-normalize.js';
import { translationDisplayMode, type AccountTranslationDisplay, type ConversationTranslationDisplay } from './translation-display.js';
import { translationPrivacyNote, type TranslationEngineDecision, type TranslationEngineRefusal, type TranslationPrivacyNote } from './translation-engine.js';

/**
 * CE QUE MONTRE LA FEUILLE DE TRADUCTION (K58, #26313) — la même pour un message,
 * un vocal, un post, un commentaire et une story. Cette loi range les langues et
 * dit ce que chaque rangée permet ; elle ne traduit aucun libellé et ne porte
 * aucun texte du contenu. Miroirs : `MeeshyTranslationSheetLaw` (iOS, Android).
 *
 * Une langue n'a qu'UNE rangée. Une rangée qui ne peut rien faire n'existe pas :
 * sans moteur possible, seules les versions déjà là se choisissent.
 */
export type TranslationSheetRowState = 'original' | 'available' | 'running' | 'failed' | 'offered';

export type TranslationSheetRow = {
  readonly language: string;
  readonly state: TranslationSheetRowState;
  readonly isDisplayed: boolean;
  /** 0..1 quand le moteur le mesure ; `null` en cours = indéterminé. */
  readonly progress: number | null;
  /** L'étape en cours, pour la nommer (« Transcription », « Voix »). */
  readonly stage: TranslationStageKind | null;
  readonly failure: TranslationFailureCode | null;
  /** « Réessayer » : la demande a échoué, en tout ou en partie, et peut repartir. */
  readonly canRetry: boolean;
};

export type TranslationTranscriptState = 'none' | 'absent' | 'running' | 'ready' | 'failed';

/**
 * CE QUE L'HÔTE REMET POUR LA RANGÉE DE RÉGLAGE (#26428). La portée est dite par
 * l'hôte, jamais déduite du genre de contenu : une légende, un vocal ou une
 * transcription vivent dans une conversation comme sous un post. Les réglages
 * sont remis tels que relus ; `translationDisplayMode` dit ce qu'ils valent.
 * `hasAccount` : une session anonyme n'a personne pour tenir un réglage.
 */
export type TranslationSheetSettingContext =
  | { readonly scope: 'conversation'; readonly hasAccount: boolean; readonly conversationDisplay?: unknown; readonly accountDisplay?: unknown }
  | { readonly scope: 'account'; readonly hasAccount: boolean; readonly accountDisplay?: unknown };

/**
 * LA RANGÉE DE RÉGLAGE, en tête de la feuille : « Toujours traduire cette
 * conversation » sous un contenu d'une conversation, « Traduire automatiquement
 * en français » sous un post, un commentaire, un réel ou une story.
 *
 * `isOn` : le mode d'avant le contenu est `translated` ; `rules` est éteint.
 * `writes` : ce que l'interrupteur écrit, pour qu'aucun hôte ne le décide. Sous
 * une conversation, `inherit` chaque fois que le compte donne déjà l'état voulu ;
 * sur le compte, toujours un choix explicite, qui gagne sur les règles du serveur.
 * `language` : celle de l'interface, que la rangée du compte nomme.
 */
export type TranslationSheetSetting =
  | { readonly scope: 'conversation'; readonly isOn: boolean; readonly writes: ConversationTranslationDisplay }
  | { readonly scope: 'account'; readonly isOn: boolean; readonly language: string; readonly writes: AccountTranslationDisplay };

export type TranslationSheetInput = {
  readonly originalLanguage: string | null;
  /** La langue affichée ; `null` = l'original. */
  readonly displayedLanguage: string | null;
  readonly availableLanguages: readonly string[];
  /** Les demandes de CE contenu, dans sa version courante. */
  readonly requests: readonly Pick<TranslationRequest, 'targetLanguage' | 'state' | 'stages' | 'failure'>[];
  readonly interfaceLanguage: string;
  readonly profileLanguages: readonly string[];
  /** Les langues que le moteur sait servir, dans l'ordre d'affichage. */
  readonly supportedLanguages: readonly string[];
  /** Ce que la loi du moteur rend pour une langue PAS ENCORE disponible. */
  readonly engine: TranslationEngineDecision;
  /** `none` : le contenu n'a pas de voix. */
  readonly transcript: TranslationTranscriptState;
  /** Absent : l'hôte ne porte pas encore la rangée de réglage, et la feuille est celle d'avant. */
  readonly setting?: TranslationSheetSettingContext | null;
};

export type TranslationSheet = {
  /** `null` : rien à régler d'ici (hôte sans contexte, session anonyme, interrupteur sans effet). */
  readonly setting: TranslationSheetSetting | null;
  readonly original: TranslationSheetRow | null;
  readonly available: readonly TranslationSheetRow[];
  readonly running: readonly TranslationSheetRow[];
  /** Les échecs, puis la langue de l'interface, celles du profil : visibles d'emblée. */
  readonly suggested: readonly TranslationSheetRow[];
  /** Le reste, sous la recherche. */
  readonly others: readonly TranslationSheetRow[];
  readonly privacy: TranslationPrivacyNote | null;
  readonly refusal: TranslationEngineRefusal | null;
  readonly canTranscribe: boolean;
  readonly canReport: boolean;
};

/** Refaire la même demande ne peut rien changer à ces refus. */
const FINAL_FAILURES: ReadonlySet<TranslationFailureCode> = new Set(['unsupported-pair', 'not-allowed', 'content-gone']);

const row = (language: string, state: TranslationSheetRowState, extra: Partial<TranslationSheetRow> = {}): TranslationSheetRow => ({
  language,
  state,
  isDisplayed: false,
  progress: null,
  stage: null,
  failure: null,
  canRetry: false,
  ...extra,
});

const distinct = (languages: readonly string[], taken: ReadonlySet<string>): readonly string[] => {
  const seen = new Set(taken);
  return languages.filter((language) => {
    const key = normalizeLanguageForDedup(language);
    if (key === '' || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const translatesByDefault = (displays: { readonly conversationDisplay?: unknown; readonly accountDisplay?: unknown }): boolean =>
  translationDisplayMode(displays).mode === 'translated';

/** Chiffré de bout en bout, sans appareil capable : rien ne traduira ici, quel que soit le réglage. */
const translatesNothingHere = (engine: TranslationEngineDecision): boolean => engine.use === 'none' && engine.reason === 'encrypted';

/**
 * Pas de rangée sans compte pour tenir le réglage, ni quand l'interrupteur
 * n'aurait aucun effet. Une rangée ALLUMÉE reste toujours, pour qu'on puisse
 * l'éteindre ; être hors ligne ne la retire pas ; celle du compte agit ailleurs
 * que sur ce contenu, et reste.
 */
function resolveSheetSetting(input: TranslationSheetInput): TranslationSheetSetting | null {
  const context = input.setting ?? null;
  if (context === null || !context.hasAccount) return null;

  const inherited = translatesByDefault({ accountDisplay: context.accountDisplay });
  if (context.scope === 'account') {
    return { scope: 'account', isOn: inherited, language: input.interfaceLanguage, writes: inherited ? 'original' : 'translated' };
  }

  const isOn = translatesByDefault(context);
  if (!isOn && translatesNothingHere(input.engine)) return null;
  const explicit = isOn ? 'original' : 'translated';
  return { scope: 'conversation', isOn, writes: inherited === isOn ? explicit : 'inherit' };
}

export function resolveTranslationSheet(input: TranslationSheetInput): TranslationSheet {
  const { originalLanguage, displayedLanguage, engine } = input;
  const mayRequest = engine.use === 'device' || engine.use === 'meeshy';
  const keysOf = (languages: readonly string[]) => new Set(languages.map(normalizeLanguageForDedup));
  const originalKeys = keysOf(originalLanguage === null ? [] : [originalLanguage]);
  const requestFor = (language: string) => input.requests.find((request) => isSameLanguage(request.targetLanguage, language));
  const failureOf = (request: TranslationSheetInput['requests'][number]) => ({
    failure: request.failure,
    canRetry: mayRequest && (request.failure === null || !FINAL_FAILURES.has(request.failure)),
  });

  const available = distinct(input.availableLanguages, originalKeys).map((language) => {
    const request = requestFor(language);
    return row(language, 'available', {
      isDisplayed: isSameLanguage(language, displayedLanguage),
      ...(request?.state === 'partial' ? failureOf(request) : {}),
    });
  });
  const settledKeys = new Set([...originalKeys, ...keysOf(available.map((entry) => entry.language))]);

  const isRunning = (state: TranslationRequest['state']) => state === 'pending' || state === 'running';
  const running = distinct(
    input.requests.filter((request) => isRunning(request.state)).map((request) => request.targetLanguage),
    settledKeys,
  ).map((language) => {
    const stage = requestFor(language)?.stages.find((entry) => entry.state === 'running') ?? null;
    return row(language, 'running', { progress: stage?.progress ?? null, stage: stage?.kind ?? null });
  });
  const runningKeys = new Set([...settledKeys, ...keysOf(running.map((entry) => entry.language))]);

  const failed = distinct(
    input.requests.filter((request) => request.state === 'failed').map((request) => request.targetLanguage),
    runningKeys,
  ).map((language) => {
    const request = requestFor(language);
    return row(language, 'failed', request === undefined ? {} : failureOf(request));
  });
  const failedKeys = new Set([...runningKeys, ...keysOf(failed.map((entry) => entry.language))]);

  const supported = keysOf(input.supportedLanguages);
  const offerable = (languages: readonly string[], taken: ReadonlySet<string>) =>
    mayRequest ? distinct(languages, taken).filter((language) => supported.has(normalizeLanguageForDedup(language))) : [];
  const preferred = offerable([input.interfaceLanguage, ...input.profileLanguages], failedKeys);
  const others = offerable(input.supportedLanguages, new Set([...failedKeys, ...keysOf(preferred)]));

  const showsTranslation = available.some((entry) => entry.isDisplayed);
  return {
    setting: resolveSheetSetting(input),
    original: originalLanguage === null && available.length === 0 ? null : row(originalLanguage ?? '', 'original', { isDisplayed: !showsTranslation }),
    available,
    running,
    suggested: [...failed, ...preferred.map((language) => row(language, 'offered'))],
    others: others.map((language) => row(language, 'offered')),
    privacy: mayRequest ? translationPrivacyNote(engine.use === 'device' ? 'device' : 'meeshy') : null,
    refusal: engine.use === 'none' ? engine.reason : null,
    canTranscribe: mayRequest && (input.transcript === 'absent' || input.transcript === 'failed'),
    canReport: showsTranslation,
  };
}
