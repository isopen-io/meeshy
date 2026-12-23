import type { CardKind } from './imager-kind';
import type { CardOp } from './message-card-ops';
import { canvasFont, type CardPalette } from './message-card-templates';
import { textDirection, type Measure } from './message-card-text';

/**
 * **LA PASTILLE DU TYPE** (#25964) — LOI PURE, `docs/product/imager-vue-finale.md`
 * § 8 : Post, Réel, Story, Humeur ou Commentaire, en icône, en mot, ou les deux.
 */
export type CardKindInput = { readonly kind: CardKind; readonly icon: boolean; /** Le mot, déjà traduit — `null` : l'icône seule. */ readonly label: string | null };

export const KIND_HEIGHT = 52;
export const KIND_GAP = 28;
const PAD = 20;
const GLYPH = 28;
const GAP = 12;
const SIZE = 26;

export function layoutKind({ kind, palette, rtl, measure }: { readonly kind: CardKindInput; readonly palette: CardPalette; readonly rtl: boolean; readonly measure: Measure }): {
  readonly width: number;
  readonly place: (x: number, y: number) => readonly CardOp[];
} {
  const font = canvasFont({ family: null, weight: 600, style: 'normal' }, SIZE);
  const { label } = kind;
  const word = label === null ? 0 : Math.ceil(measure(label, font));
  const lead = kind.icon ? GLYPH + (label === null ? 0 : GAP) : 0;
  const width = 2 * PAD + lead + word;
  return {
    width,
    place: (x, y) => {
      const start = rtl ? x + width - PAD : x + PAD;
      const toward = rtl ? -1 : 1;
      const middle = y + KIND_HEIGHT / 2;
      return [
        { kind: 'panel', x, y, width, height: KIND_HEIGHT, radius: KIND_HEIGHT / 2, color: palette.quotePanel },
        ...(kind.icon ? [{ kind: 'glyph' as const, glyph: kind.kind, x: start + (toward * GLYPH) / 2, y: middle, size: GLYPH, color: palette.accent }] : []),
        ...(label === null
          ? []
          : [{ kind: 'text' as const, text: label, x: start + toward * lead, y: middle + Math.round(SIZE * 0.36), font, color: palette.quoteInk, align: rtl ? ('right' as const) : ('left' as const), direction: textDirection(label), pinned: true as const }]),
      ];
    },
  };
}
