import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { ComposeLanguageSheet } from '@/components/compose-language-control';
import { spokenTextOfStudio, withSpokenLanguage, type StudioDraft } from '@/lib/stories/studio';
import { useComposeLanguage } from '@/lib/view/use-compose-language';
import { useComposeLanguageQuestion } from '@/lib/view/use-compose-language-question';

export type StudioLanguage = {
  /** La langue des textes qu'on écrit dans le studio. */
  readonly language: string;
  readonly openSheet: () => void;
  /** Publie dans la langue du studio, après la question si les textes semblent écrits dans une autre. */
  readonly askThenPublish: (publish: (language: string) => void) => void;
  readonly layers: ReactNode;
};

/**
 * LA LANGUE DU STUDIO (#26317) — story, post et réel partagent une seule langue d'écriture : celle de l'interface, ou
 * le choix de l'auteur. La changer renomme les textes déjà posés dans l'ancienne.
 */
export function useStudioLanguage({
  draft,
  latest,
  setDraft,
}: {
  readonly draft: StudioDraft;
  readonly latest: { current: StudioDraft };
  readonly setDraft: (change: (current: StudioDraft) => StudioDraft) => void;
}): StudioLanguage {
  const compose = useComposeLanguage({ initialLanguage: draft.language });
  const { ask, question } = useComposeLanguageQuestion(compose, 'publication');
  const { language, setText, choose: chooseLanguage } = compose;
  const [isSheetOpen, setSheetOpen] = useState(false);

  const spoken = spokenTextOfStudio(draft);
  useEffect(() => setText(spoken), [spoken, setText]);

  const choose = useCallback(
    (next: string) => {
      if (next === language) return;
      chooseLanguage(next);
      latest.current = withSpokenLanguage(latest.current, language, next);
      setDraft((current) => withSpokenLanguage(current, language, next));
    },
    [language, chooseLanguage, latest, setDraft],
  );

  const askThenPublish = useCallback(
    (publish: (language: string) => void) =>
      ask(spokenTextOfStudio(latest.current), (answer) => {
        choose(answer);
        publish(answer);
      }),
    [ask, latest, choose],
  );

  return {
    language,
    openSheet: () => setSheetOpen(true),
    askThenPublish,
    layers: (
      <>
        {question}
        {isSheetOpen ? <ComposeLanguageSheet compose={{ language, choose }} onClose={() => setSheetOpen(false)} /> : null}
      </>
    ),
  };
}
