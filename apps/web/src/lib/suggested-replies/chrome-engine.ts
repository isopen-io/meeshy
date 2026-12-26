import type { SuggestedReplyCandidate, SuggestedReplyContext } from '@meeshy/shared/types/suggested-replies';
import {
  SUGGESTED_REPLIES_JSON_SCHEMA,
  parseSuggestedRepliesResponse,
  suggestedRepliesInstructions,
  suggestedRepliesPrompt,
} from '@meeshy/shared/utils/suggested-replies/index';

import type { SuggestedReplyEngine } from './engine';

/**
 * LE MOTEUR CHROME (#22922) — l'API Prompt (`LanguageModel`) du navigateur, sur un
 * modèle DÉJÀ présent sur l'appareil.
 *
 * - **Rien ne se télécharge depuis le composer** : seule `availability() === 'available'`
 *   ouvre une session ; `downloadable` et `downloading` rendent rien, comme le détecteur
 *   de langue (`lib/send/language-detector.ts`).
 * - **Google Chrome seulement** : un autre navigateur peut exposer la même API devant un
 *   modèle distant, et la règle est « modèle local uniquement ». Une marque absente ou
 *   inconnue ferme le moteur.
 * - **Une inférence à la fois**, et la session est détruite à chaque fin, en erreur aussi.
 */
export const CHROME_SUGGESTED_REPLY_LANGUAGES: readonly string[] = ['en', 'es', 'ja', 'de', 'fr'];

const LOCAL_BRAND = 'Google Chrome';
/** Les instructions sont écrites en anglais : l'entrée l'annonce à côté de la langue de la conversation. */
const INSTRUCTIONS_LANGUAGE = 'en';

type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';
type Expected = { readonly type: 'text'; readonly languages: readonly string[] };
type Expectations = { readonly expectedInputs: readonly Expected[]; readonly expectedOutputs: readonly Expected[] };

type LanguageModelSession = {
  readonly prompt: (input: string, options: { readonly responseConstraint: unknown; readonly signal: AbortSignal }) => Promise<string>;
  readonly destroy: () => void;
};

export type LanguageModelApi = {
  readonly availability: (options: Expectations) => Promise<Availability>;
  readonly create: (
    options: Expectations & {
      readonly initialPrompts: readonly { readonly role: 'system'; readonly content: string }[];
      readonly signal: AbortSignal;
    },
  ) => Promise<LanguageModelSession>;
};

type Brand = { readonly brand: string };

const browserApi = (): LanguageModelApi | null =>
  (globalThis as { readonly LanguageModel?: LanguageModelApi }).LanguageModel ?? null;

const browserBrands = (): readonly string[] => {
  const data = (globalThis.navigator as { readonly userAgentData?: { readonly brands?: readonly Brand[] } } | undefined)?.userAgentData;
  return (data?.brands ?? []).map((entry) => entry.brand);
};

export function chromeSuggestedReplyEngine(
  deps: { readonly api?: () => LanguageModelApi | null; readonly brands?: () => readonly string[] } = {},
): SuggestedReplyEngine {
  const apiOf = deps.api ?? browserApi;
  const brandsOf = deps.brands ?? browserBrands;
  let tail: Promise<unknown> = Promise.resolve();

  const infer = async (context: SuggestedReplyContext, language: string, signal: AbortSignal): Promise<readonly SuggestedReplyCandidate[]> => {
    const api = apiOf();
    if (signal.aborted || api === null || !CHROME_SUGGESTED_REPLY_LANGUAGES.includes(language)) return [];
    if (!brandsOf().includes(LOCAL_BRAND)) return [];
    const expectations: Expectations = {
      expectedInputs: [{ type: 'text', languages: [...new Set([INSTRUCTIONS_LANGUAGE, language])] }],
      expectedOutputs: [{ type: 'text', languages: [language] }],
    };
    let session: LanguageModelSession | null = null;
    try {
      if ((await api.availability(expectations)) !== 'available' || signal.aborted) return [];
      session = await api.create({ ...expectations, initialPrompts: [{ role: 'system', content: suggestedRepliesInstructions(language) }], signal });
      const raw = await session.prompt(suggestedRepliesPrompt(context, language), { responseConstraint: SUGGESTED_REPLIES_JSON_SCHEMA, signal });
      return parseSuggestedRepliesResponse(raw);
    } catch {
      return [];
    } finally {
      session?.destroy();
    }
  };

  return {
    id: 'chrome-prompt-api',
    generate: (context, replyLanguage, signal) => {
      const run = tail.then(() => infer(context, replyLanguage, signal)).catch((): readonly SuggestedReplyCandidate[] => []);
      tail = run;
      return run;
    },
  };
}
