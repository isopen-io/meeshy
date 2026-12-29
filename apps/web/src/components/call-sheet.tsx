import '@/styles/call-sheet.css';
import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';

import { useBackDismiss } from '@/lib/view/use-back-dismiss';

/**
 * **LA COQUE UNIQUE DES FEUILLES DE L'APPEL** (#17572) — Sortie, Refuser avec un message et Ajouter : un voile, un
 * panneau qui monte du bas et y redescend (`call-sheet.css`), un fondu sur place sous « Réduire les animations ».
 * Le voile, le retour matériel, Échap et les boutons de la feuille passent par le MÊME chemin (`useCallSheetExit`) :
 * la feuille repart, touchable jusqu'au bout (loi 17.11), puis l'hôte la démonte.
 */

/** La durée de `call-sheet-out`. */
export const CALL_SHEET_EXIT_MS = 180;

export function useCallSheetExit(onClose: () => void): { readonly leaving: boolean; readonly close: () => void } {
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const done = useRef(onClose);
  useEffect(() => {
    done.current = onClose;
  });
  useEffect(() => () => void (timer.current !== null && clearTimeout(timer.current)), []);
  const close = useCallback(() => {
    if (timer.current !== null) return;
    setLeaving(true);
    timer.current = setTimeout(() => done.current(), CALL_SHEET_EXIT_MS);
  }, []);
  return { leaving, close };
}

type Data = Readonly<Record<`data-${string}`, string>>;

type CallSheetProps = {
  readonly leaving: boolean;
  readonly close: () => void;
  readonly scrimLabel: string;
  readonly children: ReactNode;
  readonly panelClassName?: string;
  readonly panelRef?: Ref<HTMLDivElement>;
  readonly rootData?: Data;
  readonly panelData?: Data;
} & ({ readonly ariaLabel: string; readonly ariaLabelledBy?: undefined } | { readonly ariaLabelledBy: string; readonly ariaLabel?: undefined });

export function CallSheet({ leaving, close, scrimLabel, children, panelClassName = '', panelRef, rootData, panelData, ariaLabel, ariaLabelledBy }: CallSheetProps) {
  useBackDismiss(close, { held: true, escape: true });
  return (
    <div className="fixed inset-0 z-[220] flex items-end justify-center sm:items-center" data-call-sheet="" {...rootData} {...(leaving ? { 'data-leaving': '' } : {})}>
      <button type="button" aria-label={scrimLabel} tabIndex={-1} onClick={close} className="absolute inset-0" style={{ background: 'var(--color-scrim)' }} data-call-sheet-scrim="" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        className={`relative flex max-h-[85vh] w-full max-w-md flex-col rounded-t-card pb-safe sm:rounded-card ${panelClassName}`}
        style={{ background: 'var(--ios-indigo-950)', color: 'var(--color-on-media)' }}
        data-call-sheet-panel=""
        {...panelData}
      >
        {children}
      </div>
    </div>
  );
}

/** À l'ouverture, le focus va au premier élément de `selector` ; à la fermeture, il revient à ce qui a ouvert la feuille. */
export function useCallSheetFocus(selector: string): Ref<HTMLDivElement> {
  const panel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>(selector)?.focus();
    return () => opener?.focus?.();
  }, []);
  return panel;
}
