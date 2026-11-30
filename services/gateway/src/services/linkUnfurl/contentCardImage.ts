/**
 * LA CARTE-IMAGE DU TEXTE D'UN CONTENU (#21063, parapluie #19331).
 *
 * Un post, une humeur ou une story SANS visuel se dépliait par l'avatar de son
 * auteur : le texte, qui est tout le contenu, n'était jamais montré. Cette carte
 * le dessine — type et auteur, texte, marque — en 1200×630, la taille que tous
 * les robots d'aperçu affichent en grand.
 *
 * Ce module ne lit rien et ne décide pas qui a droit à quoi : il reçoit ce que
 * `contentCardOf` (`content.ts`) a déjà admis sous la loi de lecture anonyme.
 *
 * L'HABILLAGE EST CELUI D'« IMAGER » : la palette (fond, halo, encres, accent) et
 * la typographie viennent de la table que l'atelier de carte du web peint
 * (`@meeshy/shared/utils/card-templates`). L'identifiant du contenu élit son
 * modèle : le même contenu garde son habillage, deux contenus alternent.
 *
 * Les polices d'Imager sont embarquées (`assets/fonts/card`, latin) ; toute autre
 * écriture retombe, glyphe par glyphe, sur la police de l'image de production
 * (`fonts-dejavu-core`, `services/gateway/Dockerfile`). Un texte qu'aucune des
 * deux ne sait écrire n'est pas dessiné : une carte de carrés vides est pire que
 * l'avatar qu'elle remplace.
 */

import { existsSync } from 'fs';
import { join } from 'path';
import sharp from 'sharp';
import {
  CARD_PALETTES,
  CARD_PALETTE_IDS,
  CARD_TYPEFACES,
  CARD_TYPEFACE_IDS,
  type CardFont,
  type CardPalette,
  type CardPaletteId,
  type CardTypeface,
  type CardTypefaceId
} from '@meeshy/shared/utils/card-templates';

export const CONTENT_CARD_IMAGE = { width: 1200, height: 630, type: 'image/png' } as const;

const NATIVE_FAMILY = 'DejaVu Sans';
const MARGIN = 80;
const TEXT_WIDTH = CONTENT_CARD_IMAGE.width - 2 * MARGIN;
const TITLE_TOP = 64;
const BODY_TOP = 140;
const BODY_BOTTOM = 500;
const BRAND_TOP = 530;
const RULE_WIDTH = 72;

/**
 * Le fichier et la description Pango de chaque police embarquée d'Imager, par sa famille
 * dans la table partagée. La VIRGULE clôt le nom de famille : sans elle, Pango lit « Light »,
 * « Condensed » ou « ExtraBold » comme une graisse ou une chasse, ne trouve plus la famille
 * et dessine EN SILENCE la police de repli.
 */
const EMBEDDED_FONTS: Readonly<Record<string, { readonly file: string; readonly pango: string }>> = {
  Fredoka: { file: 'fredoka-600.ttf', pango: 'Fredoka Light, Semi-Bold' },
  Prata: { file: 'prata.ttf', pango: 'Prata,' },
  Caveat: { file: 'caveat-700.ttf', pango: 'Caveat, Bold' },
  'Patrick Hand': { file: 'patrick-hand.ttf', pango: 'Patrick Hand,' },
  Anton: { file: 'anton.ttf', pango: 'Anton,' },
  'Saira Condensed': { file: 'saira-condensed-800.ttf', pango: 'Saira Condensed ExtraBold,' },
  Cutive: { file: 'cutive.ttf', pango: 'Cutive,' },
  'Permanent Marker': { file: 'permanent-marker.ttf', pango: 'Permanent Marker,' }
};

/** Où vivent les polices : la variable d'environnement d'abord, puis l'image (`/app`), puis le dépôt. */
const fontDirectory = (): string | null =>
  [process.env.MEESHY_CARD_FONTS_DIR, join(process.cwd(), 'assets/fonts/card'), join(process.cwd(), 'services/gateway/assets/fonts/card')]
    .find((directory): directory is string => typeof directory === 'string' && directory.length > 0 && existsSync(directory)) ?? null;

/** La description Pango d'une police embarquée, à sa taille ; `null` pour une famille que la passerelle ne porte pas. */
export function cardFontDescription(family: string, size: number): string | null {
  const font = EMBEDDED_FONTS[family];
  return font === undefined ? null : `${font.pango} ${size}`;
}

/** Le fichier d'une police embarquée ; `null` pour une famille que la passerelle ne porte pas. */
export function cardFontFile(family: string): string | null {
  const font = EMBEDDED_FONTS[family];
  const directory = fontDirectory();
  return font === undefined || directory === null ? null : join(directory, font.file);
}

export type ContentCardTemplate = {
  readonly paletteId: CardPaletteId;
  readonly typefaceId: CardTypefaceId;
  readonly palette: CardPalette;
  readonly typeface: CardTypeface;
};

/** FNV-1a : un identifiant voisin (le contenu publié juste après) tombe ailleurs dans la table. */
const hashOf = (seed: string): number =>
  Array.from(seed).reduce((hash, character) => Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0, 2166136261);

/** Le modèle d'un contenu : sa palette et sa typographie, élues indépendamment par son identifiant. */
export function contentCardTemplate(seed: string): ContentCardTemplate {
  const hash = hashOf(seed);
  const paletteId = CARD_PALETTE_IDS[hash % CARD_PALETTE_IDS.length] as CardPaletteId;
  const typefaceId = CARD_TYPEFACE_IDS[Math.floor(hash / CARD_PALETTE_IDS.length) % CARD_TYPEFACE_IDS.length] as CardTypefaceId;
  return { paletteId, typefaceId, palette: CARD_PALETTES[paletteId], typeface: CARD_TYPEFACES[typefaceId] };
}

const PICTOGRAPHS = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}‍︎️⃣]/gu;
const LETTER = /\p{L}/u;
const WRITABLE_LETTER = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Armenian}\p{Script=Georgian}]/u;

/**
 * Le texte tel que la carte peut l'écrire : sans pictogramme (la police n'en
 * porte pas), et `null` dès qu'il ne reste aucune lettre ou qu'une lettre sort
 * des écritures que la police couvre.
 */
export function drawableCardText(text: string | null | undefined): string | null {
  const stripped = (text ?? '').replace(PICTOGRAPHS, '').replace(/\s+/g, ' ').trim();
  const letters = Array.from(stripped).filter((character) => LETTER.test(character));
  if (letters.length === 0) return null;
  return letters.every((character) => WRITABLE_LETTER.test(character)) ? stripped : null;
}

const escapeMarkup = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

type Ink = { readonly hex: string; readonly opacity: number };

const channel = (value: string): string => Math.max(0, Math.min(255, Math.round(Number(value)))).toString(16).padStart(2, '0');

/** Une couleur de palette (`#RRGGBB` ou `rgba(r, g, b, a)`) en teinte et opacité séparées, ce que Pango et SVG demandent. */
function inkOf(color: string): Ink {
  const rgba = color.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/);
  if (rgba === null) return { hex: color, opacity: 1 };
  const [, r = '0', g = '0', b = '0', a] = rgba;
  return { hex: `#${channel(r)}${channel(g)}${channel(b)}`, opacity: a === undefined ? 1 : Number(a) };
}

const bodySizeFor = (text: string): number => {
  const length = Array.from(text).length;
  if (length <= 60) return 64;
  if (length <= 120) return 52;
  return 42;
};

type PangoFont = { readonly description: string; readonly file: string | null };

/** Une police d'Imager pour Pango : son fichier embarqué, sinon la police de l'image dans la graisse et le style demandés. */
function pangoFont(font: CardFont, size: number): PangoFont {
  const embedded = font.family === null ? undefined : EMBEDDED_FONTS[font.family];
  const file = font.family === null ? null : cardFontFile(font.family);
  if (font.family !== null && embedded !== undefined && file !== null) return { description: `${embedded.pango} ${size}`, file };
  const weight = font.weight >= 600 ? 'Bold ' : '';
  const style = font.style === 'italic' ? 'Oblique ' : '';
  return { description: `${NATIVE_FAMILY} ${weight}${style}${size}`, file: null };
}

type Layer = { readonly input: Buffer; readonly width: number; readonly height: number };

async function textLayer(params: {
  readonly text: string;
  readonly font: PangoFont;
  readonly color: string;
  readonly opacity?: number;
  readonly dir: 'ltr' | 'rtl';
}): Promise<Layer> {
  const ink = inkOf(params.color);
  const alpha = Math.max(1, Math.round(ink.opacity * (params.opacity ?? 1) * 65535));
  const markup = `<span foreground="${ink.hex}" alpha="${alpha}">${escapeMarkup(params.text)}</span>`;
  const { data, info } = await sharp({
    text: {
      text: markup,
      font: params.font.description,
      ...(params.font.file === null ? {} : { fontfile: params.font.file }),
      width: TEXT_WIDTH,
      dpi: 72,
      rgba: true,
      wrap: 'word-char',
      align: params.dir === 'rtl' ? 'right' : 'left'
    }
  }).png().toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

const leftOf = (layer: Layer, dir: 'ltr' | 'rtl'): number =>
  dir === 'rtl' ? CONTENT_CARD_IMAGE.width - MARGIN - layer.width : MARGIN;

/** Le fond d'Imager : le dégradé de la palette, son halo en haut à droite, et le filet d'accent. */
function background(palette: CardPalette, dir: 'ltr' | 'rtl'): Buffer {
  const { width, height } = CONTENT_CARD_IMAGE;
  const stops = palette.background
    .map(([offset, color]) => `<stop offset="${offset}" stop-color="${color}"/>`)
    .join('');
  const glow = palette.glow === null ? null : inkOf(palette.glow);
  const glowX = width * 0.85;
  const glowY = height * 0.12;
  const ruleLeft = dir === 'rtl' ? width - MARGIN - RULE_WIDTH : MARGIN;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs>` +
    `<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${width * 0.35}" y2="${height}">${stops}</linearGradient>` +
    (glow === null
      ? ''
      : `<radialGradient id="h" gradientUnits="userSpaceOnUse" cx="${glowX}" cy="${glowY}" r="${width * 0.9}">` +
        `<stop offset="0" stop-color="${glow.hex}" stop-opacity="${glow.opacity}"/><stop offset="1" stop-color="${glow.hex}" stop-opacity="0"/></radialGradient>`) +
    `</defs><rect width="${width}" height="${height}" fill="url(#g)"/>` +
    (glow === null ? '' : `<rect width="${width}" height="${height}" fill="url(#h)"/>`) +
    `<rect x="${ruleLeft}" y="${BODY_TOP - 22}" width="${RULE_WIDTH}" height="6" rx="3" fill="${palette.accent}"/>` +
    '</svg>'
  );
}

export type ContentCardImage = {
  /** « Publication de Amani Diallo » — le type et l'auteur, dans la langue du cadrage. */
  readonly title: string;
  /** Le texte servi, déjà passé par `drawableCardText`. */
  readonly text: string;
  readonly dir: 'ltr' | 'rtl';
  /** L'identifiant du contenu : il élit la palette et la typographie de sa carte. */
  readonly seed: string;
};

export async function renderContentCardImage(card: ContentCardImage): Promise<Buffer> {
  const { dir } = card;
  const { palette, typeface } = contentCardTemplate(card.seed);
  const bodySize = Math.round(bodySizeFor(card.text) * typeface.replyScale);
  const [title, body, brand] = await Promise.all([
    textLayer({ text: drawableCardText(card.title) ?? 'Meeshy', font: pangoFont(typeface.quoteFont, 30), color: palette.authorInk, dir }),
    textLayer({ text: card.text, font: pangoFont(typeface.replyFont, bodySize), color: palette.replyInk, dir }),
    textLayer({ text: 'Meeshy', font: pangoFont({ family: null, weight: 700, style: 'normal' }, 34), color: palette.accent, dir })
  ]);
  const room = BODY_BOTTOM - BODY_TOP;
  const shown = Math.min(body.height, room);
  const bodyInput = body.height <= room
    ? body.input
    : await sharp(body.input).extract({ left: 0, top: 0, width: body.width, height: room }).png().toBuffer();
  return sharp(background(palette, dir))
    .composite([
      { input: title.input, left: leftOf(title, dir), top: TITLE_TOP },
      { input: bodyInput, left: leftOf(body, dir), top: BODY_TOP + Math.floor((room - shown) / 2) },
      { input: brand.input, left: leftOf(brand, dir), top: BRAND_TOP }
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}
