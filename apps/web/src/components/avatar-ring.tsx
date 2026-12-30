import type { CSSProperties, ReactNode } from 'react';

import { RING_AVATAR_RADIUS, ringDecorFit, type AvatarRingDecor, type AvatarRingDesign, type RingDecorFit } from '@meeshy/shared/types/avatar-ring-design';
import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

import { usePrefersReducedMotion } from '@/lib/lottie/use-reduced-motion';
import { ringRadius } from '@/lib/view/ring-radius';

import { RingArt } from './frame-art';
import { PackLottieLayer } from './pack-lottie-layer';
import { railRingBox } from './rail-tile';

/**
 * **LE CONTOUR D'AVATAR** (#10632, § 8.1) — une COUCHE autour de l'avatar, qui
 * ne le modifie pas (`avatar.tsx` reste intact). Le dessin vient de
 * `avatarRingMarkup` (rendu de référence partagé, mouvements en couches
 * composées — `frame-art.tsx`) : l'avatar occupe le cercle de
 * rayon 42 du viewBox 100, l'ornement s'organise autour — la boîte est donc
 * plus grande que l'avatar de `1 / 0,84`.
 *
 * Sans contour (`null`), AUCUN enrobage : le rendu d'avant, à l'octet. Le SVG
 * est décoratif (`aria-hidden`, non cliquable) : le nom et le geste restent
 * ceux de l'avatar.
 */

const AVATAR_FRACTION = (RING_AVATAR_RADIUS * 2) / 100;

export const ringBoxSize = (avatarSize: number): number => Math.round(avatarSize / AVATAR_FRACTION);

/**
 * Ce que le film d'un cadre demande au-delà de sa boîte `box`, de chaque côté (#15157) : la place
 * qu'un hôte RÉSERVE, puis déclare en `room`, pour le montrer sans réduire l'avatar. `0` sans film.
 */
export const ringDecorSpill = (ring: AvatarRingDesign | null | undefined, box: number): number => {
  const decor = ring?.decor;
  if (decor === undefined) return 0;
  return (box * (decor.reach - 1)) / 2;
};

/**
 * **LES CALQUES ILLUSTRÉS D'UN CADRE** (#13960) — un film DERRIÈRE l'avatar
 * (`back`, sous le contenu : `z-index: -1` dans la boîte isolée) et un film
 * AU-DESSUS (`front`), chacun carré, centré, posé par `ringDecorFit` (#15157) :
 * il ne sort de la boîte que de la place `room` que l'hôte déclare libre, et
 * l'avatar se réduit avec lui quand le film demande plus — à TOUTES les tailles
 * (#16114). Sous « Réduire les animations », ou chez l'hôte qui le retire
 * (`decor={false}` : la cellule de frappe), aucun film : l'anneau fixe reste
 * l'image — et il ne se dessine jamais SOUS un film qui s'affiche.
 */
function RingDecorLayer({ decor, fit, side }: { readonly decor: AvatarRingDecor; readonly fit: RingDecorFit; readonly side: 'back' | 'front' }) {
  const film = decor[side];
  if (film === undefined) return null;
  return (
    <span data-ring-decor={side} aria-hidden="true" className="pointer-events-none absolute block" style={{ inset: `${fit.offset}px`, zIndex: side === 'back' ? -1 : 1 }}>
      <PackLottieLayer lottie={film} />
    </span>
  );
}

function useDecorFit(ring: AvatarRingDesign | null, box: number, room: number, decor: boolean): RingDecorFit | null {
  const reduced = usePrefersReducedMotion();
  if (ring?.decor === undefined || reduced || !decor) return null;
  return ringDecorFit({ box, reach: ring.decor.reach, room });
}

/**
 * **LE RAYON DE CE QU'UN CADRE PEINT** (#20532) — sa boîte, ou son film quand un film s'affiche : la seule grandeur dont
 * la loi partagée a besoin pour poser chaque badge HORS de lui. Le cadre la calcule ici et la donne ; aucun badge ne la
 * redevine.
 */
const paintedRadius = (box: number, fit: RingDecorFit | null): number => (fit?.side ?? box) / 2;

/** Ce même rayon, pour l'hôte qui pose un signe ou une cible À CÔTÉ de l'avatar ; `undefined` sans contour. */
export function useRingOuterRadius(
  ring: AvatarRingDesign | null | undefined,
  size: number,
  { room = 0, decor = true, outset = false }: { readonly room?: number; readonly decor?: boolean; readonly outset?: boolean } = {},
): number | undefined {
  const box = outset ? ringBoxSize(size) : size;
  const fit = useDecorFit(ring ?? null, box, room, decor);
  return ring === null || ring === undefined ? undefined : paintedRadius(box, fit);
}

/** Ce que l'avatar porte, posé par le cadre qui lui dit jusqu'où il peint. */
type RingOverlayOf = (outerRadius: number) => ReactNode;

type BoxProps = {
  readonly ring: AvatarRingDesign;
  readonly box: number;
  readonly room: number;
  readonly decor: boolean;
  readonly className: string;
  readonly children: ReactNode;
  readonly overlay?: RingOverlayOf | undefined;
  /** La marge entre la boîte et l'empreinte de l'avatar : `0` quand le contour est DANS l'empreinte, l'anneau autour sinon. */
  readonly overlayInset?: number;
};

function RingBox({ ring, box, room, decor, className, children, overlay, overlayInset = 0 }: BoxProps) {
  const fit = useDecorFit(ring, box, room, decor);
  const worn = overlay?.(paintedRadius(box, fit)) ?? null;
  const style: CSSProperties = { width: box, height: box };
  if (ring.decor === undefined || fit === null) {
    /* ISOLÉE QUAND ELLE PORTE DES BADGES (#25388) : leur couche (z 2) se peint au-dessus de l'anneau, jamais au-dessus
       de ce qui passe sur la ligne (un en-tête collant, une feuille). */
    return (
      <span data-avatar-ring={ring.key} className={className} style={worn === null ? style : { ...style, isolation: 'isolate' }}>
        <RingArt ring={ring} size={box} />
        <PackLottieLayer lottie={ring.lottie} />
        {children}
        <RingOverlay worn={worn} inset={overlayInset} />
      </span>
    );
  }
  const inner = fit.scale === 1 ? (
    <>
      <PackLottieLayer lottie={ring.lottie} />
      {children}
    </>
  ) : (
    <span className="relative inline-grid size-full place-items-center" style={{ transform: `scale(${fit.scale})` }}>
      <PackLottieLayer lottie={ring.lottie} />
      {children}
    </span>
  );
  return (
    <span data-avatar-ring={ring.key} className={className} style={{ ...style, isolation: 'isolate' }}>
      <RingDecorLayer decor={ring.decor} fit={fit} side="back" />
      {inner}
      <RingDecorLayer decor={ring.decor} fit={fit} side="front" />
      <RingOverlay worn={worn} inset={overlayInset} />
    </span>
  );
}

/**
 * `room` : la place libre (px) que l'hôte garantit autour de la boîte — aucun texte, aucun avatar voisin n'y vit (#15157).
 * `decor` : `false` retire les films illustrés et garde l'anneau fixe — réservé à la cellule de frappe (#16114).
 */
type RingProps = { readonly size: number; readonly room?: number; readonly decor?: boolean; readonly children: ReactNode };

/**
 * Ce que l'avatar PORTE (présence, humeur, cercle, batterie, écoute) : posé par le cadre HORS de ce qu'il peint
 * (#20532), à l'échelle de l'empreinte — jamais réduit avec le visage (#22621).
 */
function RingOverlay({ worn, inset }: { readonly worn: ReactNode; readonly inset: number }) {
  if (worn === null) return null;
  return (
    <span data-avatar-adornments="" className="pointer-events-none absolute block" style={{ inset, zIndex: 2 }}>
      {worn}
    </span>
  );
}

/**
 * Le contour posé AUTOUR de l'avatar (la boîte grandit de `1 / 0,84`). `overlay` : ce que l'avatar porte, que le cadre
 * pose au-dessus de ses films, sur l'empreinte `size` centrée dans la boîte (#25388) — sans lui, un badge peint dans
 * l'avatar passait sous le film de devant d'un cadre illustré.
 */
export function AvatarRing({ ring, size, room = 0, decor = true, overlay, children }: RingProps & { readonly ring: AvatarRingDesign | null; readonly overlay?: RingOverlayOf | undefined }) {
  if (ring === null) return <>{children}</>;
  const box = ringBoxSize(size);
  return (
    <RingBox ring={ring} box={box} room={room} decor={decor} overlay={overlay} overlayInset={(box - size) / 2} className="relative inline-grid place-items-center">
      {children}
    </RingBox>
  );
}

/**
 * **LE CONTOUR DANS L'EMPREINTE DE L'AVATAR** (#10713, #10714) — pour les
 * surfaces à cote FIXE (liste, bulle, participants) : la boîte du contour EST
 * l'empreinte `size`, rien ne grandit, rien ne se décale. Le cercle intérieur du
 * dessin (84 %) reçoit l'avatar, réduit en conséquence. Un anneau de story reste
 * à l'INTÉRIEUR du contour, concentrique (décision porteur du 2026-10-15) : les
 * deux sont visibles, le contour dehors, l'anneau juste dedans.
 */
export const ringedAvatarSize = (footprint: number, hasStoryRing: boolean): number => {
  const hole = Math.floor(footprint * AVATAR_FRACTION);
  return Math.max(1, hasStoryRing ? hole - railRingBox(0) : hole);
};

export function AvatarRingFrame({ ring, size, room = 0, decor = true, overlay, children }: RingProps & { readonly ring: AvatarRingDesign; readonly overlay?: RingOverlayOf | undefined }) {
  return (
    <RingBox ring={ring} box={size} room={room} decor={decor} overlay={overlay} className="relative inline-grid shrink-0 place-items-center">
      {children}
    </RingBox>
  );
}

/** Le filet d'1 px que la capsule de la batterie peint autour d'elle. */
const BATTERY_HAIRLINE = 1;

/**
 * **CE QU'UN AVATAR DÉCORÉ PEINT AU-DELÀ DE SON EMPREINTE, SES BADGES COMPRIS** (#20532, iso
 * `AvatarBadgeLayout.decoratedSpill` iOS) — la marge que l'hôte laisse libre pour que rien ne soit rogné et que rien ne
 * couvre un nom ni un voisin. `outerRadius` : le rayon de ce que le cadre peint (`useRingOuterRadius`) ; sans cadre,
 * `0` : rien ne se réserve là où rien ne se montre.
 */
export const decoratedSpill = (size: number, outerRadius: number | undefined): number => {
  if (outerRadius === undefined) return 0;
  const { mood, battery, rim } = resolveAvatarAdornments({ nominal: size, ...ringRadius(outerRadius) });
  return Math.ceil(Math.max(outerRadius - size / 2, mood.overhang + rim, BATTERY_HAIRLINE - battery.offset.x));
};

/** La même marge quand le cadre tient DANS l'empreinte : une ligne, une bulle, une tuile du rail. */
export const framedSpill = (size: number, framed: boolean): number => decoratedSpill(size, framed ? size / 2 : undefined);

/** Ce qu'il manque à l'air `free` que l'hôte laisse déjà pour contenir un avatar décoré ; `0` sans cadre. */
export const framedReserve = (size: number, framed: boolean, free: number): number => Math.max(0, framedSpill(size, framed) - free);
