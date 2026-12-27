import type { InterfaceLanguage } from '@/lib/interface-language';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { translateTranslationSheet, type TranslationSheetCatalogKey } from '@/lib/i18n-translation-sheet-catalog';
import { spokenLanguageName } from '@/lib/view/language-name';
import { useTranslationSheetWords } from '@/lib/view/translation-sheet-words';

import { MeeshyAnchoredSheet } from './kit/meeshy-anchored-sheet';
import { MeeshyButton } from './kit/meeshy-button';

/** Ce qui part : un message s'envoie, une publication se publie. */
export type ComposeQuestionWording = 'message' | 'comment' | 'publication';

/** « le français », mais « l'anglais » : le français élide l'article devant une voyelle. */
const ELIDED = /^(?:[aeiouàâäéèêëîïôöùûü]|h[ée]breu)/iu;

const phrase = (language: InterfaceLanguage, key: TranslationSheetCatalogKey, name: string): string => translateTranslationSheet(language, key).replace('{language}', () => name);

export function keepLanguagePhrase(language: InterfaceLanguage, name: string): string {
  return phrase(language, ELIDED.test(name) ? 'compose_language.keepElided' : 'compose_language.keep', name);
}

/**
 * LA QUESTION DE LANGUE À L'ENVOI (#26317) — « Ce message semble être en anglais. » Deux réponses, et l'envoi suit
 * aussitôt ; fermer rend la main au texte, rien ne part.
 */
export function ComposeLanguageQuestion({
  detected,
  declared,
  wording,
  onAnswer,
  onDismiss,
}: {
  readonly detected: string;
  readonly declared: string;
  readonly wording: ComposeQuestionWording;
  readonly onAnswer: (language: string) => void;
  readonly onDismiss: () => void;
}) {
  const language = currentInterfaceLanguage();
  const words = useTranslationSheetWords(language);
  if (words === null) return null;
  const detectedName = spokenLanguageName(detected);
  return (
    <MeeshyAnchoredSheet
      title={phrase(language, wording === 'message' ? 'compose_language.askMessage' : 'compose_language.askText', detectedName)}
      closeLabel={translateTranslationSheet(language, 'compose_language.dismiss')}
      onDismiss={onDismiss}
      scrim
      data={{ 'data-compose-language-question': detected }}
    >
      <div className="flex flex-col gap-2 px-4 pb-4 pt-1">
        <MeeshyButton
          title={phrase(language, wording === 'publication' ? 'compose_language.publish' : 'compose_language.send', detectedName)}
          kind="primary"
          width="fill"
          onPress={() => onAnswer(detected)}
          data={{ 'data-compose-language-answer': 'detected' }}
        />
        <MeeshyButton
          title={keepLanguagePhrase(language, spokenLanguageName(declared))}
          kind="tinted"
          width="fill"
          onPress={() => onAnswer(declared)}
          data={{ 'data-compose-language-answer': 'declared' }}
        />
      </div>
    </MeeshyAnchoredSheet>
  );
}
