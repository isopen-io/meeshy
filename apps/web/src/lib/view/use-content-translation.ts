import { useCallback, useMemo } from 'react';
import { useStore } from 'zustand/react';

import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { displayedContentLanguage, isContentVersionMissing } from '@meeshy/shared/utils/translatable-content';
import type { TranslationAction } from '@meeshy/shared/utils/translation-display';
import { automaticContentLanguages } from '@meeshy/shared/utils/translation-display-gate';
import { contentTranslationAction, standingTranslationChoice, type TranslationOfferSettings } from '@meeshy/shared/utils/translation-offer';
import type { TranslationEntry } from '@meeshy/shared/utils/translation-request-ledger';

import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { canAskFor, type TranslatableContent } from '@/lib/feed/content-translation';
import { useOnline } from '@/lib/net/online';
import { chooseContentLanguage, translationChoiceStore } from '@/lib/translation/choices';
import { noteReading } from '@/lib/translation/quality';
import { requestsForContent, translationRequestStore } from '@/lib/translation/request-store';
/* Branche sur les stories la règle qui dit si un choix vaut encore. */
import '@/lib/translation/standing-language';

import { useTranslationSettings } from './use-display-languages';

export type ContentTranslation = {
  readonly settings: TranslationOfferSettings;
  /** La langue que cette personne lit en ce moment. */
  readonly displayed: string;
  /** La version choisie par un geste, sur la marque ou dans la feuille ; absente : les réglages décident. */
  readonly chosen: string | undefined;
  readonly entries: readonly TranslationEntry[];
  readonly action: TranslationAction;
  /** Meeshy sait traduire ce contenu, et la personne a un compte pour le lui demander. */
  readonly canRequest: boolean;
  /** Un compte tient les réglages ; un invité n'en a pas. */
  readonly hasAccount: boolean;
  /** Montre la version voulue ; demande ce qui manque. */
  readonly show: (language: string) => void;
};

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
  const isOnline = useOnline();
  const entries = useMemo(() => content.parts.flatMap((part) => requestsForContent(requests, part.target)), [content, requests]);
  const canRequest = hasAccount && content.parts[0] !== undefined && canAskFor(content.parts[0]);
  const action = useMemo(
    () => contentTranslationAction({ content, settings, chosen, requests: entries, canRequest, isOnline }),
    [content, settings, chosen, entries, canRequest, isOnline],
  );
  /* La langue montrée : le choix fait sur ce contenu tant qu'il vaut encore, sinon ce que les réglages servent. */
  const displayed = useMemo(
    () => displayedContentLanguage({ content, choice: standingTranslationChoice({ content, chosen, requests: entries }), automatic: automaticContentLanguages(settings, content) }) ?? content.originalLanguage,
    [content, chosen, entries, settings],
  );
  const show = useCallback(
    (language: string): void => {
      chooseContentLanguage(content.id, language);
      const missing = isSameLanguage(content.originalLanguage, language) || !hasAccount ? [] : content.parts.filter((part) => canAskFor(part) && isContentVersionMissing(part, language));
      noteReading({ contentId: content.id, kind: content.kind, originalLanguage: content.originalLanguage, from: displayed, to: language, isThere: missing.length === 0 });
      if (missing.length === 0) return;
      void import('@/lib/translation/live').then(({ translationRequests }) =>
        missing.forEach(({ target }) => translationRequests.request({ target, language, place: content.place })),
      );
    },
    [content, displayed, hasAccount],
  );
  return { settings, displayed, chosen, entries, action, canRequest, hasAccount, show };
}
