import type { CardKind } from './imager-kind';
import type { CardLinkBlock } from './message-card-link-block';
import type { CardCorners, CardGlyphId, CardOp } from './message-card-ops';
import { canvasFont, type CardPalette } from './message-card-templates';
import { textDirection, truncateLines, wrapText, type Measure } from './message-card-text';
import { formatMediaTime } from '@/lib/view/seek-track';

/**
 * **LA CARTE D'UN CONTENU MEESHY, SUR UNE CARTE IMAGER** (#25964) — LOI PURE,
 * `docs/product/imager-vue-finale.md` § 4 : la face qu'une publication a dans une
 * conversation et sur une scène (`content-link-card.tsx`), rendue en opérations.
 *
 * Ce qui tient au LECTEUR ou à l'instant n'y est pas : ni heure relative, ni
 * « aimé », ni commande. Son visuel rétrécit pour laisser sa place au texte ;
 * sous `VISUAL_MIN`, la loi rend `null` et l'appelant peint la carte ordinaire.
 */
export type CardLinkContent = {
  readonly kind: CardKind;
  /** Le mot du type, déjà traduit. */
  readonly label: string;
  readonly author: string;
  readonly initials: string;
  /** Le texte SERVI au lecteur. */
  readonly text: string | null;
  /** Largeur / hauteur du visuel, déjà bornée. */
  readonly ratio: number;
  /** Une vidéo, et sa durée si on la connaît. */
  readonly video: { readonly durationMs: number | null } | null;
  /** Un son seul, et sa durée si on la connaît. */
  readonly sound: { readonly durationMs: number | null } | null;
  readonly likes: number;
  readonly favorites: number;
};

type Params = {
  readonly content: CardLinkContent;
  readonly image: number | null;
  readonly avatar: number | null;
  readonly width: number;
  readonly room: number;
  readonly budget: number;
  readonly palette: CardPalette;
  readonly rtl: boolean;
  readonly measure: Measure;
};

const RADIUS = 32;
const PAD = 28;
const AVATAR = 56;
const VISUAL_MIN = 320;
const VISUAL_SHARE = 0.62;
const VEIL = 128;
const TEXT_SIZE = 30;
const TEXT_LINE = 42;
const NAME_SIZE = 28;
const PILL = 40;
const PILL_GLYPH = 22;
const PLAYER = 88;
const STAT = 26;
const WHITE = '#FFFFFF';
const ON_MEDIA = 'rgba(0, 0, 0, 0.38)';
const PEAKS = Array.from({ length: 32 }, (_, i) => 0.3 + 0.7 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6)));

const native = (size: number, weight: number): string => canvasFont({ family: null, weight, style: 'normal' }, size);

type At = { readonly x: number; readonly y: number };

/** Avatar, nom et type : le bandeau du haut, sur le visuel ou sur le panneau. */
function bandOps({ content, avatar, width, palette, rtl, measure }: Params, at: At, inks: { readonly name: string; readonly pill: string; readonly pillInk: string }): readonly CardOp[] {
  const toward = rtl ? -1 : 1;
  const start = rtl ? at.x + width - PAD : at.x + PAD;
  const end = rtl ? at.x + PAD : at.x + width - PAD;
  const middle = at.y + PAD + AVATAR / 2;
  const pillFont = native(22, 600);
  const pillWidth = PILL_GLYPH + 8 + Math.ceil(measure(content.label, pillFont)) + 32;
  const nameFont = native(NAME_SIZE, 600);
  const room = Math.max(40, width - 2 * PAD - AVATAR - 16 - pillWidth - 16);
  const [name = content.author] = truncateLines(wrapText(content.author, room, nameFont, measure), 1, room, nameFont, measure);
  const pillX = rtl ? end : end - pillWidth;
  const pillStart = rtl ? pillX + pillWidth - 16 : pillX + 16;
  const face: readonly CardOp[] =
    avatar === null
      ? [
          { kind: 'dot', x: start + (toward * AVATAR) / 2, y: middle, radius: AVATAR / 2, color: palette.accent },
          { kind: 'text', text: content.initials, x: start + (toward * AVATAR) / 2, y: middle + 9, font: native(24, 700), color: WHITE, align: 'center', direction: 'ltr' },
        ]
      : [{ kind: 'media', index: avatar, x: rtl ? start - AVATAR : start, y: middle - AVATAR / 2, width: AVATAR, height: AVATAR, radius: AVATAR / 2, video: false }];
  return [
    ...face,
    { kind: 'text', text: name, x: start + toward * (AVATAR + 16), y: middle + 10, font: nameFont, color: inks.name, align: rtl ? 'right' : 'left', direction: textDirection(name), pinned: true },
    { kind: 'panel', x: pillX, y: middle - PILL / 2, width: pillWidth, height: PILL, radius: PILL / 2, color: inks.pill },
    { kind: 'glyph', glyph: content.kind, x: pillStart + (toward * PILL_GLYPH) / 2, y: middle, size: PILL_GLYPH, color: inks.pillInk },
    { kind: 'text', text: content.label, x: pillStart + toward * (PILL_GLYPH + 8), y: middle + 8, font: pillFont, color: inks.pillInk, align: rtl ? 'right' : 'left', direction: textDirection(content.label), pinned: true },
  ];
}

const figuresOf = (content: CardLinkContent): readonly { readonly glyph: CardGlyphId; readonly value: number }[] =>
  [{ glyph: 'likes' as const, value: content.likes }, { glyph: 'favorites' as const, value: content.favorites }].filter((figure) => figure.value > 0);

/** Les compteurs, chiffres seuls, à partir du départ. */
function statOps({ content, width, rtl, measure }: Params, at: { readonly x: number; readonly middle: number }, ink: string): readonly CardOp[] {
  const font = native(24, 600);
  const toward = rtl ? -1 : 1;
  const start = rtl ? at.x + width - PAD : at.x + PAD;
  return figuresOf(content).reduce<{ readonly ops: readonly CardOp[]; readonly offset: number }>(
    ({ ops, offset }, { glyph, value }) => {
      const x = start + toward * offset;
      const text = String(value);
      return {
        ops: [
          ...ops,
          { kind: 'glyph', glyph, x: x + (toward * STAT) / 2, y: at.middle, size: STAT, color: ink },
          { kind: 'text', text, x: x + toward * (STAT + 10), y: at.middle + 9, font, color: ink, align: rtl ? 'right' : 'left', direction: 'ltr', pinned: true },
        ],
        offset: offset + STAT + 10 + Math.ceil(measure(text, font)) + 28,
      };
    },
    { ops: [], offset: 0 },
  ).ops;
}

function wordLines({ content, width, measure }: Params, count: number): readonly string[] {
  const font = native(TEXT_SIZE, 500);
  const room = width - 2 * PAD;
  return content.text === null || count < 1 ? [] : truncateLines(wrapText(content.text, room, font, measure), count, room, font, measure);
}

function wordOps({ width, palette, rtl }: Params, lines: readonly string[], at: At): readonly CardOp[] {
  return lines.map((text, index) => ({
    kind: 'text',
    text,
    x: rtl ? at.x + width - PAD : at.x + PAD,
    y: at.y + index * TEXT_LINE + TEXT_SIZE,
    font: native(TEXT_SIZE, 500),
    color: palette.replyInk,
    align: rtl ? 'right' : 'left',
    direction: textDirection(text),
    pinned: true,
  }));
}

function picturedCard(params: Params, image: number): CardLinkBlock | null {
  const { content, width, room, budget, palette, rtl } = params;
  const lines = wordLines(params, 3);
  const below = lines.length === 0 ? 0 : 2 * PAD + lines.length * TEXT_LINE;
  const picture = Math.min(Math.round(width / content.ratio), Math.round(budget * VISUAL_SHARE), Math.floor(room - below));
  if (picture < VISUAL_MIN) return null;
  const foot = below === 0 ? RADIUS : 0;
  const corners: CardCorners = [RADIUS, RADIUS, foot, foot];
  return {
    width,
    height: picture + below,
    place: (x, y) => {
      const bottom = y + picture;
      const duration = content.video?.durationMs ?? null;
      return [
        { kind: 'panel', x, y, width, height: picture + below, radius: RADIUS, color: palette.quotePanel },
        { kind: 'media', index: image, x, y, width, height: picture, radius: RADIUS, corners, video: false },
        { kind: 'fade', x, y, width, height: VEIL, corners: [RADIUS, RADIUS, 0, 0], from: 'rgba(0, 0, 0, 0.6)', to: 'rgba(0, 0, 0, 0)' },
        ...bandOps(params, { x, y }, { name: WHITE, pill: ON_MEDIA, pillInk: WHITE }),
        ...(content.video === null
          ? []
          : [
              { kind: 'dot' as const, x: x + width / 2, y: y + picture / 2, radius: 52, color: ON_MEDIA },
              { kind: 'play' as const, x: x + width / 2 + 4, y: y + picture / 2, size: 46, color: WHITE },
            ]),
        ...(figuresOf(content).length === 0 && duration === null ? [] : [{ kind: 'fade' as const, x, y: bottom - 100, width, height: 100, corners: [0, 0, foot, foot] as const, from: 'rgba(0, 0, 0, 0)', to: 'rgba(0, 0, 0, 0.55)' }]),
        ...statOps(params, { x, middle: bottom - 36 }, WHITE),
        ...(duration === null
          ? []
          : [{ kind: 'text' as const, text: formatMediaTime(duration / 1000), x: rtl ? x + PAD : x + width - PAD, y: bottom - 27, font: native(24, 600), color: WHITE, align: rtl ? ('left' as const) : ('right' as const), direction: 'ltr' as const, pinned: true as const }]),
        ...wordOps(params, lines, { x, y: bottom + PAD }),
      ];
    },
  };
}

function writtenCard(params: Params): CardLinkBlock | null {
  const { content, width, room, palette, rtl } = params;
  const head = PAD + AVATAR + PAD;
  const player = content.sound === null ? 0 : PLAYER + PAD;
  const stats = figuresOf(content).length === 0 ? 0 : STAT + PAD;
  const fits = Math.min(6, Math.floor((room - head - player - stats - PAD) / TEXT_LINE));
  if (room < head + player + stats || (content.text !== null && fits < 1)) return null;
  const lines = wordLines(params, fits);
  const words = lines.length === 0 ? 0 : lines.length * TEXT_LINE + PAD;
  return {
    width,
    height: head + words + player + stats,
    place: (x, y) => {
      const soundTop = y + head + words;
      const middle = soundTop + PLAYER / 2;
      const toward = rtl ? -1 : 1;
      const start = rtl ? x + width - PAD : x + PAD;
      const end = rtl ? x + PAD : x + width - PAD;
      const [from, to] = [start + toward * (PLAYER + 20), end - toward * 110].sort((a, b) => a - b) as [number, number];
      return [
        { kind: 'panel', x, y, width, height: head + words + player + stats, radius: RADIUS, color: palette.quotePanel },
        ...bandOps(params, { x, y }, { name: palette.replyInk, pill: palette.replyPanel, pillInk: palette.replyInk }),
        ...wordOps(params, lines, { x, y: y + head }),
        ...(content.sound === null
          ? []
          : [
              { kind: 'dot' as const, x: start + (toward * PLAYER) / 2, y: middle, radius: PLAYER / 2, color: palette.accent },
              { kind: 'play' as const, x: start + (toward * PLAYER) / 2 + 3, y: middle, size: 36, color: WHITE },
              { kind: 'wave' as const, x: from, y: middle - 28, width: to - from, height: 56, peaks: PEAKS, mirror: true, color: palette.replyInk, dim: palette.replyInk },
              ...(content.sound.durationMs === null
                ? []
                : [{ kind: 'text' as const, text: formatMediaTime(content.sound.durationMs / 1000), x: end, y: middle + 9, font: native(26, 600), color: palette.replyInk, align: rtl ? ('left' as const) : ('right' as const), direction: 'ltr' as const, pinned: true as const }]),
            ]),
        ...statOps(params, { x, middle: y + head + words + player + STAT / 2 }, palette.quoteInk),
      ];
    },
  };
}

/** `null` : la place manque, l'appelant peint la carte ordinaire. */
export const layoutContentCard = (params: Params): CardLinkBlock | null => (params.image === null ? writtenCard(params) : picturedCard(params, params.image));
