import type { ConversationFlags } from '@/lib/api/preferences';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { rowMenuItems, type RowActionId, type RowConversationActions, type RowMenuItem } from './row-actions';
import { swipeEngages } from './swipe';

/**
 * **LA LOI DU BALAYAGE D'UNE LIGNE DE CONVERSATION** (#10580) — miroir de
 * `SwipeableRow` (`packages/MeeshySDK/Sources/MeeshyUI/Primitives/SwipeableRow.swift`)
 * et des couples que `ConversationListView.swift` lui remet. Aucun DOM ici.
 *
 * - bord de DÉBUT (balayage dans le sens de lecture) : épingler ;
 * - bord de FIN : archiver, lu / non lu. Sourdine, Supprimer et « Rendre
 *   obsolète » vivent au menu de l'appui long SEULEMENT (consigne porteur du
 *   2026-11-09, #17243) ;
 * - `ROW_SWIPE_MAX_ACTIONS` par côté, jamais plus.
 *
 * Les actions SONT celles du menu de la ligne (`rowMenuItems`) : même id, même
 * libellé, même glyphe, mêmes conditions (archive imposée, compte requis pour
 * supprimer). Cette loi ne fait que les RANGER par bord.
 *
 * Un décalage est lu dans le SENS DE LECTURE : positif ⇒ le bord de début est
 * révélé, négatif ⇒ le bord de fin.
 */
export const ROW_SWIPE_MAX_ACTIONS = 3;
export const ROW_SWIPE_CELL = 76;
/** Ce que la ligne cède au plus, passé ses boutons, si loin que tire le doigt (#26778). Mêmes valeurs que `SwipeRowRules` (iOS). */
export const ROW_SWIPE_STRETCH_LIMIT = 48;
/** La part du doigt suivie au premier pixel passé les boutons ; elle ne fait que baisser ensuite. */
export const ROW_SWIPE_STRETCH_STIFFNESS = 0.3;
export const ROW_SWIPE_SNAP_FRACTION = 0.35;
/** En px/s, dans le sens de lecture. */
export const ROW_SWIPE_SNAP_VELOCITY = 450;
/**
 * LE BALAYAGE COMPLET (#26085) — forcer au-delà des boutons arme l'action du
 * bord et la déclenche au lâcher. Mêmes valeurs que `SwipeRowRules` (iOS) et
 * `SwipeRowLaw` (Android).
 */
export const ROW_SWIPE_FULL_MARGIN = 56;
export const ROW_SWIPE_FULL_FRACTION = 0.5;
export const ROW_SWIPE_FULL_CAP = 280;
const FLICK_OPEN_DISTANCE = 20;
const FLICK_CLOSE_DISTANCE = 10;

export type RowSwipeEdge = 'leading' | 'trailing';

/**
 * Dans l'ordre depuis le BORD : la première est la première révélée. La table
 * peut dépasser le plafond : `ROW_SWIPE_YIELDS` la ramène. La sourdine, la
 * suppression et « Rendre obsolète » ne se balaient plus (consigne porteur,
 * #17243) : elles restent au menu de l'appui long, avec leurs confirmations.
 */
export const ROW_SWIPE_EDGES: Readonly<Record<RowSwipeEdge, readonly RowActionId[]>> = {
  leading: ['pin'],
  trailing: ['archive', 'read'],
};

/** L'action qui cède sa place quand un bord dépasse `ROW_SWIPE_MAX_ACTIONS` (iOS : `ConversationTrailingSwipe.plan`). */
export const ROW_SWIPE_YIELDS: RowActionId = 'read';

export type RowSwipeSides = Readonly<Record<RowSwipeEdge, readonly RowMenuItem[]>>;

export function conversationRowSwipeSides(params: {
  readonly flags: ConversationFlags;
  readonly unread: boolean;
  readonly language: InterfaceLanguage;
  readonly canDelete: boolean;
  /** Les verdicts du rôle : aucun n'ajoute d'entrée au balayage (#17243). */
  readonly actions?: RowConversationActions;
}): RowSwipeSides {
  const menu = rowMenuItems(params);
  const side = (edge: RowSwipeEdge): readonly RowMenuItem[] => {
    const items = ROW_SWIPE_EDGES[edge].flatMap((id) => menu.filter((item) => item.id === id));
    if (items.length <= ROW_SWIPE_MAX_ACTIONS) return items;
    return items.filter((item) => item.id !== ROW_SWIPE_YIELDS).slice(0, ROW_SWIPE_MAX_ACTIONS);
  };
  return { leading: side('leading'), trailing: side('trailing') };
}

export type RowSwipeWidths = Readonly<Record<RowSwipeEdge, number>>;

export function rowSwipeWidths(sides: RowSwipeSides): RowSwipeWidths {
  return { leading: sides.leading.length * ROW_SWIPE_CELL, trailing: sides.trailing.length * ROW_SWIPE_CELL };
}

/**
 * Un glissé HORIZONTAL FRANC — la loi du dépôt (`swipeEngages`, 3:1 au-delà de
 * 22 px), pas une seconde : sinon le geste appartient au défilement et au
 * tirer-pour-rafraîchir.
 */
export function rowSwipeEngages(dx: number, dy: number): boolean {
  return swipeEngages(dx, dy, 'normal');
}

/**
 * Le décalage à peindre : la ligne suit le doigt jusqu'au dernier bouton, puis freine de plus en plus sans jamais
 * atteindre `ROW_SWIPE_STRETCH_LIMIT`. Un côté sans action freine dès le premier pixel. Le balayage complet s'arme à la
 * distance du DOIGT (`rowSwipeArmed`), jamais à celle de la ligne freinée.
 */
export function rowSwipeOffset(params: { readonly base: number; readonly dx: number; readonly widths: RowSwipeWidths }): number {
  const position = params.base + params.dx;
  const zone = position > 0 ? params.widths.leading : params.widths.trailing;
  const excess = Math.abs(position) - zone;
  if (excess <= 0) return position;
  const stretch = ROW_SWIPE_STRETCH_LIMIT * (1 - 1 / ((excess * ROW_SWIPE_STRETCH_STIFFNESS) / ROW_SWIPE_STRETCH_LIMIT + 1));
  return position > 0 ? zone + stretch : -(zone + stretch);
}

/** La distance qui arme l'action du bord : la moitié de la ligne, plafonnée, et toujours nettement au-delà des boutons. */
export function rowSwipeFullDistance({ zone, rowWidth }: { readonly zone: number; readonly rowWidth: number }): number {
  return Math.max(zone + ROW_SWIPE_FULL_MARGIN, Math.min(rowWidth * ROW_SWIPE_FULL_FRACTION, ROW_SWIPE_FULL_CAP));
}

/** Le bord dont l'action partirait si le doigt se levait ici. Seule la DISTANCE arme : un coup sec ne déclenche jamais. */
export function rowSwipeArmed(params: {
  readonly base: number;
  readonly dx: number;
  readonly widths: RowSwipeWidths;
  readonly rowWidth: number;
}): RowSwipeEdge | null {
  const raw = params.base + params.dx;
  const edge: RowSwipeEdge = raw > 0 ? 'leading' : 'trailing';
  const zone = params.widths[edge];
  if (zone === 0) return null;
  return Math.abs(raw) >= rowSwipeFullDistance({ zone, rowWidth: params.rowWidth }) ? edge : null;
}

/**
 * Où la ligne se pose quand le doigt se lève : `0` (fermée), la largeur du
 * bord de début, ou l'opposé de celle du bord de fin. `dx` et `velocity` sont
 * lus dans le sens de lecture.
 */
export function rowSwipeSettle(params: {
  readonly base: number;
  readonly dx: number;
  readonly velocity: number;
  readonly widths: RowSwipeWidths;
}): number {
  const { base, dx, velocity, widths } = params;
  if (base !== 0) {
    const closing = -Math.sign(base) * dx;
    const closingVelocity = -Math.sign(base) * velocity;
    const closes =
      closing > Math.abs(base) * ROW_SWIPE_SNAP_FRACTION || (closing > FLICK_CLOSE_DISTANCE && closingVelocity > ROW_SWIPE_SNAP_VELOCITY);
    return closes ? 0 : base;
  }
  const opens = (distance: number, speed: number, zone: number): boolean =>
    zone > 0 && (distance > zone * ROW_SWIPE_SNAP_FRACTION || (distance > FLICK_OPEN_DISTANCE && speed > ROW_SWIPE_SNAP_VELOCITY));
  if (opens(dx, velocity, widths.leading)) return widths.leading;
  if (opens(-dx, -velocity, widths.trailing)) return -widths.trailing;
  return 0;
}

/** Les trois propriétés personnalisées d'une image du balayage (#11314). */
export type RowSwipePaint = {
  /** Le déplacement physique du contenu, signé. */
  readonly swipe: string;
  /** La largeur découverte, toujours positive. */
  readonly reveal: string;
  /** Où le conteneur d'actions attend hors de la ligne : `-100%` à gauche, `100%` à droite. `null` à l'arrêt : il garde le côté qu'il avait. */
  readonly hide: string | null;
};

/**
 * Le décalage voyage en `translate` : le conteneur d'actions occupe la largeur
 * de la ligne, attend HORS d'elle (`hide`) et glisse de `swipe` — jamais une
 * largeur qui change — pendant que sa piste glisse de l'inverse et reste
 * clouée au bord de l'écran, comme les fonds fixes de `SwipeableRow.swift`. Le côté se lit au signe PHYSIQUE du déplacement
 * (`offset × sign`, `sign` valant −1 en RTL) ; à zéro il ne change pas, pour que
 * la fermeture glisse vers le bord d'où l'ouverture est venue.
 */
export function rowSwipePaint({ offset, sign }: { readonly offset: number; readonly sign: 1 | -1 }): RowSwipePaint {
  const physical = offset * sign;
  return {
    swipe: `${physical}px`,
    reveal: `${Math.abs(offset)}px`,
    hide: physical === 0 ? null : physical > 0 ? '-100%' : '100%',
  };
}

/** La part découverte de la zone du côté tiré, bornée à [0, 1] : la cellule grandit de 0,4 à 1 et s'opacifie avec elle (`SwipeableRow.swift:199-216`). */
export function rowSwipeProgress({ offset, widths }: { readonly offset: number; readonly widths: RowSwipeWidths }): number {
  const zone = offset > 0 ? widths.leading : widths.trailing;
  if (offset === 0 || zone === 0) return 0;
  return Math.min(Math.abs(offset) / zone, 1);
}
