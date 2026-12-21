/**
 * LA PASSERELLE COMPOSE L'IMAGE D'APERÇU D'UNE PUBLICATION (#21169).
 *
 * Un PNG 1200 × 630 (ou 1200 × 1200) que `sharp` assemble couche par couche :
 * le fond (la vignette d'une vidéo, l'image, sinon le dégradé de la graine), la
 * face (▶ et durée, forme d'onde, texte de l'Imager), puis l'habillage — voiles,
 * auteur, type, marque. Les formes sont du SVG sans texte ; chaque texte passe
 * par Pango avec la police embarquée qu'il nomme (`fonts.ts`).
 *
 * L'auteur (#22628) : son avatar réel découpé en rond (ses initiales s'il n'en a
 * pas ou que le stockage ne le rend pas), sa décoration d'avatar au rendu de
 * référence (`avatarRingSvg`) — ou, quand il porte un cadre illustré, la première image
 * de ses films (#22637, `authorDecor.ts`) —, la pastille de son humeur, son nom.
 *
 * Une image ne vient QUE du stockage des médias, par sa clé (`loadImage`) : rien
 * n'est jamais cherché à une adresse. Un chargeur qui ne rend rien, qui tombe ou
 * qui rend des octets illisibles laisse le fond de la graine — la composition
 * n'échoue jamais pour un média.
 */

import sharp, { type OverlayOptions } from 'sharp';
import { publicationVisualSeed } from '@meeshy/shared/utils/publication-visual-seed';
import { avatarRingSvg } from '@meeshy/shared/utils/appearance-svg';
import {
  OG_FRAMES,
  audioPlayButtonSvg,
  avatarDiscSvg,
  bodyFontSizePx,
  circleMaskSvg,
  moodBadgeSvg,
  ogAuthorGeometry,
  ogBodyMaxHeight,
  frameMotifSvg,
  imagerBackgroundSvg,
  needsBlurredBackdrop,
  ogTextRuns,
  ogWaveform,
  paletteOf,
  panelSvg,
  pillSvg,
  playGlyphSvg,
  ruleSvg,
  tiltDegreesOf,
  unit,
  veilsSvg,
  waveformSvg,
  type OgCard,
  type OgFormat,
  type OgFrame,
  type OgImageRef,
  type OgTextRole
} from './faces';
import { ogAuthorDecor, type OgPackAssetLoader } from './authorDecor';
import { readStoredPackAsset } from './authorRing';
import { OG_EMOJI_FONT_FAMILY, OG_QUOTE_FONT, OG_TYPEFACE_FONTS, ogFontFile, ogUiFont, preparePangoFontBackend, type OgFont } from './fonts';

export type OgImageLoader = (ref: OgImageRef) => Promise<Buffer | null>;

export type { OgPackAssetLoader } from './authorDecor';

export type Layer = { readonly input: Buffer; readonly left: number; readonly top: number };

export type TextImage = { readonly buffer: Buffer; readonly width: number; readonly height: number };

export type TextSpec = {
  readonly text: string;
  readonly font: OgFont;
  readonly sizePx: number;
  readonly color: string;
  readonly opacity?: number;
  readonly width?: number;
  readonly align?: 'left' | 'centre';
};

const escapeMarkup = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export async function renderText(spec: TextSpec): Promise<TextImage> {
  const alpha = spec.opacity === undefined ? '' : ` alpha="${Math.round(spec.opacity * 100)}%"`;
  const buffer = await sharp({
    text: {
      text: `<span foreground="${spec.color}"${alpha}>${escapeMarkup(spec.text)}</span>`,
      font: `${spec.font.family} ${spec.sizePx.toFixed(2)}`,
      fontfile: ogFontFile(spec.font),
      rgba: true,
      dpi: 72,
      ...(spec.width === undefined ? {} : { width: Math.round(spec.width), wrap: 'word-char' as const }),
      ...(spec.align === undefined ? {} : { align: spec.align })
    }
  })
    .png()
    .toBuffer();
  const meta = await sharp(buffer).metadata();
  return { buffer, width: meta.width ?? 0, height: meta.height ?? 0 };
}

/** Un texte d'habillage sur une seule ligne : raccourci avec « … » jusqu'à tenir. */
export async function renderLine(spec: TextSpec, maxWidth: number): Promise<TextImage> {
  const attempt = async (text: string, tries: number): Promise<TextImage> => {
    const image = await renderText({ ...spec, text });
    const chars = Array.from(text);
    if (image.width <= maxWidth || tries === 0 || chars.length <= 2) return image;
    const keep = Math.max(1, Math.floor(chars.length * (maxWidth / image.width)) - 2);
    return attempt(`${chars.slice(0, keep).join('').trimEnd()}…`, tries - 1);
  };
  return attempt(spec.text, 4);
}

export const svgBuffer = (svg: string): Buffer => Buffer.from(svg);

export async function loadSafely(loadImage: OgImageLoader, ref: OgImageRef): Promise<Buffer | null> {
  const bytes = await loadImage(ref).catch(() => null);
  if (bytes === null) return null;
  const decodable = await sharp(bytes).metadata().then((meta) => (meta.width ?? 0) > 0, () => false);
  return decodable ? bytes : null;
}

const coverOf = (bytes: Buffer, frame: OgFrame): Promise<Buffer> =>
  sharp(bytes).rotate().resize(frame.width, frame.height, { fit: 'cover', position: 'centre' }).png().toBuffer();

async function imageBackdrop(bytes: Buffer, frame: OgFrame): Promise<Buffer> {
  const meta = await sharp(bytes).rotate().metadata();
  const upright = (meta.orientation ?? 1) >= 5;
  const size = { width: (upright ? meta.height : meta.width) ?? frame.width, height: (upright ? meta.width : meta.height) ?? frame.height };
  if (!needsBlurredBackdrop(size, frame)) return coverOf(bytes, frame);
  const blurred = await sharp(bytes).rotate().resize(frame.width, frame.height, { fit: 'cover' }).blur(40).modulate({ brightness: 0.7 }).png().toBuffer();
  const whole = await sharp(bytes).rotate().resize(frame.width, frame.height, { fit: 'inside' }).png().toBuffer();
  const wholeMeta = await sharp(whole).metadata();
  return sharp(blurred)
    .composite([{ input: whole, left: Math.round((frame.width - (wholeMeta.width ?? 0)) / 2), top: Math.round((frame.height - (wholeMeta.height ?? 0)) / 2) }])
    .png()
    .toBuffer();
}

const imagerBackdrop = (card: OgCard, frame: OgFrame): Promise<Buffer> => sharp(svgBuffer(imagerBackgroundSvg(card.seedId, frame))).png().toBuffer();

async function backdropOf(card: OgCard, frame: OgFrame, loadImage: OgImageLoader): Promise<Buffer> {
  const face = card.face;
  const ref = face.kind === 'image' ? face.image : face.kind === 'video' ? face.poster : null;
  const bytes = ref === null ? null : await loadSafely(loadImage, ref);
  if (bytes === null) return imagerBackdrop(card, frame);
  return face.kind === 'image' ? imageBackdrop(bytes, frame) : coverOf(bytes, frame);
}

const textOf = (card: OgCard, role: OgTextRole): string | null => ogTextRuns(card).find((run) => run.role === role)?.text ?? null;

/** Le texte de l'Imager : typographie, alignement, motif et inclinaison de la graine ; plus petit tant qu'il déborde. */
async function imagerTextLayers(card: OgCard, frame: OgFrame, body: string): Promise<readonly Layer[]> {
  const u = unit(frame);
  const seed = publicationVisualSeed({ id: card.seedId });
  const palette = paletteOf(card.seedId);
  const font = OG_TYPEFACE_FONTS[seed.typeface];
  const centered = seed.alignment === 'center';
  const panel = seed.motif === 'panneau';
  const padding = panel ? 3 * u : 0;
  const maxWidth = frame.width - 18 * u - 2 * padding;
  const maxHeight = ogBodyMaxHeight(frame) - 2 * padding - (seed.motif === 'filet' ? 2.8 * u : 0);
  const base = bodyFontSizePx({ text: body, typefaceScale: font.scale, frameWidth: frame.width });
  const fit = async (size: number, tries: number): Promise<TextImage> => {
    const image = await renderText({ text: body, font, sizePx: size, color: palette.ink, width: maxWidth, align: centered ? 'centre' : 'left' });
    return image.height <= maxHeight || tries === 0 ? image : fit(size * 0.85, tries - 1);
  };
  const text = await fit(base, 5);
  const rule = seed.motif === 'filet' ? { width: 9 * u, height: 0.8 * u, gap: 2 * u } : null;
  const ruleSpace = rule === null ? 0 : rule.height + rule.gap;
  const blockWidth = Math.ceil((centered ? maxWidth : text.width) + 2 * padding);
  const blockHeight = Math.ceil(text.height + ruleSpace + 2 * padding);
  const textLeft = Math.round(padding + (centered ? (maxWidth - text.width) / 2 : 0));
  const inner: OverlayOptions[] = [
    ...(panel ? [{ input: svgBuffer(panelSvg(blockWidth, blockHeight, 2.6 * u, palette.ink)), left: 0, top: 0 }] : []),
    ...(rule === null
      ? []
      : [{ input: svgBuffer(ruleSvg(Math.round(rule.width), Math.round(rule.height), palette.accent)), left: Math.round(centered ? (blockWidth - rule.width) / 2 : padding), top: Math.round(padding) }]),
    { input: text.buffer, left: textLeft, top: Math.round(padding + ruleSpace) }
  ];
  const block = await sharp({ create: { width: blockWidth, height: blockHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(inner)
    .png()
    .toBuffer();
  const angle = tiltDegreesOf(card.seedId);
  const rotated = angle === 0 ? block : await sharp(block).rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const rotatedMeta = await sharp(rotated).metadata();
  const rw = rotatedMeta.width ?? blockWidth;
  const rh = rotatedMeta.height ?? blockHeight;
  const centerX = centered ? frame.width / 2 : 9 * u + blockWidth / 2;
  const blockLayer: Layer = { input: rotated, left: Math.round(centerX - rw / 2), top: Math.round(frame.height / 2 - rh / 2) };
  const quote = seed.motif === 'guillemets'
    ? await renderText({ text: '“', font: OG_QUOTE_FONT, sizePx: 18 * u, color: palette.accent, opacity: 0.3 })
    : null;
  const quoteLayer: readonly Layer[] = quote === null
    ? []
    : [{
        input: quote.buffer,
        left: Math.round(centered ? frame.width / 2 - quote.width / 2 : 9 * u - 2 * u),
        top: Math.max(0, Math.round(frame.height / 2 - blockHeight / 2 - 8 * u))
      }];
  const frameLayer: readonly Layer[] = seed.motif === 'cadre' ? [{ input: svgBuffer(frameMotifSvg(card.seedId, frame)), left: 0, top: 0 }] : [];
  return [...frameLayer, ...quoteLayer, blockLayer];
}

async function videoLayers(card: OgCard, frame: OgFrame): Promise<readonly Layer[]> {
  const u = unit(frame);
  const duration = textOf(card, 'duration');
  const height = Math.round(9 * u);
  const glyph = Math.round(4.4 * u);
  const label = duration === null ? null : await renderText({ text: duration, font: ogUiFont('SemiBold'), sizePx: 3.2 * u, color: '#FFFFFF' });
  const width = Math.round(2.2 * u + glyph + (label === null ? 2.2 * u : 1.4 * u + label.width + 3 * u));
  const left = Math.round((frame.width - width) / 2);
  const top = Math.round((frame.height - height) / 2);
  return [
    { input: svgBuffer(pillSvg(width, height, 0.55)), left, top },
    { input: svgBuffer(playGlyphSvg(glyph, '#FFFFFF')), left: Math.round(left + 2.2 * u), top: Math.round(top + (height - glyph) / 2) },
    ...(label === null ? [] : [{ input: label.buffer, left: Math.round(left + 2.2 * u + glyph + 1.4 * u), top: Math.round(top + (height - label.height) / 2) }])
  ];
}

async function audioLayers(card: OgCard, frame: OgFrame): Promise<readonly Layer[]> {
  const u = unit(frame);
  const duration = textOf(card, 'duration');
  const button = Math.round(10 * u);
  const label = duration === null ? null : await renderText({ text: duration, font: ogUiFont('SemiBold'), sizePx: 3 * u, color: '#FFFFFF' });
  const rowLeft = Math.round(8 * u);
  const rowWidth = frame.width - 2 * rowLeft;
  const gap = Math.round(1.6 * u);
  const barsWidth = rowWidth - button - gap - (label === null ? 0 : gap + label.width);
  const barsHeight = Math.round(14 * u);
  const middle = frame.height / 2;
  return [
    { input: svgBuffer(audioPlayButtonSvg(button, Math.round(4.4 * u), 0.5 * u)), left: rowLeft, top: Math.round(middle - button / 2) },
    { input: svgBuffer(waveformSvg(ogWaveform(card.seedId), barsWidth, barsHeight, 0.45 * u, 0.4 * u)), left: rowLeft + button + gap, top: Math.round(middle - barsHeight / 2) },
    ...(label === null ? [] : [{ input: label.buffer, left: rowLeft + button + gap + barsWidth + gap, top: Math.round(middle - label.height / 2) }])
  ];
}

async function faceLayers(card: OgCard, frame: OgFrame): Promise<readonly Layer[]> {
  if (card.face.kind === 'video') return videoLayers(card, frame);
  if (card.face.kind === 'audio') return audioLayers(card, frame);
  const body = textOf(card, 'body');
  return card.face.kind === 'text' && body !== null ? imagerTextLayers(card, frame, body) : [];
}

async function pillLayers(text: string, frame: OgFrame, place: (width: number, height: number) => { left: number; top: number }): Promise<readonly Layer[]> {
  const u = unit(frame);
  const label = await renderLine({ text, font: ogUiFont('SemiBold'), sizePx: 2.1 * u, color: '#FFFFFF' }, frame.width / 3);
  const width = Math.round(label.width + 3.2 * u);
  const height = Math.round(label.height + 1.4 * u);
  const { left, top } = place(width, height);
  return [
    { input: svgBuffer(pillSvg(width, height, 0.45)), left, top },
    { input: label.buffer, left: Math.round(left + 1.6 * u), top: Math.round(top + 0.7 * u) }
  ];
}

/** L'émoji de l'humeur, en couleur, réduit pour tenir dans `box` ; `null` si Pango ne le rend pas. */
async function renderEmoji(text: string, box: number): Promise<TextImage | null> {
  try {
    const raw = await sharp({ text: { text: `<span>${escapeMarkup(text)}</span>`, font: `${OG_EMOJI_FONT_FAMILY} ${box}`, rgba: true, dpi: 72 } })
      .png()
      .toBuffer();
    const buffer = await sharp(raw).resize(box, box, { fit: 'inside' }).png().toBuffer();
    const meta = await sharp(buffer).metadata();
    return (meta.width ?? 0) > 0 ? { buffer, width: meta.width ?? 0, height: meta.height ?? 0 } : null;
  } catch {
    return null;
  }
}

const roundAvatar = (bytes: Buffer, size: number): Promise<Buffer> =>
  sharp(bytes)
    .rotate()
    .resize(size, size, { fit: 'cover', position: 'centre' })
    .ensureAlpha()
    .composite([{ input: svgBuffer(circleMaskSvg(size)), blend: 'dest-in' }])
    .png()
    .toBuffer();

/** La zone auteur : la décoration et ses films, l'avatar (ou ses initiales), la pastille d'humeur. Le nom se pose à `nameLeft`. */
async function authorLayers(card: OgCard, frame: OgFrame, loadImage: OgImageLoader, loadPackAsset: OgPackAssetLoader): Promise<readonly Layer[]> {
  const u = unit(frame);
  const g = ogAuthorGeometry(frame);
  const halo = Math.round(0.45 * u);
  const decor = await ogAuthorDecor(card.authorRing, frame, loadPackAsset);
  const disc = decor.scale === 1 ? g.disc : 2 * Math.round((g.disc * decor.scale) / 2);
  const discLeft = Math.round(g.discLeft + (g.disc - disc) / 2);
  const discTop = Math.round(g.discTop + (g.disc - disc) / 2);
  const bytes = card.authorAvatar === null ? null : await loadSafely(loadImage, card.authorAvatar);
  const avatar = bytes === null ? null : await roundAvatar(bytes, disc).catch(() => null);
  const initials = avatar === null
    ? await renderText({ text: textOf(card, 'initials') ?? '', font: ogUiFont('Bold'), sizePx: disc * 0.36, color: '#FFFFFF' })
    : null;
  const base: readonly Layer[] = card.authorRing === null
    ? [{ input: svgBuffer(avatarDiscSvg(disc, halo)), left: discLeft - halo, top: discTop - halo }]
    : [{ input: svgBuffer(avatarDiscSvg(disc, 0)), left: discLeft, top: discTop }];
  const face: readonly Layer[] = avatar !== null
    ? [{ input: avatar, left: discLeft, top: discTop }]
    : initials === null
      ? []
      : [{ input: initials.buffer, left: Math.round(discLeft + (disc - initials.width) / 2), top: Math.round(discTop + (disc - initials.height) / 2) }];
  const ring: readonly Layer[] = card.authorRing === null || !decor.fixedRing
    ? []
    : [{ input: svgBuffer(avatarRingSvg({ ring: card.authorRing, size: g.ringBox })), left: g.ringLeft, top: g.ringTop }];
  const mood = card.authorMood === null ? null : await renderEmoji(card.authorMood, Math.round(g.mood * 0.7));
  const badge: readonly Layer[] = mood === null
    ? []
    : [
        { input: svgBuffer(moodBadgeSvg(g.mood)), left: Math.round(g.moodCenterX - g.mood / 2), top: Math.round(g.moodCenterY - g.mood / 2) },
        { input: mood.buffer, left: Math.round(g.moodCenterX - mood.width / 2), top: Math.round(g.moodCenterY - mood.height / 2) }
      ];
  return [...decor.back, ...decor.ringFilm, ...base, ...face, ...ring, ...decor.front, ...badge];
}

/** L'habillage de la planche (`ogChrome`) : voiles, auteur, type, marque — et « 1/N » sous un diaporama. Ni date, ni compteur, ni bouton. */
async function chromeLayers(card: OgCard, frame: OgFrame, loadImage: OgImageLoader, loadPackAsset: OgPackAssetLoader): Promise<readonly Layer[]> {
  const u = unit(frame);
  const g = ogAuthorGeometry(frame);
  const edge = g.edge;
  const top = Math.round(2.8 * u);
  const kind = await pillLayers(textOf(card, 'kind') ?? '', frame, (width) => ({ left: frame.width - edge - width, top }));
  const kindWidth = kind.length > 0 ? frame.width - edge - kind[0].left : 0;
  const discCenter = g.discTop + g.disc / 2;
  const name = await renderLine(
    { text: textOf(card, 'author') ?? '', font: ogUiFont('Bold'), sizePx: g.nameSize, color: '#FFFFFF' },
    frame.width - g.nameLeft - kindWidth - edge - 2 * u
  );
  const author = await authorLayers(card, frame, loadImage, loadPackAsset);
  const mark = await renderText({ text: textOf(card, 'mark') ?? 'meeshy', font: ogUiFont('ExtraBold'), sizePx: 2.3 * u, color: '#FFFFFF', opacity: 0.92 });
  const position = textOf(card, 'position');
  const bottom = frame.height - Math.round(2.6 * u);
  const positionPill = position === null ? [] : await pillLayers(position, frame, (_, height) => ({ left: edge, top: bottom - height }));
  return [
    { input: svgBuffer(veilsSvg(frame)), left: 0, top: 0 },
    ...author,
    { input: name.buffer, left: g.nameLeft, top: Math.round(discCenter - name.height / 2) },
    ...kind,
    { input: mark.buffer, left: frame.width - edge - mark.width, top: bottom - mark.height },
    ...positionPill
  ];
}

export async function composeOgImage(params: {
  readonly card: OgCard;
  readonly format: OgFormat;
  readonly loadImage: OgImageLoader;
  /** Les films de la décoration, au magasin des packs ; par défaut, le magasin de la passerelle. */
  readonly loadPackAsset?: OgPackAssetLoader;
}): Promise<Buffer> {
  preparePangoFontBackend();
  const frame = OG_FRAMES[params.format];
  const [backdrop, face, chrome] = await Promise.all([
    backdropOf(params.card, frame, params.loadImage),
    faceLayers(params.card, frame),
    chromeLayers(params.card, frame, params.loadImage, params.loadPackAsset ?? readStoredPackAsset)
  ]);
  return sharp(backdrop)
    .composite([...face, ...chrome])
    .flatten({ background: '#000000' })
    .png({ compressionLevel: 9 })
    .toBuffer();
}
