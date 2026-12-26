import { MESSAGE_EFFECT_FLAGS } from '../types/message-effect-flags.js';
import { resolvePrismTranslation } from './conversation-helpers.js';
import { isSameLanguage } from './language-normalize.js';
import type { TranslationDisplayChoice } from './translation-display.js';
import type { OfferedContent } from './translation-offer.js';

/**
 * LE CONTENU TRADUISIBLE (#26315, #26433) — un texte de publication, de
 * commentaire, de légende ou de story qu'une personne peut lire dans une autre
 * langue : les versions qu'il a, celle qu'on montre, celle qui manque.
 *
 * Miroirs : Swift et Kotlin `TranslatableContent` ; vecteurs communs
 * `fixtures/reading-modes/translatable-content.vectors.json`.
 */
const PROTECTING =
  MESSAGE_EFFECT_FLAGS.EPHEMERAL | MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ | MESSAGE_EFFECT_FLAGS.BLURRED | MESSAGE_EFFECT_FLAGS.VIEW_ONCE;

/** Éphémère, à vue unique ou flouté : aucun moteur ne le lit, et une version gardée ne se propose pas. */
export const isProtectedFromTranslation = (effectFlags: number | null | undefined): boolean => ((effectFlags ?? 0) & PROTECTING) !== 0;

/**
 * La version à montrer ; `null` : l'original. Le choix fait sur CE contenu passe
 * avant la descente automatique, et une version encore en route laisse l'original
 * en place. `automatic` : les langues que la porte d'affichage ouvre à ce contenu.
 */
export function displayedContentLanguage(input: {
  readonly content: OfferedContent;
  readonly choice: TranslationDisplayChoice | null;
  readonly automatic: readonly string[];
}): string | null {
  const { content, choice, automatic } = input;
  if (choice?.kind === 'original') return null;
  if (choice?.kind === 'language') return content.languages.find((language) => isSameLanguage(language, choice.language)) ?? null;
  return (
    resolvePrismTranslation({
      originalLanguage: content.originalLanguage ?? null,
      translations: Object.fromEntries(content.languages.map((language) => [language, language])),
      preferredLanguages: automatic,
    })?.language ?? null
  );
}

/** Cette langue n'est ni celle d'origine ni une version déjà là : il faut la demander. */
export const isContentVersionMissing = ({ originalLanguage, languages }: OfferedContent, language: string): boolean =>
  !isSameLanguage(originalLanguage, language) && !languages.some((known) => isSameLanguage(known, language));
