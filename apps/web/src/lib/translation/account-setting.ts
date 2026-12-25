import type { AccountTranslationDisplay } from '@meeshy/shared/utils/translation-display';

import { preferenceActionDeps } from '../api/app-preference-deps';
import { autoTranslationPatch, performPreferenceEdit } from '../api/app-preferences-actions';
import type { InterfaceLanguage } from '../interface-language';

import { sayTranslationSettingRefused } from './setting-refused';

/** « Traduire automatiquement en français » (#26428) — la même écriture que l'écran des réglages, défaite et dite sur un refus. */
export async function writeAccountTranslationDisplay(display: AccountTranslationDisplay, language: InterfaceLanguage): Promise<void> {
  const outcome = await performPreferenceEdit({ patch: autoTranslationPatch(display === 'translated', language), deps: preferenceActionDeps() });
  if (outcome.status === 'refused' || outcome.status === 'offline') sayTranslationSettingRefused();
}
