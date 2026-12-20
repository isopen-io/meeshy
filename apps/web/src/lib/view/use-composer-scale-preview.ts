import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { textScaleFactor } from '@meeshy/shared/types/message-text-scale';

/** La ligne du champ du fil : 22 px, cinq lignes au plus (`composer.tsx`, iOS `lineLimit(1...5)`). */
const FIELD_LINE_PX = 22;
const FIELD_MAX_LINES = 5;

/** Le style du champ à un palier : la taille de saisie et sa ligne multipliées par le facteur PLEIN du message. */
export function composerFieldScaleStyle(step: number): { readonly fontSize?: string; readonly lineHeight?: string } {
  const factor = textScaleFactor(step);
  return factor === 1 ? {} : { fontSize: `calc(var(--text-input) * ${factor})`, lineHeight: `calc(${FIELD_LINE_PX}px * ${factor})` };
}

/**
 * **L'APERÇU DE LA TAILLE DANS LE CHAMP DU FIL** (#23153, iOS `UniversalComposerBar+Recording` : la police du champ
 * suit `MessageTextScale.factor`) — le glissé sur Envoyer pose le palier, le champ le rend à la taille qui partira, et
 * sa hauteur suit (cinq lignes au plus, au facteur). Le palier ne se range nulle part : l'envoi ou l'annulation le
 * ramènent à 0.
 */
export function useComposerScalePreview(field: RefObject<HTMLTextAreaElement | null>): {
  readonly preview: (step: number) => void;
  readonly fieldStyle: ReturnType<typeof composerFieldScaleStyle>;
} {
  const [step, setStep] = useState(0);
  const shown = useRef(0);
  useLayoutEffect(() => {
    const el = field.current;
    if (el === null || shown.current === step) return;
    shown.current = step;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, FIELD_MAX_LINES * FIELD_LINE_PX * textScaleFactor(step))}px`;
  }, [field, step]);
  return { preview: setStep, fieldStyle: composerFieldScaleStyle(step) };
}
