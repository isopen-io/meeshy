import { useCallback, useEffect, useRef, useState } from 'react';

import { composeLanguageQuestion } from '@meeshy/shared/utils/compose-language-question';

import { currentInterfaceLanguage } from '@/lib/interface-language';
import { COMPOSE_FALLBACK_LANGUAGE, COMPOSE_MIN_LETTERS, letterCount, normalizedSupportedCode, type DetectedLanguage } from '@/lib/send/compose-language';
import { defaultLanguageDetector, type LanguageDetector } from '@/lib/send/language-detector';

/**
 * LA LANGUE D'UN CONTENU QU'ON ÉCRIT (#26317) — celle de l'INTERFACE de son auteur, ou celle qu'il a choisie.
 * Une détection ne la déplace jamais : elle prépare la question posée à l'envoi (« Ce message semble être en
 * anglais. »), par la loi partagée `composeLanguageQuestion`.
 *
 * Trois rangs : le choix fait à la main (il tient tant que la saisie reste ouverte) → la langue du brouillon repris →
 * la langue de l'interface.
 */
export type ComposeLanguageSource = 'chosen' | 'restored' | 'interface';

/** L'intervalle entre deux lectures d'un texte qui s'écrit. */
export const COMPOSE_DETECT_DEBOUNCE_MS = 300;

export type ComposeLanguage = {
  /** Ce qui partira si l'envoi a lieu maintenant. */
  readonly language: string;
  readonly source: ComposeLanguageSource;
  /** Branché sur chaque frappe du champ. */
  readonly setText: (text: string) => void;
  /** Le geste de la feuille de langue. */
  readonly choose: (code: string) => void;
  /** La langue à proposer avant l'envoi, ou `null` : on envoie. Lit le dernier verdict connu, n'attend jamais. */
  readonly question: (text: string) => string | null;
  /** La question a reçu une réponse : elle ne se repose pas pour ce brouillon. */
  readonly noteAnswered: () => void;
  /** Le contenu est parti : la question peut se reposer, la langue choisie reste. */
  readonly noteSent: () => void;
};

export function useComposeLanguage(
  params: {
    /** Injecté par les témoins ; par défaut le détecteur du navigateur s'il est prêt, sinon l'heuristique. */
    readonly detector?: LanguageDetector | undefined;
    /** La langue d'un brouillon repris, lue une seule fois. */
    readonly initialLanguage?: string | undefined;
  } = {},
): ComposeLanguage {
  const detectorRef = useRef<LanguageDetector | null>(null);
  if (detectorRef.current === null) detectorRef.current = params.detector ?? defaultLanguageDetector();

  const [restored] = useState(() => normalizedSupportedCode(params.initialLanguage));
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const isDeclaredByHand = useRef(false);
  const wasAnswered = useRef(false);

  const language = chosen ?? restored ?? normalizedSupportedCode(currentInterfaceLanguage()) ?? COMPOSE_FALLBACK_LANGUAGE;
  const declared = useRef(language);
  declared.current = language;

  const verdict = useRef<DetectedLanguage | null>(null);
  /** Un verdict lancé pour un brouillon vidé ou parti ne compte plus ; le plus récent gagne. */
  const draft = useRef(0);
  const asked = useRef(0);
  const heard = useRef(0);
  const lastRead = useRef(Number.NEGATIVE_INFINITY);
  const latest = useRef('');
  const cancelTimer = useRef<(() => void) | null>(null);

  useEffect(() => () => cancelTimer.current?.(), []);

  const read = useCallback(() => {
    cancelTimer.current?.();
    cancelTimer.current = null;
    lastRead.current = performance.now();
    const forDraft = draft.current;
    asked.current += 1;
    const turn = asked.current;
    detectorRef.current?.detect(latest.current).then(
      (result) => {
        if (draft.current !== forDraft || turn < heard.current) return;
        heard.current = turn;
        verdict.current = result;
      },
      () => undefined,
    );
  }, []);

  const forget = useCallback(() => {
    cancelTimer.current?.();
    cancelTimer.current = null;
    draft.current += 1;
    verdict.current = null;
    lastRead.current = Number.NEGATIVE_INFINITY;
  }, []);

  const setText = useCallback(
    (text: string) => {
      latest.current = text;
      if (text.trim() === '') {
        forget();
        return;
      }
      if (letterCount(text) < COMPOSE_MIN_LETTERS) return;
      const wait = COMPOSE_DETECT_DEBOUNCE_MS - (performance.now() - lastRead.current);
      if (wait <= 0) {
        read();
        return;
      }
      if (cancelTimer.current !== null) return;
      const id = window.setTimeout(read, wait);
      cancelTimer.current = () => window.clearTimeout(id);
    },
    [forget, read],
  );

  const choose = useCallback((code: string) => {
    isDeclaredByHand.current = true;
    setChosen(normalizedSupportedCode(code));
  }, []);

  const question = useCallback(
    (text: string) =>
      composeLanguageQuestion({
        text,
        declared: declared.current,
        isDeclaredByHand: isDeclaredByHand.current,
        wasAnswered: wasAnswered.current,
        detected: verdict.current,
      }),
    [],
  );

  const noteAnswered = useCallback(() => {
    wasAnswered.current = true;
  }, []);

  const noteSent = useCallback(() => {
    isDeclaredByHand.current = false;
    wasAnswered.current = false;
    forget();
  }, [forget]);

  return { language, source: chosen !== undefined ? 'chosen' : restored !== undefined ? 'restored' : 'interface', setText, choose, question, noteAnswered, noteSent };
}
