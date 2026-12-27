import { resolvePrismTranslation } from './conversation-helpers.js';
import { isSameLanguage } from './language-normalize.js';
import type { TranslationDisplayChoice } from './translation-display.js';
import type { OfferedContent } from './translation-offer.js';

/**
 * LE CONTENU TRADUISIBLE (#26315, #26433) — un texte de publication, de
 * commentaire, de légende ou de story qu'une personne peut lire dans une autre
 * langue : la version qu'on montre, celle qui manque. L'hôte ne remet aucune
 * version d'un contenu protégé (`hasLifecycleEffect`) : aucun moteur ne le lit,
 * et une version gardée ne se propose pas.
 *
 * Miroirs : Swift et Kotlin `TranslatableContent` ; vecteurs communs
 * `fixtures/reading-modes/translatable-content.vectors.json`.
 */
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
