import { hasLifecycleEffect } from '../../types/message-effect-flags.js';
import { buildPostTranslationRecord } from '../../utils/conversation-helpers.js';
import type { RequestedTranslation } from '../../utils/translation-display.js';
import { displayedContentLanguage, isContentVersionMissing } from '../../utils/translatable-content.js';
import { standingTranslationChoice } from '../../utils/translation-offer.js';
import { runVectors } from './harness.js';

type ContentVector = {
  readonly originalLanguage: string | null;
  readonly translations: Readonly<Record<string, string>>;
  readonly effectFlags: number;
  readonly chosen: string | null;
  readonly requests: readonly RequestedTranslation[];
  readonly automatic: readonly string[];
  readonly asked: string;
};

runVectors('translatable-content', ({ originalLanguage, translations, effectFlags, chosen, requests, automatic, asked }: ContentVector) => {
  const served = Object.fromEntries(Object.entries(translations).map(([language, text]) => [language, { text }]));
  const languages = hasLifecycleEffect(effectFlags) ? [] : Object.keys(buildPostTranslationRecord(served));
  const content = { originalLanguage, languages };
  return {
    languages: [...languages].sort(),
    displayed: displayedContentLanguage({ content, choice: standingTranslationChoice({ content, chosen, requests }), automatic }),
    missing: isContentVersionMissing(content, asked),
  };
});
