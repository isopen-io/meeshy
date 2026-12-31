import { useStore } from 'zustand/react';

import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { callActions } from '@/lib/calls/call-actions';
import type { StartCallRequest } from '@/lib/calls/engine';
import { translateMotion, useMotionCatalog } from '@/lib/i18n-motion-catalog';
import { interfaceDirection } from '@/lib/inline-interface-language-bootstrap.js';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { maybeDrivingStore } from '@/lib/motion/maybe-driving-store';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

/**
 * **« PEUT-ÊTRE AU VOLANT »** (#18754, ACT-02) — chunk à part, monté par `call-layer.tsx` quand un appel attend son
 * avertissement (`maybe-driving.ts` l'a retenu : la personne appelée est servie `automotive`). Sur le verre du kit,
 * comme l'invite de rappel (`call-back-prompt-layer.tsx`). « Awa est peut-être au volant », puis pourquoi
 * « peut-être » ; « Appeler quand même » compose DANS le geste (le son se débloque), « Annuler » oublie l'appel — les
 * deux mêmes gestes sur les trois clients. Un geste de plus, aucun blocage. Jamais « conduit » : rien ne distingue le
 * passager. Le retour et Échap valent « Annuler ».
 */

const ANSWER = { background: 'var(--ios-success)', color: 'var(--ios-indigo-950)' };

export type MaybeDrivingPanelProps = {
  readonly name: string;
  readonly language: InterfaceLanguage;
  readonly onCall: () => void;
  readonly onCancel: () => void;
};

export function MaybeDrivingPanel({ name, language, onCall, onCancel }: MaybeDrivingPanelProps) {
  const title = name === '' ? translateMotion(language, 'motion.drive.titleSomeone') : translateMotion(language, 'motion.drive.title', { name });
  return (
    <MeeshyGlass
      role="alertdialog"
      aria-label={title}
      density="dense"
      dir={interfaceDirection(language)}
      className="fixed inset-x-3 z-[210] mx-auto grid max-w-md gap-2 rounded-card p-3"
      style={{ color: 'var(--color-on-media)', top: 'calc(env(safe-area-inset-top) + 3.75rem)' }}
      data-maybe-driving=""
    >
      <p className="text-body font-semibold">{title}</p>
      <p className="text-caption">{translateMotion(language, 'motion.drive.body')}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onCancel} className="btn-press min-h-11 rounded-full px-3 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2" data-maybe-driving-action="cancel">
          {translateMotion(language, 'motion.drive.cancel')}
        </button>
        <button type="button" onClick={onCall} className="btn-press min-h-11 rounded-full px-3 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2" style={ANSWER} data-maybe-driving-action="call">
          {translateMotion(language, 'motion.drive.call')}
        </button>
      </div>
    </MeeshyGlass>
  );
}

export default function MaybeDrivingLayer({
  language = currentInterfaceLanguage,
  call = callActions.startAnyway,
}: {
  readonly language?: () => InterfaceLanguage;
  readonly call?: (request: StartCallRequest) => void;
}) {
  const held = useStore(maybeDrivingStore, (state) => state.held);
  const forget = () => maybeDrivingStore.setState({ held: null });
  /* Dans la pile du retour (#18460) : le retour matériel, Précédent et Échap valent « Annuler ». */
  useBackDismiss(forget, { escape: true, active: held !== null });
  const reading = language();
  const ready = useMotionCatalog(reading, held !== null);
  if (held === null || !ready) return null;
  return (
    <MaybeDrivingPanel
      name={held.title}
      language={reading}
      onCall={() => {
        forget();
        call(held);
      }}
      onCancel={forget}
    />
  );
}
