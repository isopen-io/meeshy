import * as translationQualityEndpoints from '@meeshy/shared/api/endpoints/translation-quality';
import type { TranslationQualityReport, TranslationQualitySignal } from '@meeshy/shared/types/translation-quality';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import type { TranslatableContentKind } from '@meeshy/shared/utils/translation-display';

import { apiDeps } from '../api/deps';
import { translateTranslationSheet } from '../i18n-translation-sheet-catalog';
import { currentInterfaceLanguage } from '../interface-language';
import { showFeedbackPill } from '../view/feedback-pill';

/**
 * CE QU'UNE PERSONNE FAIT D'UNE TRADUCTION, DIT SANS SON CONTENU (#26319) — la paire de
 * langues, le moteur et le type de contenu ; ni le texte, ni l'identifiant, ni la
 * personne. Un contenu chiffré de bout en bout ou protégé n'arrive jamais ici : ses
 * hôtes n'offrent pas le signalement et ne disent pas ce qu'on en lit.
 */
export type TranslationReading = {
  /** Reste sur l'appareil : le même contenu ne compte qu'une fois. */
  readonly contentId: string;
  readonly kind: TranslatableContentKind;
  readonly originalLanguage: string | null;
  readonly language: string;
  readonly engine?: TranslationQualityReport['engine'] | undefined;
};

type QualityDeps = { readonly source: typeof apiDeps.source; readonly transport: Pick<typeof apiDeps.transport, 'request'> };

export const createTranslationQuality = (deps: QualityDeps) => {
  const told = new Set<string>();
  return (signal: TranslationQualitySignal, { contentId, kind, originalLanguage, language, engine = 'meeshy' }: TranslationReading): void => {
    const once = `${signal}:${contentId}:${language}`;
    if (deps.source !== 'gateway' || told.has(once)) return;
    told.add(once);
    const body: TranslationQualityReport = { signal, sourceLanguage: originalLanguage || null, targetLanguage: language, engine, kind };
    void deps.transport.request<unknown>({ method: 'POST', path: translationQualityEndpoints.root, body }).catch(() => undefined);
  };
};

const tellQuality = createTranslationQuality(apiDeps);

/** Une version déjà là s'affiche, ou l'original revient ; une version demandée, elle, se compte chez le serveur. */
export const noteReading = (
  params: Omit<TranslationReading, 'language'> & { readonly from: string; readonly to: string; readonly isThere: boolean },
  tell = tellQuality,
): void => {
  const { from, to, isThere, ...reading } = params;
  if (!isThere || isSameLanguage(from, to)) return;
  const original = reading.originalLanguage ?? '';
  if (!isSameLanguage(to, original)) return tell('shown', { ...reading, language: to });
  tell('returned', { ...reading, language: from });
};

/** « Traduction incorrecte » : signalé, et la personne le sait. */
export const reportIncorrectTranslation = (reading: TranslationReading, tell = tellQuality): void => {
  tell('incorrect', reading);
  showFeedbackPill({
    id: `translation-reported:${reading.contentId}:${reading.language}`,
    kind: 'success',
    message: translateTranslationSheet(currentInterfaceLanguage(), 'translation_sheet.pill.reported'),
  });
};
