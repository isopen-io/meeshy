import { useCallback, useEffect, useRef, useState } from 'react';

import { rememberComposeLanguage, resolveComposeLanguage, type ComposeLanguageSource } from '@meeshy/shared/utils/compose-language-memory';
import { composeLanguageQuestion } from '@meeshy/shared/utils/compose-language-question';

import { currentInterfaceLanguage } from '@/lib/interface-language';
import { COMPOSE_MIN_LETTERS, letterCount, type DetectedLanguage } from '@/lib/send/compose-language';
import type { ComposeLanguageMemoryPort } from '@/lib/send/compose-language-memory';
import { defaultLanguageDetector, type LanguageDetector } from '@/lib/send/language-detector';

/**
 * LA LANGUE D'UN CONTENU QU'ON ÉCRIT (#26317, #26727) — par la loi partagée `resolveComposeLanguage` : le choix fait à
 * la main → la langue du brouillon repris → la dernière langue écrite dans la conversation → la langue de l'interface.
 * Une détection ne la déplace jamais : elle prépare la question posée à l'envoi (« Ce message semble être en
 * anglais. »), par `composeLanguageQuestion`.
 *
 * Dans une conversation (`memory` fourni), le texte parti lui apprend sa langue : le message suivant s'écrit dedans et
 * ne la redemande pas. Ailleurs, le choix fait à la main tient tant que la saisie reste ouverte.
 */
export type { ComposeLanguageSource };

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
  /** Le contenu est parti : la question peut se reposer. `sent` dit le texte et sa langue à la conversation qui la retient. */
  readonly noteSent: (sent?: { readonly text: string; readonly language: string }) => void;
};

export function useComposeLanguage(
  params: {
    /** Injecté par les témoins ; par défaut le détecteur du navigateur s'il est prêt, sinon l'heuristique. */
    readonly detector?: LanguageDetector | undefined;
    /** La langue d'un brouillon repris, lue une seule fois. */
    readonly initialLanguage?: string | undefined;
    /** La mémoire de la conversation ; absente hors d'une conversation. */
    readonly memory?: ComposeLanguageMemoryPort | undefined;
  } = {},
): ComposeLanguage {
  const detectorRef = useRef<LanguageDetector | null>(null);
  if (detectorRef.current === null) detectorRef.current = params.detector ?? defaultLanguageDetector();

  const memory = useRef(params.memory);
  memory.current = params.memory;
  const [restored, setRestored] = useState<string | null>(() => params.initialLanguage ?? null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [remembered, setRemembered] = useState<string | null>(() => params.memory?.read() ?? null);
  const held = useRef(remembered);
  held.current = remembered;
  const isDeclaredByHand = useRef(false);
  const wasAnswered = useRef(false);

  const { language, source } = resolveComposeLanguage({ chosen, draft: restored, remembered, interfaceLanguage: currentInterfaceLanguage() });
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
    setChosen(code);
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

  const noteSent = useCallback(
    (sent?: { readonly text: string; readonly language: string }) => {
      isDeclaredByHand.current = false;
      wasAnswered.current = false;
      forget();
      if (sent === undefined || memory.current === undefined) return;
      const next = rememberComposeLanguage({ text: sent.text, sent: sent.language, remembered: held.current });
      if (next === null || next === held.current) return;
      memory.current.write(next);
      setRemembered(next);
      setChosen(null);
      setRestored(null);
    },
    [forget],
  );

  return { language, source, setText, choose, question, noteAnswered, noteSent };
}
