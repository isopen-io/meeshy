import { createHash } from 'node:crypto';
import { resolvePrismTranslation } from '@meeshy/shared/utils/conversation-helpers';
import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { isServerTranslatableLanguage } from '@meeshy/shared/utils/server-translatable-language';
import { measureContentLanguage } from '../../utils/content-language';

/**
 * La bio d'une fiche dans le Prisme du lecteur (#19395).
 *
 * Les traductions sont rangées sur l'utilisateur (`User.bioTranslations`, une entrée par
 * langue) et chacune porte le HACHAGE de la bio qu'elle traduit : une traduction ne se sert
 * que si ce hachage est celui de la bio d'AUJOURD'HUI. L'invalidation n'est donc portée par
 * aucune route d'écriture — l'écriture par l'administration, l'import ou un futur chemin
 * ne peuvent pas laisser servir le texte d'une bio disparue.
 *
 * La descente est celle du Prisme (`resolvePrismTranslation`) : `null` ⇒ l'original, jamais
 * « la première traduction rangée ».
 */

export type BioColumns = {
  readonly bio?: string | null;
  readonly bioLanguage?: string | null;
  readonly bioTranslations?: unknown;
  readonly deactivatedAt?: Date | null;
};

export type ServedBio =
  | Record<string, never>
  | {
      readonly bioLanguage: string | null;
      readonly bioTranslation: { readonly language: string; readonly text: string } | null;
    };

/**
 * Ce qu'écrit TOUT chemin qui pose une bio (profil, administration) : sa langue, détectée
 * sur le texte écrit, et l'abandon des traductions de l'ancienne. Le hachage protège déjà la
 * traduction servie ; la LANGUE, elle, n'a pas de hachage — une langue périmée étiquetterait
 * « Traduit du français » une bio anglaise et l'enverrait au translator comme du français.
 */
export const bioWrittenFields = (bio: string): { readonly bioLanguage: string | null; readonly bioTranslations: null } => ({
  bioLanguage: bio.trim() === '' ? null : measureContentLanguage(bio),
  bioTranslations: null,
});

export const bioSourceHash = (bio: string): string =>
  createHash('sha1').update(bio.trim()).digest('hex').slice(0, 12);

/** Une bio ne se traduit ni ne s'étiquette quand la fiche est fermée ou la bio vide. */
const bioOuverte = (row: BioColumns): row is BioColumns & { readonly bio: string } =>
  !row.deactivatedAt && typeof row.bio === 'string' && row.bio.trim() !== '';

/** La langue d'origine : celle détectée à l'écriture, sinon la détection sur la bio (ligne ancienne). */
export function bioOriginalLanguage(row: BioColumns & { readonly bio: string }): string | null {
  return row.bioLanguage?.trim() ? row.bioLanguage : measureContentLanguage(row.bio);
}

/** `langue → texte` des seules traductions de CETTE bio. */
function currentTexts(row: BioColumns & { readonly bio: string }): Record<string, string> {
  const stored = row.bioTranslations;
  if (!stored || typeof stored !== 'object') return {};
  const hash = bioSourceHash(row.bio);
  return Object.fromEntries(
    Object.entries(stored as Record<string, unknown>).flatMap(([language, value]) => {
      const entry = value as { text?: unknown; sourceHash?: unknown } | null;
      return entry && entry.sourceHash === hash && typeof entry.text === 'string' && entry.text.trim() !== ''
        ? [[language, entry.text]]
        : [];
    }),
  );
}

export function servedBioFields(row: BioColumns, readerLanguages: readonly string[]): ServedBio {
  if (!bioOuverte(row)) return {};
  const bioLanguage = bioOriginalLanguage(row);
  const translation = resolvePrismTranslation({
    translations: currentTexts(row),
    originalLanguage: bioLanguage,
    preferredLanguages: readerLanguages,
  });
  return {
    bioLanguage,
    bioTranslation: translation ? { language: translation.language, text: translation.text } : null,
  };
}

/**
 * Ce qu'il reste à demander au translator pour que la descente de CE lecteur serve une
 * traduction : les langues de son prisme situées AVANT le premier rang déjà servi (une
 * traduction rangée, ou la langue d'origine elle-même). `null` quand rien n'est à demander.
 */
export function bioTargetsToRequest(
  row: BioColumns,
  readerLanguages: readonly string[],
): { readonly source: string; readonly targets: readonly string[] } | null {
  if (!bioOuverte(row)) return null;
  const source = bioOriginalLanguage(row);
  if (!source) return null;
  const canonicalSource = normalizeLanguageForDedup(source);
  if (!isServerTranslatableLanguage(canonicalSource)) return null;
  const stored = new Set(Object.keys(currentTexts(row)).map(normalizeLanguageForDedup));

  const targets: string[] = [];
  for (const language of readerLanguages.map(normalizeLanguageForDedup)) {
    if (language === canonicalSource || stored.has(language)) break;
    if (isServerTranslatableLanguage(language)) targets.push(language);
  }
  return targets.length > 0 ? { source, targets } : null;
}
