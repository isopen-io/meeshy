import { translateTranslationSheet } from '../i18n-translation-sheet-catalog';
import { currentInterfaceLanguage } from '../interface-language';
import { showFeedbackPill } from '../view/feedback-pill';

/** Un réglage de traduction que la passerelle a refusé est déjà revenu en arrière : la personne l'apprend. */
export const sayTranslationSettingRefused = (): void =>
  showFeedbackPill({
    id: `translation-setting-refused:${Date.now()}`,
    kind: 'error',
    message: translateTranslationSheet(currentInterfaceLanguage(), 'translation_sheet.setting.refused'),
  });
