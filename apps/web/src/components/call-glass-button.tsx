import '@/styles/kit-motion.css';
import '@/styles/call-button-press.css';
import { useEffect, useRef, type ReactNode } from 'react';

import type { CallButtonTone } from '@/lib/calls/call-button-glass';
import { MeeshyGlassButtonFace, type MeeshyGlassButtonKind, type MeeshyGlassButtonSize } from '@/components/kit/meeshy-glass-button';
import { playMeeshyRebound } from '@/components/kit/meeshy-motion';
import type { MeeshyGlassTone } from '@/components/kit/meeshy-glass-tone';
import { impact } from '@/lib/view/haptics';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

export type { CallButtonTone };

/**
 * **UN BOUTON DE L'ÉCRAN D'APPEL** (#8391) — le bouton rond de la vue « C
 * adapté », en quatre tenues, rendues par le bouton de verre du kit
 * (`MeeshyGlassButtonFace`, #21990) selon la loi `callButtonGlassTreatment`
 * (#17345, miroir de `CallButtonGlassRule` d'iOS) :
 *
 * - `disc` : DANS une pilule ou un rail. Le disque `soft` du kit — un voile
 *   blanc qui s'éclaircit sous le doigt — SANS flou à lui : le seul
 *   `backdrop-filter` du groupe est celui de la pilule, pour tenir 60 images
 *   par seconde. Jamais transparent ;
 * - `glass` : un bouton ISOLÉ qui flotte (Réduire, Grille, plein écran) — le
 *   verre `normal` du kit, au ton `onLight` sur un écran clair (`prominent`) ;
 * - `active` : l'état enclenché, le disque blanc plein du kit, glyphe sombre ;
 * - `danger` : Fin, le rouge `destructive` du kit.
 *
 * La cible fait 44 au moins. Sans légende visible, le libellé accessible est
 * doublé d'une infobulle (`title`) ; avec légende (rangées d'un groupe), la
 * légende est la chose lue et l'infobulle serait un doublon.
 *
 * Légendé, le bouton EST l'unité icône + légende (#8735) : la légende posée à
 * côté du bouton était une zone morte, et le doigt qui visait « Caméra » ne
 * déclenchait rien. Le rond (verre, tenue, taille) vit dans le bouton.
 */

type CallButtonProps = {
  readonly label: string;
  readonly glyph: ReactNode;
  readonly onPress: () => void;
  readonly tone?: CallButtonTone;
  readonly prominent?: boolean;
  readonly pressed?: boolean;
  readonly expanded?: boolean;
  readonly controls?: string;
  readonly popup?: boolean;
  readonly disabled?: boolean;
  readonly caption?: string;
  readonly size?: MeeshyGlassButtonSize;
  readonly data?: Readonly<Record<`data-${string}`, string>>;
};

const KIND: Readonly<Record<CallButtonTone, MeeshyGlassButtonKind>> = { disc: 'soft', glass: 'normal', active: 'active', danger: 'destructive' };

const glassToneOf = (tone: CallButtonTone, prominent: boolean): MeeshyGlassTone | undefined => {
  if (tone !== 'glass') return undefined;
  return prominent ? 'onLight' : 'deep';
};

export function CallButton({ label, glyph, onPress, tone = 'disc', prominent = false, pressed, expanded, controls, popup = false, disabled = false, caption, size = 48, data = {} }: CallButtonProps) {
  const host = useRef<HTMLButtonElement | null>(null);
  const shown = useRef(pressed);
  useEffect(() => {
    if (shown.current === pressed) return;
    shown.current = pressed;
    playMeeshyRebound(host.current?.querySelector<HTMLElement>(':scope > .kit-btn') ?? null, prefersReducedMotion());
  }, [pressed]);
  const press = () => {
    impact('light');
    onPress();
  };
  const face = <MeeshyGlassButtonFace glyph={glyph} kind={KIND[tone]} size={size} tone={glassToneOf(tone, prominent)} disabled={disabled} />;
  const aria = {
    'aria-label': label,
    ...(pressed === undefined ? {} : { 'aria-pressed': pressed }),
    ...(expanded === undefined ? {} : { 'aria-expanded': expanded }),
    ...(controls === undefined ? {} : { 'aria-controls': controls }),
    ...(popup ? { 'aria-haspopup': 'dialog' as const } : {}),
  };
  if (caption === undefined)
    return (
      <div className="flex flex-col items-center gap-1">
        <button ref={host} type="button" {...aria} title={label} onClick={press} disabled={disabled} {...data} className="call-button-press grid shrink-0 place-items-center rounded-full">
          {face}
        </button>
      </div>
    );
  return (
    <button ref={host} type="button" {...aria} onClick={press} disabled={disabled} {...data} className="call-button-press flex shrink-0 flex-col items-center gap-1 rounded-2xl">
      {face}
      <span aria-hidden className="max-w-[4.5rem] truncate text-mini leading-4 text-on-media" data-call-caption="">
        {caption}
      </span>
    </button>
  );
}
