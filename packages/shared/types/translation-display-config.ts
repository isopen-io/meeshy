import { z } from 'zod';
import { normalizeLanguageForDedup } from '../utils/language-normalize.js';
import { isSupportedLanguage } from '../utils/languages.js';
import {
  TRANSLATABLE_CONTENT_KINDS,
  TRANSLATION_ENGINES,
  type TranslationDefaultRule,
} from '../utils/translation-display.js';

/**
 * Les paires de langues que le serveur fait passer en automatique par défaut
 * (#26312). Écrites par l'administration, lues par les trois apps et par les
 * notifications : une paire se passe ou se retire sans nouvelle version.
 */
export const MAX_TRANSLATION_DEFAULT_RULES = 500;

const LanguageSchema = z
  .string()
  .trim()
  .transform(normalizeLanguageForDedup)
  .refine(isSupportedLanguage, 'Unsupported language');

export const TranslationDefaultRuleSchema = z
  .object({
    source: LanguageSchema,
    target: LanguageSchema,
    kind: z.enum([...TRANSLATABLE_CONTENT_KINDS, '*']),
    engine: z.enum([...TRANSLATION_ENGINES, '*']),
  })
  .strict()
  .refine((rule) => rule.source !== rule.target, 'A language is never translated into itself');

export const TranslationDefaultRulesSchema = z
  .array(TranslationDefaultRuleSchema)
  .max(MAX_TRANSLATION_DEFAULT_RULES);

/**
 * Relit une liste écrite, ou `null` si UNE règle ne se lit pas : une liste à
 * moitié lisible rendrait automatique une partie que personne n'a choisie.
 */
export function parseTranslationDefaultRules(value: unknown): readonly TranslationDefaultRule[] | null {
  const parsed = TranslationDefaultRulesSchema.safeParse(value);
  if (!parsed.success) return null;
  const byKey = new Map(
    parsed.data.map((rule) => [`${rule.source}|${rule.target}|${rule.kind}|${rule.engine}`, rule] as const),
  );
  return [...byKey.values()];
}

export type TranslationDisplayConfigDocument = {
  readonly defaultRules: readonly TranslationDefaultRule[];
  readonly updatedAt: string | null;
};
