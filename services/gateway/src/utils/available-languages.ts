/**
 * LES LANGUES DISPONIBLES D'UN CONTENU, SANS LEURS TEXTES (C17, #26684).
 *
 * `?languages=` retire de la fenêtre les textes que le lecteur n'a pas demandés.
 * Sans rien d'autre, l'explorateur de langues ne saurait plus qu'ils existent :
 * la route sert donc, au seul lecteur qui filtre, les codes qu'il peut demander
 * à l'unité. Un code n'est dit que si son texte serait SERVI sans le filtre —
 * même prédicat que la projection des textes, donc rien de plus ne se dit d'un
 * contenu protégé ou encore chiffré.
 *
 * Les codes sont ceux STOCKÉS (ceux de `translations[].targetLanguage`), triés,
 * sans la langue d'origine.
 */
import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';

type Entry = Readonly<Record<string, unknown>>;

const isEntry = (value: unknown): value is Entry =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasText = (value: unknown): boolean => typeof value === 'string' && value.length > 0;

function languagesWhere(map: unknown, originalLanguage: string | null | undefined, usable: (entry: Entry) => boolean): string[] {
  if (!isEntry(map)) return [];
  const original = originalLanguage ? normalizeLanguageForDedup(originalLanguage) : null;
  return Object.entries(map)
    .filter(([language, entry]) => isEntry(entry) && usable(entry) && normalizeLanguageForDedup(language) !== original)
    .map(([language]) => language)
    .sort();
}

/** `Message.translations` : une entrée sans texte, ou encore chiffrée, n'est pas une traduction (`transformTranslationsToArray`). */
export const availableTextLanguages = (map: unknown, originalLanguage: string | null | undefined): string[] =>
  languagesWhere(map, originalLanguage, (entry) => hasText(entry.text) && entry.isEncrypted !== true);

/** `MessageAttachment.translations` : une piste retirée, ou sans texte ni fichier, n'est pas disponible. */
export const availableTrackLanguages = (map: unknown, originalLanguage: string | null | undefined): string[] =>
  languagesWhere(map, originalLanguage, (entry) => !entry.deletedAt && (hasText(entry.transcription) || hasText(entry.url)));
