import type { CardNameMask } from './imager-identity';
import type { CardKind } from './imager-kind';
import type { CardFraming } from './message-card-framing';

/**
 * **CE QU'UNE CARTE D'EXPORT PEINT** — le vocabulaire commun de la mise en
 * page (`message-card-layout.ts`, `message-card-frame.ts`,
 * `message-card-media.ts`) et de la peinture (`message-card-paint.ts`). Une
 * opération est une donnée : la loi la calcule sans canvas, le peintre la
 * rend sans rien décider.
 */

/** Un nom masqué dans une ligne : ses caractères `from` à `to` — « Anonyme », jamais le vrai nom. */
export type CardTextMask = { readonly kind: CardNameMask; readonly from: number; readonly to: number };

/** Les masques d'une ligne une fois celle-ci coupée ou précédée de quelque chose. */
export const movedMasks = (masks: readonly CardTextMask[], shift: number, length: number): readonly CardTextMask[] =>
  masks.flatMap((mask) => {
    const [from, to] = [mask.from + shift, Math.min(length, mask.to + shift)];
    return from < to ? [{ ...mask, from, to }] : [];
  });

export type CardTextOp = {
  readonly kind: 'text';
  readonly text: string;
  readonly x: number;
  /** La ligne de base — ou le CENTRE du texte quand il est tourné (`rotate`). */
  readonly y: number;
  readonly font: string;
  readonly color: string;
  readonly align: 'left' | 'right' | 'center';
  readonly direction: 'ltr' | 'rtl';
  /** Une rotation autour de (`x`, `y`), en radians — l'en-tête couché de l'onglet Frame. */
  readonly rotate?: number;
  /** Une ligne qui appartient à un bloc (un lien) : une maquette centrée ne la déplace pas. */
  readonly pinned?: true;
  /** Les noms masqués de la ligne — absent : tout se lit. */
  readonly masks?: readonly CardTextMask[];
};

/** Le rayon de chaque coin — haut gauche, haut droit, bas droit, bas gauche. */
export type CardCorners = readonly [number, number, number, number];

export type CardBarOp = {
  readonly kind: 'bar';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly color: string;
};

/** Un trait horizontal — interrompu par un cercle au milieu quand `radius` > 0. */
export type CardSeparatorOp = {
  readonly kind: 'separator';
  readonly x1: number;
  readonly x2: number;
  readonly y: number;
  readonly radius: number;
  readonly color: string;
  readonly dash: readonly number[];
  readonly lineWidth: number;
};

/** Une bulle : un rectangle arrondi sous un bloc de texte. */
export type CardPanelOp = {
  readonly kind: 'panel';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  /** Des coins différents l'un de l'autre — absent : `radius` partout. */
  readonly corners?: CardCorners;
  readonly color: string;
};

export type CardDotOp = {
  readonly kind: 'dot';
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly color: string;
  /** Une marque de l'image FIXE (le bouton « lecture » posé sur une vidéo) : un export animé ne la peint pas, la vidéo y joue. */
  readonly still?: true;
};

/** Le triangle « lecture » d'un média temporel, centré sur (`x`, `y`). */
export type CardPlayOp = {
  readonly kind: 'play';
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly color: string;
  readonly still?: true;
};

/** Le glyphe d'un lien : deux maillons, centrés sur (`x`, `y`). */
export type CardChainOp = { readonly kind: 'chain'; readonly x: number; readonly y: number; readonly size: number; readonly color: string };

/** Un glyphe du kit, centré sur (`x`, `y`) : le type d'un contenu, ou l'un de ses compteurs. */
export type CardGlyphId = CardKind | 'likes' | 'favorites';
export type CardGlyphOp = { readonly kind: 'glyph'; readonly glyph: CardGlyphId; readonly x: number; readonly y: number; readonly size: number; readonly color: string };

/** Un voile qui s'efface de haut en bas, de `from` à `to`. */
export type CardFadeOp = {
  readonly kind: 'fade';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly corners: CardCorners;
  readonly from: string;
  readonly to: string;
};

/**
 * UNE PIÈCE VISUELLE — l'image, ou la PREMIÈRE image d'une vidéo, posée en
 * « cover » dans son cadre. `index` désigne la pièce dans `MessageCardInput.media` :
 * le peintre reçoit les sources décodées à part, la loi n'en connaît que les dimensions.
 */
export type CardMediaOp = {
  readonly kind: 'media';
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
  readonly corners?: CardCorners;
  readonly video: boolean;
  /** Son cadrage (#18805) — absent : centré, au plus juste. */
  readonly framing?: CardFraming;
  /** Un STICKER : posé ajusté dans son cadre, sans clip ni fond — jamais coupé. */
  readonly contain?: true;
};

/**
 * L'ONDE D'UN AUDIO — des barres régulières, `peaks` entre 0 et 1. `mirror`
 * les dresse de part et d'autre de l'axe (le style « spectre »). Pendant un
 * export animé, les barres déjà JOUÉES prennent `color`, les autres `dim`.
 */
export type CardWaveOp = {
  readonly kind: 'wave';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly peaks: readonly number[];
  readonly mirror: boolean;
  readonly color: string;
  readonly dim: string;
};

export type CardOp = CardTextOp | CardBarOp | CardSeparatorOp | CardPanelOp | CardDotOp | CardPlayOp | CardChainOp | CardGlyphOp | CardFadeOp | CardMediaOp | CardWaveOp;
