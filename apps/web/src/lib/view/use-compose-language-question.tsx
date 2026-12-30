import { lazy, Suspense, useCallback, useEffect, useRef, type ReactNode } from 'react';

import type { ComposeQuestionWording } from '@/components/compose-language-question';
import { loadTranslationSheetCatalog } from '@/lib/i18n-translation-sheet-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { browserIdle } from '@/lib/view/screen-preload';
import type { ComposeLanguage } from '@/lib/view/use-compose-language';
import { useMountedState } from '@/lib/view/use-mounted-state';

const loadQuestion = () => import('@/components/compose-language-question');
const ComposeLanguageQuestion = lazy(async () => ({ default: (await loadQuestion()).ComposeLanguageQuestion }));

/** La question et ses phrases, prêtes à s'afficher d'un coup. */
const loadEverything = (): Promise<unknown> => Promise.all([loadQuestion(), loadTranslationSheetCatalog(currentInterfaceLanguage())]);

type Asked = {
  readonly detected: string;
  readonly declared: string;
  readonly send: (language: string) => void;
  readonly onDismiss: (() => void) | undefined;
};

export type ComposeLanguageGate = {
  /**
   * Fait partir `send` dans la langue du contenu : tout de suite, ou après la réponse si le texte semble écrit dans
   * une autre. `onDismiss` rend ce que le geste avait déjà pris (un vocal arrêté) quand l'auteur referme la question.
   */
  readonly ask: (text: string, send: (language: string) => void, onDismiss?: () => void) => void;
  /** À poser dans le rendu de l'hôte. */
  readonly question: ReactNode;
};

/** La porte d'envoi de toute saisie (#26317) : une seule question, la même partout. */
export function useComposeLanguageQuestion(compose: ComposeLanguage, wording: ComposeQuestionWording): ComposeLanguageGate {
  const { language, question: detectedFor, noteAnswered } = compose;
  const [asked, setAsked] = useMountedState<Asked | null>(null);
  const isOpening = useRef(false);

  useEffect(() => {
    browserIdle(() => void loadEverything().catch(() => undefined));
  }, []);

  const ask = useCallback(
    (text: string, send: (language: string) => void, onDismiss?: () => void) => {
      const detected = detectedFor(text);
      if (detected === null) {
        send(language);
        return;
      }
      if (isOpening.current) return;
      isOpening.current = true;
      /* Sans réseau pour charger la question, le contenu part quand même, dans la langue annoncée. */
      loadEverything().then(
        () => {
          isOpening.current = false;
          setAsked({ detected, declared: language, send, onDismiss });
        },
        () => {
          isOpening.current = false;
          send(language);
        },
      );
    },
    [detectedFor, language, setAsked],
  );

  return {
    ask,
    question:
      asked === null ? null : (
        <Suspense fallback={null}>
          <ComposeLanguageQuestion
            detected={asked.detected}
            declared={asked.declared}
            wording={wording}
            onAnswer={(answer) => {
              noteAnswered();
              setAsked(null);
              asked.send(answer);
            }}
            onDismiss={() => {
              setAsked(null);
              asked.onDismiss?.();
            }}
          />
        </Suspense>
      ),
  };
}
