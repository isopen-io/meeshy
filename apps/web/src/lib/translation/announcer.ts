import { translationAnnouncement, type TranslationAnnouncement } from '@meeshy/shared/utils/translation-request';

import type { TranslationSheetCatalogKey } from '../i18n-translation-sheet-catalog';
import type { FeedbackPill } from '../view/feedback-pill';

import { translationEntryKey, type TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

/**
 * CE QUE LA PILULE DIT D'UNE TRADUCTION TERMINÉE (#26314) — une phrase, une
 * fois, à la seule personne qui l'a demandée. Elle se tait quand le contenu est
 * sous ses yeux, quand il a disparu ou s'est fermé entre-temps, et regroupe ce
 * qui se termine en même temps. Elle ne cite jamais le contenu.
 */
export const GROUPING_MS = 400;

export type TranslationAnnouncerPorts = {
  readonly isVisible: (entry: TranslationEntry) => boolean;
  readonly isProtected: (entry: TranslationEntry) => boolean;
  readonly say: (key: TranslationSheetCatalogKey) => string;
  readonly languageName: (code: string) => string;
  readonly formatCount: (count: number) => string;
  /** `null` : cet appareil ne sait pas où se lit ce contenu. */
  readonly openContent: (entry: TranslationEntry) => (() => void) | null;
  readonly openSheet: (entry: TranslationEntry) => (() => void) | null;
  readonly show: (pill: FeedbackPill) => void;
  readonly schedule: (run: () => void) => void;
};

type Said = { readonly entry: TranslationEntry; readonly announcement: TranslationAnnouncement };

const SENTENCES = { success: 'translation_sheet.pill.ready', warning: 'translation_sheet.pill.partial', error: 'translation_sheet.pill.failed' } as const;

export function createTranslationAnnouncer(ports: TranslationAnnouncerPorts): (entry: TranslationEntry) => void {
  let waiting: readonly Said[] = [];

  const pillOf = ({ entry, announcement }: Said): FeedbackPill => {
    const run = announcement.opens === 'sheet' ? ports.openSheet(entry) : ports.openContent(entry);
    const { request } = entry;
    return {
      id: `translation:${translationEntryKey(request.target, request.targetLanguage)}:${request.updatedAt}`,
      kind: announcement.tone,
      message: ports.say(SENTENCES[announcement.tone]).replace('{language}', () => ports.languageName(request.targetLanguage)),
      ...(run === null ? {} : { action: { label: ports.say(announcement.opens === 'sheet' ? 'translation_sheet.pill.retry' : 'translation_sheet.pill.see'), run } }),
    };
  };

  const groupPill = (said: readonly Said[]): FeedbackPill => {
    const isFailure = said.every(({ announcement }) => announcement.tone === 'error');
    const counted = isFailure ? said : said.filter(({ announcement }) => announcement.tone !== 'error');
    const [only] = counted;
    if (counted.length === 1 && only !== undefined) return pillOf(only);
    return {
      id: `translations:${counted.map(({ entry }) => entry.request.updatedAt + entry.request.target.id).join(',')}`,
      kind: isFailure ? 'error' : 'success',
      message: ports.say(isFailure ? 'translation_sheet.pill.manyFailed' : 'translation_sheet.pill.manyReady').replace('{count}', () => ports.formatCount(counted.length)),
    };
  };

  return (entry) => {
    const announcement = translationAnnouncement({
      state: entry.request.state,
      failure: entry.request.failure,
      isAutomatic: false,
      isVisible: ports.isVisible(entry),
      isProtected: entry.request.failure === 'content-gone' || ports.isProtected(entry),
      wasAnnounced: false,
    });
    if (announcement === null) return;
    waiting = [...waiting, { entry, announcement }];
    if (waiting.length > 1) return;
    ports.schedule(() => {
      const said = waiting;
      waiting = [];
      ports.show(groupPill(said));
    });
  };
}
