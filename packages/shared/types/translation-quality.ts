import { z } from 'zod';
import { normalizeLanguageForDedup } from '../utils/language-normalize.js';
import { isSupportedLanguage } from '../utils/languages.js';
import {
  TRANSLATABLE_CONTENT_KINDS,
  TRANSLATION_ENGINES,
  type TranslatableContentKind,
  type TranslationEngine,
} from '../utils/translation-display.js';

/**
 * LA QUALITÉ, MESURÉE SANS CONTENU (#26319) — par paire de langues, moteur et type
 * de contenu. Rien ici ne dit QUI, QUEL contenu, ni QUEL texte : c'est ce qui permet
 * de suivre une paire sans lire personne.
 *
 * Trois signaux viennent des apps, sur un geste de la personne : la traduction est
 * incorrecte, elle a été affichée, l'original a été rappelé. Un contenu chiffré de
 * bout en bout ou protégé n'en envoie aucun.
 */
export const TRANSLATION_QUALITY_SIGNALS = ['incorrect', 'shown', 'returned'] as const;
export type TranslationQualitySignal = (typeof TRANSLATION_QUALITY_SIGNALS)[number];

/** La langue d'un contenu dont l'auteur ne l'a pas dite. */
export const UNKNOWN_SOURCE_LANGUAGE = 'und';

const SupportedLanguageSchema = z.string().trim().max(16).transform(normalizeLanguageForDedup).refine(isSupportedLanguage, 'Unsupported language');

export const TranslationQualityReportSchema = z
  .object({
    signal: z.enum(TRANSLATION_QUALITY_SIGNALS),
    sourceLanguage: SupportedLanguageSchema.nullish(),
    targetLanguage: SupportedLanguageSchema,
    engine: z.enum(TRANSLATION_ENGINES),
    kind: z.enum(TRANSLATABLE_CONTENT_KINDS),
  })
  .strict();
export type TranslationQualityReport = z.infer<typeof TranslationQualityReportSchema>;

/** Les délais se rangent en tranches : une moyenne cacherait les attentes longues. */
export const TRANSLATION_DELAY_BUCKETS = [
  { field: 'within1s', upToMs: 1_000 },
  { field: 'within3s', upToMs: 3_000 },
  { field: 'within10s', upToMs: 10_000 },
  { field: 'within30s', upToMs: 30_000 },
  { field: 'within60s', upToMs: 60_000 },
  { field: 'over60s', upToMs: Number.POSITIVE_INFINITY },
] as const;
export type TranslationDelayBucket = (typeof TRANSLATION_DELAY_BUCKETS)[number]['field'];

export const translationDelayBucket = (delayMs: number): TranslationDelayBucket =>
  TRANSLATION_DELAY_BUCKETS.find(({ upToMs }) => delayMs <= upToMs)?.field ?? 'over60s';

export const TRANSLATION_PAIR_COUNTERS = [
  'requested',
  'ready',
  'partial',
  'failed',
  ...TRANSLATION_DELAY_BUCKETS.map(({ field }) => field),
  ...TRANSLATION_QUALITY_SIGNALS,
] as const;
export type TranslationPairCounter = (typeof TRANSLATION_PAIR_COUNTERS)[number];

export type TranslationPair = {
  readonly sourceLanguage: string;
  readonly targetLanguage: string;
  readonly engine: TranslationEngine;
  readonly kind: TranslatableContentKind;
};
export type TranslationPairQuality = TranslationPair & Readonly<Record<TranslationPairCounter, number>>;
