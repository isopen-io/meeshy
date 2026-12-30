/**
 * **LA COTE DU PLATEAU DES STORIES — ET CE QU'ELLE GOUVERNE** (#6133).
 *
 * **La cote iOS gouverne l'AVATAR, jamais la cellule.** `AvatarContext.size`
 * (`packages/MeeshySDK/Sources/MeeshyUI/Primitives/MeeshyAvatar.swift:46-52`)
 * est la taille du VISAGE : `.storyTray` = 88, `.storyTrayCompact` = 36.
 * L'anneau de story se dessine AUTOUR de lui (`ringSize = size + 6`,
 * `MeeshyAvatar.swift:165`), et la cellule se COMPOSE ensuite : l'anneau plus
 * la respiration de son libellé au grand plateau (`StoryRingCell`,
 * `.frame(width: 96)`, `StoryTrayView.swift:289`), l'anneau seul dans la bande
 * épinglée (« avatar de 36 pt + 6 pt d'anneau de story et sa respiration »,
 * `CollapsibleHeaderMetrics.pinnedBandHeight`).
 *
 * **Pourquoi l'écrire ici, une fois.** La première écriture du web faisait
 * valoir la cote iOS sur la CELLULE — `round(size × 1.222)`, avatar 72 →
 * cellule 88. Ce n'était pas une lecture d'iOS mais un rapport inventé : il
 * donnait 88 à la bonne case pour la mauvaise raison, et 37 au lieu de 42 à la
 * bande. Deux sessions l'ont rederivé à chaque revue, jusqu'au conflit de
 * #6100. Le grief de #6080 contre un grand avatar (« un huitième de l'écran pour
 * trois entrées ») ne tient plus depuis #6103 : le plateau SORT du champ au
 * défilement, et c'est la bande compacte qui le relaie — dans sa propre
 * rangée, sous celle du titre, depuis #24573 (`PINNED_BAND_HEIGHT`,
 * `lib/lens/pinned-rail.ts`).
 *
 * **Ce fichier ne peint rien.** `StoryTile` (`story-rail.tsx`) peint la loi,
 * dans les deux géographies, sur le Flux comme sur la liste — le MÊME
 * composant avec la MÊME cote. La tuile de CONVERSATION qui vivait ici
 * (`RailTile`) n'avait plus aucun appelant depuis la fusion #6080 ↔ #6103 : ses
 * témoins mesuraient une cellule qu'aucun écran ne montrait, et elle est
 * retirée avec eux.
 */

import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

/** `AvatarContext.storyTray` — l'avatar du grand plateau. */
export const RAIL_TILE_GRANDE = 88;

/** `AvatarContext.storyTrayCompact` — l'avatar de la bande épinglée. */
export const RAIL_TILE_COMPACT = 36;

/** `ringSize = size + 6` : l'anneau déborde l'avatar de 3 px de chaque côté. */
const RING_OUTSET = 6;

/** `StoryRingCell` — la largeur du libellé sous l'anneau du grand plateau. */
const GRANDE_LABEL_FRAME = 96;

/** Charte, dimension 5 — cibles de 44 px au moins. */
export const MIN_TOUCH_TARGET = 44;

/** L'air du rail : entre deux cellules, au-dessus et au-dessous des anneaux du grand plateau, entre l'anneau et son nom. */
export const RAIL_AIR = { gap: 8, block: 8, label: 4 } as const;

/**
 * Le rayon que peint un cadre, prêt à RÉPANDRE dans la loi des badges (`resolveAvatarAdornments`) : aucune clé sans cadre,
 * donc la place d'un avatar nu (#20532).
 */
export const ringRadius = (outerRadius: number | undefined): { readonly outerRadius?: number } => (outerRadius === undefined ? {} : { outerRadius });

export const railRingBox = (size: number): number => size + RING_OUTSET;

export const railCellWidth = (size: number, showsLabel: boolean): number =>
  showsLabel ? Math.max(railRingBox(size), GRANDE_LABEL_FRAME) : railRingBox(size);

/**
 * La marge NÉGATIVE qui porte la cible tactile à 44 sans élargir la case :
 * la bande épinglée mesure 42, son lien s'étend d'un pixel de chaque côté.
 */
export const railHitPad = (cell: number): number => Math.max(0, (MIN_TOUCH_TARGET - cell) / 2);

/**
 * Le trait de l'anneau — `ringWidth` d'iOS (`MeeshyAvatar.swift:167-175`) :
 * 0,7 au grand plateau, 1,5 à la bande, DOUBLÉ pour une story non vue
 * (`lineWidth: context.ringWidth * 2`). Un trait sous le pixel ne se peint pas
 * sur tous les écrans : le plancher est le filet de 1 px.
 */
export const railStroke = (size: number, unseen: boolean): number => {
  const ringWidth = size === RAIL_TILE_GRANDE ? 0.7 : 1.5;
  return Math.max(1, Math.round(ringWidth * (unseen ? 2 : 1) * 10) / 10);
};

/**
 * **LA PASTILLE D'HUMEUR D'UNE TUILE DU RAIL LIT LA LOI DES ORNEMENTS** (#22621) — la même que sur une ligne de
 * liste ou une fiche : une humeur n'a pas une taille par écran. La tuile de soi donne ce diamètre à ses DEUX
 * pastilles (créer, humeur), qui restent jumelles ; leurs cibles tactiles gardent 44. `inset` : leur place au bord de
 * la boîte de l'anneau — `0` sans cadre ; sous un cadre, la loi les écarte hors de lui (#20532).
 */
export const railMoodBadge = (size: number, outerRadius?: number): { readonly side: number; readonly glyph: number; readonly rim: number; readonly inset: number } => {
  const { mood, rim } = resolveAvatarAdornments({ nominal: size, ...ringRadius(outerRadius) });
  return { side: Math.round(mood.side), glyph: Math.round(mood.glyph), rim, inset: outerRadius === undefined ? 0 : Math.round(RING_OUTSET / 2 - mood.overhang) };
};

/**
 * **LA PLACE QUE LE RAIL GARDE AUX CADRES ET À LEURS BADGES** (#20532, iso `StoryEntryMetrics.railReserve`) — `spill` :
 * ce que l'avatar décoré peint au-delà de son empreinte (`decoratedSpill`). Le haut et le bas se réservent pour le rail
 * ENTIER, sur le plus grand débord : visages et noms restent alignés. Les côtés ne s'écartent que pour la tuile
 * décorée, chacune prenant la moitié de l'écart commun : deux cadres voisins ne se croisent pas.
 */
export const railBlockReserve = (spill: number): { readonly top: number; readonly bottom: number } => ({
  top: Math.max(0, spill - RING_OUTSET / 2 - RAIL_AIR.block),
  bottom: Math.max(0, spill - RING_OUTSET / 2 - RAIL_AIR.label),
});

export const railSideReserve = (size: number, showsLabel: boolean, spill: number): number =>
  Math.max(0, spill - (railCellWidth(size, showsLabel) - size) / 2 - RAIL_AIR.gap / 2);
