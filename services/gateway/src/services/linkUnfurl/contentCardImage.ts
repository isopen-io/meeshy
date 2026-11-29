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
 * La police est celle que l'image de production porte (`fonts-dejavu-core`,
 * `services/gateway/Dockerfile`). Un texte qu'elle ne sait pas écrire n'est pas
 * dessiné : une carte de carrés vides est pire que l'avatar qu'elle remplace.
 */

import sharp from 'sharp';

export const CONTENT_CARD_IMAGE = { width: 1200, height: 630, type: 'image/png' } as const;

const FONT_FAMILY = 'DejaVu Sans';
const MARGIN = 80;
const TEXT_WIDTH = CONTENT_CARD_IMAGE.width - 2 * MARGIN;
const TITLE_TOP = 64;
const BODY_TOP = 140;
const BODY_BOTTOM = 500;
const BRAND_TOP = 530;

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

const bodySizeFor = (text: string): number => {
  const length = Array.from(text).length;
  if (length <= 60) return 64;
  if (length <= 120) return 52;
  return 42;
};

type Layer = { readonly input: Buffer; readonly width: number; readonly height: number };

async function textLayer(params: {
  readonly text: string;
  readonly size: number;
  readonly bold: boolean;
  readonly opacity: number;
  readonly dir: 'ltr' | 'rtl';
}): Promise<Layer> {
  const alpha = Math.round(params.opacity * 65535);
  const markup = `<span foreground="#FFFFFF" alpha="${alpha}">${escapeMarkup(params.text)}</span>`;
  const { data, info } = await sharp({
    text: {
      text: markup,
      font: `${FONT_FAMILY} ${params.bold ? 'Bold ' : ''}${params.size}`,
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

const RULE_WIDTH = 72;

const background = (dir: 'ltr' | 'rtl'): Buffer => {
  const ruleLeft = dir === 'rtl' ? CONTENT_CARD_IMAGE.width - MARGIN - RULE_WIDTH : MARGIN;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CONTENT_CARD_IMAGE.width}" height="${CONTENT_CARD_IMAGE.height}">` +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#6366F1"/><stop offset="1" stop-color="#4338CA"/>' +
    '</linearGradient></defs>' +
    `<rect width="${CONTENT_CARD_IMAGE.width}" height="${CONTENT_CARD_IMAGE.height}" fill="url(#g)"/>` +
    `<rect x="${ruleLeft}" y="${BODY_TOP - 22}" width="${RULE_WIDTH}" height="6" rx="3" fill="#FFFFFF" fill-opacity="0.55"/>` +
    '</svg>'
  );
};

export type ContentCardImage = {
  /** « Publication de Amani Diallo » — le type et l'auteur, dans la langue du cadrage. */
  readonly title: string;
  /** Le texte servi, déjà passé par `drawableCardText`. */
  readonly text: string;
  readonly dir: 'ltr' | 'rtl';
};

export async function renderContentCardImage(card: ContentCardImage): Promise<Buffer> {
  const { dir } = card;
  const [title, body, brand] = await Promise.all([
    textLayer({ text: drawableCardText(card.title) ?? 'Meeshy', size: 30, bold: false, opacity: 0.85, dir }),
    textLayer({ text: card.text, size: bodySizeFor(card.text), bold: true, opacity: 1, dir }),
    textLayer({ text: 'Meeshy', size: 34, bold: true, opacity: 0.9, dir })
  ]);
  const room = BODY_BOTTOM - BODY_TOP;
  const shown = Math.min(body.height, room);
  const bodyInput = body.height <= room
    ? body.input
    : await sharp(body.input).extract({ left: 0, top: 0, width: body.width, height: room }).png().toBuffer();
  return sharp(background(dir))
    .composite([
      { input: title.input, left: leftOf(title, dir), top: TITLE_TOP },
      { input: bodyInput, left: leftOf(body, dir), top: BODY_TOP + Math.floor((room - shown) / 2) },
      { input: brand.input, left: leftOf(brand, dir), top: BRAND_TOP }
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}
