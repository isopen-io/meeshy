import { cardLinkFace, type CardLinkForm, type CardLinkPlace, type CardLinkPreview } from './imager-link';
import { layoutContentCard, type CardLinkContent } from './message-card-content-card';
import type { CardOp } from './message-card-ops';
import { canvasFont, type CardPalette } from './message-card-templates';
import { textDirection, truncateLines, wrapText, type Measure } from './message-card-text';

/**
 * **LE BLOC D'UN LIEN SUR UNE CARTE** (#25964) — LOI PURE, contrat
 * `docs/product/imager-vue-finale.md` § 4 : la carte d'un contenu Meeshy
 * (`message-card-content-card.ts`), pastille, carte ou bannière, dans la
 * colonne de la réponse. Le lien « en fond » donne son image à toute la carte et
 * laisse sa pastille ici.
 *
 * LE BLOC TIENT DANS LA PLACE QU'ON LUI LAISSE (`room`) : l'image de la bannière
 * rétrécit d'abord, puis la bannière cède à la carte, et la carte à la pastille.
 * Le texte de la réponse n'est jamais poussé hors de la carte.
 */
export type CardLinkInput = {
  readonly form: Exclude<CardLinkForm, 'text'>;
  readonly place: CardLinkPlace;
  readonly host: string;
  readonly address: string;
  readonly preview: CardLinkPreview | null;
  /** Le rang des pixels de l'image d'aperçu parmi les sources du peintre — `null` : aucune. */
  readonly image: number | null;
  /** Le contenu Meeshy que le lien désigne — absent : un site, ou un contenu qui ne se lit pas. */
  readonly content?: CardLinkContent | null;
  /** Le rang de l'avatar de son auteur. */
  readonly avatar?: number | null;
};

export type CardLinkBlock = {
  readonly width: number;
  readonly height: number;
  /** Les opérations du bloc, son coin haut gauche posé en (`x`, `y`). */
  readonly place: (x: number, y: number) => readonly CardOp[];
};

export const LINK_BLOCK_GAP = 28;

export const LINK_CHIP_HEIGHT = 76;
const CHIP_PAD = 28;
const CHIP_GLYPH = 34;
const CHIP_GAP = 16;
const CARD_HEIGHT = 184;
const RADIUS = 32;
const PAD = 28;
const BANNER_RATIO = 0.525;
const BANNER_SHARE = 0.42;
const BANNER_IMAGE_MIN = 120;

type Corners = readonly [number, number, number, number];

type Params = {
  readonly link: CardLinkInput;
  readonly width: number;
  /** La hauteur que le bloc peut prendre, et la hauteur utile de la carte. */
  readonly room: number;
  readonly budget: number;
  readonly palette: CardPalette;
  readonly rtl: boolean;
  readonly measure: Measure;
};

type Line = { readonly text: string; readonly size: number; readonly lineHeight: number; readonly font: string; readonly color: string };

const native = (size: number, weight: number): string => canvasFont({ family: null, weight, style: 'normal' }, size);

const fitted = (text: string, count: number, width: number, font: string, measure: Measure): readonly string[] =>
  truncateLines(wrapText(text, width, font, measure), count, width, font, measure);

/** L'encre qui se lit sur l'accent : blanche, ou sombre sur un accent clair. */
export function inkOn(color: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (hex === undefined) return '#FFFFFF';
  const channel = (at: number): number => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4) > 0.4 ? '#0F172A' : '#FFFFFF';
}

function written(lines: readonly Line[], at: { readonly x: number; readonly y: number; readonly rtl: boolean }): readonly CardOp[] {
  return lines.map((line, index): CardOp => {
    const above = lines.slice(0, index).reduce((sum, one) => sum + one.lineHeight, 0);
    return {
      kind: 'text',
      text: line.text,
      x: at.x,
      y: at.y + above + Math.round((line.lineHeight + line.size * 0.72) / 2),
      font: line.font,
      color: line.color,
      align: at.rtl ? 'right' : 'left',
      direction: textDirection(line.text),
      pinned: true,
    };
  });
}

const heightOf = (lines: readonly Line[]): number => lines.reduce((sum, line) => sum + line.lineHeight, 0);

function chipBlock({ link, width, palette, rtl, measure }: Params): CardLinkBlock {
  const font = native(30, 600);
  const chrome = 2 * CHIP_PAD + CHIP_GLYPH + CHIP_GAP;
  const title = cardLinkFace(link, link.preview);
  const label = title.title === title.host ? link.address : title.title;
  const [text = label] = fitted(label, 1, width - chrome, font, measure);
  const wide = Math.min(width, Math.ceil(measure(text, font)) + chrome);
  return {
    width: wide,
    height: LINK_CHIP_HEIGHT,
    place: (x, y) => {
      const middle = y + LINK_CHIP_HEIGHT / 2;
      const start = rtl ? x + wide - CHIP_PAD : x + CHIP_PAD;
      const toward = rtl ? -1 : 1;
      return [
        { kind: 'panel', x, y, width: wide, height: LINK_CHIP_HEIGHT, radius: LINK_CHIP_HEIGHT / 2, color: palette.quotePanel },
        { kind: 'chain', x: start + (toward * CHIP_GLYPH) / 2, y: middle, size: CHIP_GLYPH, color: palette.accent },
        ...written([{ text, size: 30, lineHeight: LINK_CHIP_HEIGHT, font, color: palette.replyInk }], { x: start + toward * (CHIP_GLYPH + CHIP_GAP), y, rtl }),
      ];
    },
  };
}

function cardLines({ link, palette, measure }: Params, width: number): readonly Line[] {
  const face = cardLinkFace(link, link.preview);
  const title = native(34, 700);
  const detail = native(26, 400);
  const host = native(26, 600);
  return [
    ...fitted(face.title, 2, width, title, measure).map((text) => ({ text, size: 34, lineHeight: 44, font: title, color: palette.replyInk })),
    ...(face.detail === null ? [] : fitted(face.detail, 1, width, detail, measure).map((text) => ({ text, size: 26, lineHeight: 36, font: detail, color: palette.quoteInk }))),
    ...(face.host === face.title ? [] : fitted(face.host, 1, width, host, measure).map((text) => ({ text, size: 26, lineHeight: 36, font: host, color: palette.quoteInk }))),
  ];
}

function cardBlock(params: Params): CardLinkBlock {
  const { link, width, palette, rtl } = params;
  const lines = cardLines(params, width - CARD_HEIGHT - 2 * PAD);
  const corners: Corners = rtl ? [0, RADIUS, RADIUS, 0] : [RADIUS, 0, 0, RADIUS];
  return {
    width,
    height: CARD_HEIGHT,
    place: (x, y) => {
      const lead = { x: rtl ? x + width - CARD_HEIGHT : x, y, width: CARD_HEIGHT, height: CARD_HEIGHT };
      const visual: readonly CardOp[] =
        link.image === null
          ? [
              { kind: 'panel', ...lead, radius: RADIUS, corners, color: palette.accent },
              { kind: 'text', text: cardLinkFace(link, link.preview).monogram, x: lead.x + CARD_HEIGHT / 2, y: y + CARD_HEIGHT / 2 + 26, font: native(72, 800), color: inkOn(palette.accent), align: 'center', direction: 'ltr' },
            ]
          : [{ kind: 'media', index: link.image, ...lead, radius: RADIUS, corners, video: false }];
      return [
        { kind: 'panel', x, y, width, height: CARD_HEIGHT, radius: RADIUS, color: palette.quotePanel },
        ...visual,
        ...written(lines, { x: rtl ? lead.x - PAD : lead.x + CARD_HEIGHT + PAD, y: y + (CARD_HEIGHT - heightOf(lines)) / 2, rtl }),
      ];
    },
  };
}

function bannerLines({ link, width, palette, measure }: Params): readonly Line[] {
  const face = cardLinkFace(link, link.preview);
  const room = width - 2 * PAD;
  const host = native(26, 600);
  const title = native(36, 700);
  const detail = native(28, 400);
  return [
    ...(face.host === face.title ? [] : fitted(face.host, 1, room, host, measure).map((text) => ({ text, size: 26, lineHeight: 38, font: host, color: palette.quoteInk }))),
    ...fitted(face.title, 2, room, title, measure).map((text) => ({ text, size: 36, lineHeight: 46, font: title, color: palette.replyInk })),
    ...(face.detail === null ? [] : fitted(face.detail, 2, room, detail, measure).map((text) => ({ text, size: 28, lineHeight: 38, font: detail, color: palette.quoteInk }))),
  ];
}

/** La bannière — `null` quand il n'y a pas d'image, ou pas la place d'en montrer une. */
function bannerBlock(params: Params): CardLinkBlock | null {
  const { link, width, room, budget, palette, rtl } = params;
  const { image } = link;
  const lines = bannerLines(params);
  const below = heightOf(lines) + 2 * PAD;
  const picture = Math.min(Math.round(width * BANNER_RATIO), Math.round(budget * BANNER_SHARE), Math.floor(room - below));
  if (image === null || picture < BANNER_IMAGE_MIN) return null;
  return {
    width,
    height: picture + below,
    place: (x, y) => [
      { kind: 'panel', x, y, width, height: picture + below, radius: RADIUS, color: palette.quotePanel },
      { kind: 'media', index: image, x, y, width, height: picture, radius: RADIUS, corners: [RADIUS, RADIUS, 0, 0], video: false },
      ...written(lines, { x: rtl ? x + width - PAD : x + PAD, y: y + picture + PAD, rtl }),
    ],
  };
}

export function layoutCardLink(params: Params): CardLinkBlock {
  const { form } = params.link;
  if (form === 'content' && params.link.content != null) {
    const block = layoutContentCard({ ...params, content: params.link.content, image: params.link.image, avatar: params.link.avatar ?? null });
    if (block !== null) return block;
  }
  if (form === 'chip' || form === 'backdrop') return chipBlock(params);
  const banner = form === 'banner' ? bannerBlock(params) : null;
  return banner ?? (params.room >= CARD_HEIGHT ? cardBlock(params) : chipBlock(params));
}
