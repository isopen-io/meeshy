import { normalizeLanguageCode } from '@meeshy/shared/utils/language-normalize';
import { isSupportedLanguage } from '@meeshy/shared/utils/languages';

/**
 * CE QUE LA LANGUE D'ÉCRITURE COMPTE ET VÉRIFIE (#5828, #26317) — les lettres d'un texte, ses mots, et la garde d'un
 * code. La langue elle-même se décide dans `use-compose-language.ts` : l'interface, ou le choix de l'auteur.
 */
export type DetectedLanguage = { readonly language: string; readonly confidence: number };

/** `LanguageDetection.minAlphaCount` (SDK, `Utilities/LanguageDetection.swift:13-14`) —
 * sous ce nombre de LETTRES (jamais de caractères — chiffres et ponctuation ne
 * comptent pas), une détection n'est jamais consultée. */
export const COMPOSE_MIN_LETTERS = 4;

/** Le dernier repli, quand aucune langue connue ne se lit. */
export const COMPOSE_FALLBACK_LANGUAGE = 'fr';

/**
 * LE SEGMENTEUR, CONSTRUIT UNE FOIS — `letterCount` est appelée jusqu'à trois
 * fois par FRAPPE (la loi, le rang servi, la garde du détecteur). Mesuré
 * (bun, 3 000 itérations, 61 caractères) : 0,0283 ms avec un `Intl.Segmenter`
 * neuf par appel contre 0,0090 ms en le réutilisant. Ce n'est pas une
 * lenteur — 85 µs de frappe, 0,5 % d'une image à 60 fps — c'est une
 * allocation par frappe qu'aucune raison ne justifie.
 */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** À ce nombre de mots, la pastille de la barre part (§ H1 de `barre-de-saisie-une-ligne`). */
export const COMPOSE_LOCK_WORDS = 10;

/** Les mots d'un texte, séparés par les espaces et les retours — ceux que le verrou et la pastille comptent. */
export function composeWordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed === '' ? 0 : trimmed.split(/\s+/u).length;
}

/** Le nombre de GRAPHÈMES d'un texte — un emoji composé compte pour un, comme `String.count` sur iOS. */
export function graphemeCount(text: string): number {
  return text === '' ? 0 : [...GRAPHEMES.segment(text)].length;
}

/**
 * Le nombre de LETTRES (`\p{L}`) d'un texte, par grapheme Unicode — jamais un
 * `[a-z]` qui manquerait toute écriture non latine (arabe, japonais, coréen,
 * chinois…), ni un `.length` qui compterait chiffres et ponctuation comme des
 * lettres. `Intl.Segmenter` segmente en GRAPHÈMES (un emoji multi-code-point
 * compte pour un, jamais pour deux lettres par accident).
 */
export function letterCount(text: string): number {
  let count = 0;
  for (const { segment } of GRAPHEMES.segment(text)) {
    if (/\p{L}/u.test(segment)) count += 1;
  }
  return count;
}

/** Un code que Meeshy sait traiter, ou rien : un code inconnu ne part jamais tel quel (la passerelle le refuserait). */
export function normalizedSupportedCode(code: string | null | undefined): string | undefined {
  const normalized = normalizeLanguageCode(code);
  return normalized !== undefined && isSupportedLanguage(normalized) ? normalized : undefined;
}

/**
 * LA LANGUE QU'UNE **CORRECTION** DÉCLARE (#7135) — miroir exact de
 * `DefaultComposerLanguage.resolve(editing:current:)`
 * (`ComposerModels.swift:105-107`), et l'autre moitié de `useComposeLanguage` : celle-ci dit dans quelle
 * langue on a DÉJÀ écrit.
 *
 * Corriger une faute ne change pas la langue d'un texte. Le rang 1 du
 * lecteur, la langue d'interface, le repli « fr » sont tous des estimations de
 * ce qu'on s'apprête à taper — aucun ne dit ce qui est déjà là, et le
 * commentaire, lui, le SAIT. iOS écrit la conséquence en toutes lettres :
 * « ouverte sur le défaut "fr", [la pastille] réécrirait la langue d'un
 * commentaire espagnol à la première faute corrigée » (#6600). La passerelle
 * ÉCRIT ce qu'on lui déclare dès que le texte change
 * (`PostCommentService.ts:314-316`, `updateData.originalLanguage =
 * data.originalLanguage ?? null`) et purge les traductions dans le même
 * mouvement : une déclaration fausse fait retraduire un texte espagnol comme
 * s'il était français, pour TOUS ses lecteurs.
 *
 * `current` — ce que l'appelant aurait déclaré — n'est le repli que faute de
 * mieux, et il passe par la MÊME garde fail-closed : un code hors du
 * référentiel n'est jamais transmis.
 */
export function editedLanguage(
  original: string | null | undefined,
  current: string | null | undefined,
): string | undefined {
  return normalizedSupportedCode(original) ?? normalizedSupportedCode(current);
}
