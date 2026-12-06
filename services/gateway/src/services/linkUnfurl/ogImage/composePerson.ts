/**
 * LA PASSERELLE COMPOSE L'IMAGE D'APERÇU D'UNE PERSONNE (#19396, chantier #18857).
 *
 * Planche `Apercu-Lien.dc.html` § 1 « Une image par personne » et § 4 « La bannière suit la couleur
 * d'accent » : un PNG 1200 × 630 — l'avatar (sinon les initiales), le nom, le pseudo et la ville
 * PUBLIQUE, la bio, les langues, l'adresse courte et le QR du profil — sur un fond clair ou sombre à deux orbes de
 * la couleur d'accent de la personne.
 *
 * La carte (`PersonOgCard`) est la liste FERMÉE de ce qui s'écrit : rien d'autre n'entre dans l'image.
 * L'avatar ne vient QUE du stockage, par sa clé (`loadImage`) ; illisible ou absent, il laisse les
 * initiales — la composition n'échoue jamais pour un média. Les formes sont du SVG sans texte ; chaque
 * texte passe par Pango avec la police embarquée (`fonts.ts`).
 */

import QRCode from 'qrcode';
import sharp from 'sharp';
import { PROFILE_ACCENT_COLORS } from '@meeshy/shared/utils/profile-accent';
import { getLanguageInfo, isSupportedLanguage } from '@meeshy/shared/utils/languages';
import type { PersonOgCard } from '../person';
import { loadSafely, renderLine, renderText, svgBuffer, type Layer, type OgImageLoader, type TextImage } from './compose';
import { OG_FRAMES, initialsOf } from './faces';
import { ogUiFont, preparePangoFontBackend } from './fonts';

const FRAME = OG_FRAMES.wide;
const EDGE = 84;
const AVATAR = 230;
const RING = 8;
const TEXT_LEFT = EDGE + AVATAR + 2 * RING + 44;
const TEXT_WIDTH = 520;
const QR_BOX = 168;
const BIO_MAX_HEIGHT = 150;

const PALETTE = {
  light: { background: '#FFFFFF', ink: '#111827', qrInk: '#111827', orbs: [0.34, 0.22] },
  dark: { background: '#0E0E16', ink: '#F9FAFB', qrInk: '#111827', orbs: [0.42, 0.28] }
} as const;

/** L'encre d'un accent sur le fond du thème : celle que la liste fermée a mesurée, sinon l'accent lui-même. */
const accentInk = (accent: string, theme: PersonOgCard['theme']): string => {
  const tone = PROFILE_ACCENT_COLORS.find((candidate) => candidate.hex === accent);
  if (tone === undefined) return accent;
  return theme === 'dark' ? tone.inkOnDark : tone.inkOnLight;
};

/** Une langue dite dans SA langue : l'image est la même pour tous les robots, aucune langue de lecture ne s'y impose. */
const endonym = (code: string): string => {
  if (isSupportedLanguage(code)) {
    const info = getLanguageInfo(code);
    return info.nativeName ?? info.name;
  }
  const named = (() => {
    try {
      return new Intl.DisplayNames([code], { type: 'language', fallback: 'none' }).of(code);
    } catch {
      return undefined;
    }
  })();
  return named === undefined ? code.toUpperCase() : named.charAt(0).toLocaleUpperCase(code) + named.slice(1);
};

/** La ligne « Langues » de la planche (`Apercu-Lien` § 1) : `null` quand la fiche n'en déclare aucune. */
export function personLanguagesLine(languages: readonly string[]): string | null {
  return languages.length === 0 ? null : languages.map(endonym).join(' · ');
}

const svgDocument = (width: number, height: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;

/** Le fond : la couleur du thème et deux orbes de l'accent, en haut à droite et en bas à gauche. */
export function personBackgroundSvg(card: PersonOgCard): string {
  const palette = PALETTE[card.theme];
  const orb = (id: string, cx: number, cy: number, r: number, opacity: number): string =>
    `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${r}"><stop offset="0" stop-color="${card.accent}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${card.accent}" stop-opacity="0"/></radialGradient>`;
  const [first, second] = palette.orbs;
  return svgDocument(
    FRAME.width,
    FRAME.height,
    `<defs>${orb('a', 1040, 70, 460, first)}${orb('b', 90, 600, 400, second)}</defs><rect width="${FRAME.width}" height="${FRAME.height}" fill="${palette.background}"/><rect width="${FRAME.width}" height="${FRAME.height}" fill="url(#a)"/><rect width="${FRAME.width}" height="${FRAME.height}" fill="url(#b)"/>`
  );
}

const discSvg = (size: number, fill: string): string =>
  svgDocument(size, size, `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${fill}"/>`);

async function photoDisc(bytes: Buffer): Promise<Buffer> {
  const square = await sharp(bytes).rotate().resize(AVATAR, AVATAR, { fit: 'cover', position: 'centre' }).png().toBuffer();
  return sharp(square).composite([{ input: svgBuffer(discSvg(AVATAR, '#000000')), blend: 'dest-in' }]).png().toBuffer();
}

async function initialsDisc(card: PersonOgCard): Promise<Buffer> {
  const gradient = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${card.accent}"/><stop offset="1" stop-color="${card.accent}" stop-opacity="0.65"/></linearGradient></defs>`;
  const base = await sharp(svgBuffer(svgDocument(AVATAR, AVATAR, `${gradient}<circle cx="${AVATAR / 2}" cy="${AVATAR / 2}" r="${AVATAR / 2}" fill="url(#g)"/>`))).png().toBuffer();
  const initials = await renderText({ text: initialsOf(card.name), font: ogUiFont('ExtraBold'), sizePx: 92, color: '#FFFFFF' });
  return sharp(base)
    .composite([{ input: initials.buffer, left: Math.round((AVATAR - initials.width) / 2), top: Math.round((AVATAR - initials.height) / 2) }])
    .png()
    .toBuffer();
}

async function avatarLayers(card: PersonOgCard, loadImage: OgImageLoader): Promise<readonly Layer[]> {
  const bytes = card.avatar === null ? null : await loadSafely(loadImage, card.avatar);
  const disc = bytes === null ? await initialsDisc(card) : await photoDisc(bytes);
  const full = AVATAR + 2 * RING;
  const top = Math.round((FRAME.height - full) / 2);
  return [
    { input: svgBuffer(discSvg(full, card.accent)), left: EDGE, top },
    { input: disc, left: EDGE + RING, top: top + RING }
  ];
}

/** La bio, plus petite tant qu'elle déborde de sa zone : jamais un texte qui recouvre le QR. */
async function fitted(spec: Parameters<typeof renderText>[0], maxHeight: number): Promise<TextImage> {
  const attempt = async (size: number, tries: number): Promise<TextImage> => {
    const image = await renderText({ ...spec, sizePx: size });
    return image.height <= maxHeight || tries === 0 ? image : attempt(size * 0.88, tries - 1);
  };
  return attempt(spec.sizePx, 6);
}

async function textLayers(card: PersonOgCard): Promise<readonly Layer[]> {
  const palette = PALETTE[card.theme];
  const name = await renderLine({ text: card.name, font: ogUiFont('ExtraBold'), sizePx: 62, color: palette.ink }, FRAME.width - TEXT_LEFT - EDGE);
  const handleText = card.city === null ? `@${card.username}` : `@${card.username} · ${card.city}`;
  const handle = await renderLine({ text: handleText, font: ogUiFont('SemiBold'), sizePx: 32, color: accentInk(card.accent, card.theme) }, FRAME.width - TEXT_LEFT - EDGE);
  const bio = card.bio === null
    ? null
    : await fitted({ text: card.bio, font: ogUiFont('SemiBold'), sizePx: 30, color: palette.ink, opacity: 0.82, width: TEXT_WIDTH }, BIO_MAX_HEIGHT);
  const top = 118;
  const handleTop = top + name.height + 6;
  const bioTop = handleTop + handle.height + 26;
  return [
    { input: name.buffer, left: TEXT_LEFT, top },
    { input: handle.buffer, left: TEXT_LEFT, top: handleTop },
    ...(bio === null ? [] : [{ input: bio.buffer, left: TEXT_LEFT, top: bioTop }])
  ];
}

/** Le QR du profil : une boîte blanche à coins ronds, les modules en un seul tracé. */
export function qrSvg(profileUrl: string, ink: string): string {
  const { modules } = QRCode.create(profileUrl, { errorCorrectionLevel: 'M' });
  const quiet = 2;
  const count = modules.size + 2 * quiet;
  const cell = QR_BOX / count;
  const path = Array.from({ length: modules.size * modules.size }, (_, index) => index)
    .filter((index) => modules.data[index] === 1)
    .map((index) => `M${(index % modules.size + quiet) * cell} ${(Math.floor(index / modules.size) + quiet) * cell}h${cell}v${cell}h-${cell}z`)
    .join('');
  return svgDocument(QR_BOX, QR_BOX, `<rect width="${QR_BOX}" height="${QR_BOX}" rx="18" fill="#FFFFFF"/><path d="${path}" fill="${ink}" shape-rendering="crispEdges"/>`);
}

async function footerLayers(card: PersonOgCard): Promise<readonly Layer[]> {
  const palette = PALETTE[card.theme];
  const mark = await renderText({ text: 'meeshy', font: ogUiFont('ExtraBold'), sizePx: 40, color: accentInk(card.accent, card.theme) });
  const footerWidth = FRAME.width - TEXT_LEFT - QR_BOX - 2 * EDGE;
  const address = await renderLine({ text: card.address, font: ogUiFont('SemiBold'), sizePx: 28, color: palette.ink, opacity: 0.7 }, footerWidth);
  const languagesText = personLanguagesLine(card.languages);
  const languages = languagesText === null
    ? null
    : await renderLine({ text: languagesText, font: ogUiFont('SemiBold'), sizePx: 28, color: accentInk(card.accent, card.theme) }, footerWidth);
  const bottom = FRAME.height - 56;
  const addressTop = bottom - address.height;
  return [
    { input: mark.buffer, left: FRAME.width - EDGE - mark.width, top: 52 },
    { input: svgBuffer(qrSvg(card.profileUrl, palette.qrInk)), left: FRAME.width - EDGE - QR_BOX, top: bottom - QR_BOX },
    ...(languages === null ? [] : [{ input: languages.buffer, left: TEXT_LEFT, top: addressTop - 14 - languages.height }]),
    { input: address.buffer, left: TEXT_LEFT, top: addressTop }
  ];
}

export async function composePersonOgImage(params: { readonly card: PersonOgCard; readonly loadImage: OgImageLoader }): Promise<Buffer> {
  preparePangoFontBackend();
  const { card, loadImage } = params;
  const [avatar, text, footer] = await Promise.all([avatarLayers(card, loadImage), textLayers(card), footerLayers(card)]);
  return sharp(svgBuffer(personBackgroundSvg(card)))
    .composite([...avatar, ...text, ...footer])
    .flatten({ background: PALETTE[card.theme].background })
    .png({ compressionLevel: 9 })
    .toBuffer();
}
