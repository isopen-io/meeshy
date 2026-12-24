import { useCallback, useMemo } from 'react';
import { useStore } from 'zustand/react';

import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import type { TranslationAction } from '@meeshy/shared/utils/translation-display';

import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { canAskFor, type TranslatableContent, type TranslatablePart } from '@/lib/feed/content-translation';
import { chooseContentLanguage, translationChoiceStore } from '@/lib/translation/choices';
import { requestsForContent, translationRequestStore, type TranslationEntry } from '@/lib/translation/request-store';

import { contentTranslationAction, type TranslationSettings } from './message-translation';
import { useTranslationSettings } from './use-display-languages';

export type ContentTranslation = {
  readonly settings: TranslationSettings;
  readonly chosen: string | undefined;
  readonly entries: readonly TranslationEntry[];
  readonly action: TranslationAction;
  /** Meeshy sait traduire ce contenu, et la personne a un compte pour le lui demander. */
  readonly canRequest: boolean;
  /** Montre la version voulue ; demande ce qui manque. */
  readonly show: (language: string) => void;
};

const isMissing = (part: TranslatablePart, language: string): boolean =>
  !isSameLanguage(part.originalLanguage, language) && !part.languages.some((known) => isSameLanguage(known, language));

/**
 * LA TRADUCTION D'UNE PUBLICATION OU D'UN COMMENTAIRE (#26315) — le même geste,
 * les mêmes règles et les mêmes demandes que sous un message. Le texte et les
 * légendes se demandent ensemble : la carte bascule d'un bloc.
 */
export function useContentTranslation(content: TranslatableContent): ContentTranslation {
  const settings = useTranslationSettings();
  const chosen = useStore(translationChoiceStore, (state) => state.byContent.get(content.id));
  const requests = useStore(translationRequestStore.store, (state) => state.entries);
  const hasAccount = useStore(sessionStore, (state) => state.session.status === 'authenticated') || apiDeps.source === 'fixtures';
  const entries = useMemo(() => content.parts.flatMap((part) => requestsForContent(requests, part.target)), [content, requests]);
  const canRequest = hasAccount && content.parts[0] !== undefined && canAskFor(content.parts[0]);
  const action = useMemo(
    () => contentTranslationAction({ content, settings, chosen, requests: entries.map(({ request }) => request), canRequest }),
    [content, settings, chosen, entries, canRequest],
  );
  const show = useCallback(
    (language: string): void => {
      chooseContentLanguage(content.id, language);
      const missing = isSameLanguage(content.originalLanguage, language) || !hasAccount ? [] : content.parts.filter((part) => canAskFor(part) && isMissing(part, language));
      if (missing.length === 0) return;
      void import('@/lib/translation/live').then(({ translationRequests }) =>
        missing.forEach(({ target }) => translationRequests.request({ target, language, place: content.place })),
      );
    },
    [content, hasAccount],
  );
  return { settings, chosen, entries, action, canRequest, show };
}
