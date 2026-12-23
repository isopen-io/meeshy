import { lazy, Suspense, useLayoutEffect } from 'react';
import { useStore } from 'zustand/react';

import { plaqueAutoDismissMs } from '@/lib/calls/call-plaque';
import { answerPlaque, callPlaqueStore, dismissPlaque, holdPlaqueSeat, shownPlaque, shownPlaquePosted } from '@/lib/calls/call-plaque-store';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LA PLACE DE LA PLAQUE DANS LA PILULE** (#24219) — juste au-dessus de la rangée de base, sous les sous-titres,
 * comme `CallView+Pill` d'iOS. La pilule ne porte que cette place ; la rangée
 * (`call-plaque-row.tsx`) est un chunk chargé à la première plaque, hors de la première peinture et hors du
 * moteur. Deux régions sr-only PERSISTANTES (statut poli, alerte) dont le texte seul change : le lecteur
 * d'écran annonce chaque plaque quand elle paraît, comme `UIAccessibility.post(.announcement)` d'iOS — un échec
 * de mon geste en alerte, ce que les autres ont fait en statut.
 */

const CallPlaqueRow = lazy(() => import('./call-plaque-row').then((module) => ({ default: module.CallPlaqueRow })));

type Props = {
  readonly language: InterfaceLanguage;
  /** La pilule porte sa rangée de base (`pillHasBaseRow`, `text.hasBaseRow` d'iOS) : rangée autour des sous-titres seuls, elle ne montre pas la plaque, que la file garde pour son retour. */
  readonly shown?: boolean;
};

export function CallPlaqueSlot({ language, shown = true }: Props) {
  const state = useStore(callPlaqueStore);
  useLayoutEffect(() => (shown ? holdPlaqueSeat() : undefined), [shown]);
  const plaque = shown ? shownPlaque(state) : null;
  const urgent = plaque?.urgent === true;
  return (
    <>
      <p className="sr-only" role="status" aria-live="polite" data-call-plaque-status="">
        {plaque === null || urgent ? '' : plaque.text}
      </p>
      <p className="sr-only" role="alert" data-call-plaque-alert="">
        {plaque !== null && urgent ? plaque.text : ''}
      </p>
      {plaque === null ? null : (
        <Suspense fallback={null}>
          <CallPlaqueRow plaque={plaque} autoDismissMs={plaqueAutoDismissMs(plaque)} posted={shownPlaquePosted(state)} language={language} onAnswer={(accepted) => answerPlaque(plaque.id, accepted)} onDismiss={() => dismissPlaque(plaque.id)} />
        </Suspense>
      )}
    </>
  );
}
