/**
 * LA FACE D'UNE IMAGE D'APERÇU (#21169) — ce que la planche validée par le
 * porteur dessine (`docs/product/planche-carte-publication-en-conversation.html`
 * § « L'image d'aperçu »), réduit à des fonctions pures : le cadre, le fond
 * Imager tiré de la graine de l'identifiant (#21166), l'habillage, et la liste
 * FERMÉE des textes qui s'écrivent dans l'image.
 *
 * Quatre faces : la VIDÉO (sa vignette, ▶ et sa durée), le SON (le fond de la
 * graine, une forme d'onde pseudo-aléatoire tirée de la même graine, ▶ et sa
 * durée), l'IMAGE (en grand, ou entière sur son propre flou quand son format
 * s'écarte de plus de 25 % du cadre ; un diaporama dit « 1/N ») et le TEXTE
 * (l'Imager : palette, typographie, inclinaison, alignement et motif de la
 * graine, le texte servi par le Prisme dans la langue du robot).
 *
 * L'habillage montre l'AUTEUR (#22628, décision porteur du 2026-12-06) : son avatar réel
 * découpé en rond, sa décoration d'avatar, la pastille de son humeur et son nom — ce qu'un
 * lecteur sans compte voit déjà de lui. Jamais un compteur, une date ni un bouton d'action :
 * `OgCard` n'a pas de champ pour les porter.
 * Les mesures de la planche sont en `cqi` (1 % de la largeur) : `unit(frame)`.
 */

import { fnv1a32, publicationVisualSeed, PUBLICATION_VISUAL_TILT_DEGREES } from '@meeshy/shared/utils/publication-visual-seed';
import { PUBLICATION_VISUAL_PALETTE_COLORS, type PublicationVisualPaletteColors } from '@meeshy/shared/utils/publication-visual-palettes';
import { formatClock } from '@meeshy/shared/utils/duration-format';
import { RING_AVATAR_RADIUS, ringDecorFit, type AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';

export type OgFormat = 'wide' | 'square';

export type OgFrame = { readonly width: number; readonly height: number };

export const OG_FRAMES: Readonly<Record<OgFormat, OgFrame>> = {
  wide: { width: 1200, height: 630 },
  square: { width: 1200, height: 1200 }
};

/** Une image du stockage des médias, désignée par sa CLÉ : jamais une adresse qu'on irait chercher au dehors. */
export type OgImageRef = { readonly key: string; readonly width: number | null; readonly height: number | null };

export type OgFace =
  | { readonly kind: 'video'; readonly poster: OgImageRef | null; readonly durationMs: number | null }
  | { readonly kind: 'audio'; readonly durationMs: number | null }
  | { readonly kind: 'image'; readonly image: OgImageRef; readonly count: number }
  | { readonly kind: 'text'; readonly text: string | null };

export type OgCard = {
  /** L'identifiant dont la graine tire le visuel : celui du contenu MONTRÉ (l'original d'une republication nue). */
  readonly seedId: string;
  readonly authorName: string;
  /** L'avatar de l'auteur, par sa clé de stockage ; `null` : ses initiales. */
  readonly authorAvatar: OgImageRef | null;
  /** L'émoji de l'humeur PUBLIQUE et vivante de l'auteur, sinon `null`. */
  readonly authorMood: string | null;
  /** La décoration d'avatar équipée, résolue au registre des packs, sinon `null`. */
  readonly authorRing: AvatarRingDesign | null;
  readonly kindLabel: string;
  readonly face: OgFace;
};

/** Un cqi de la planche, en pixels. */
export const unit = (frame: OgFrame): number => frame.width / 100;

export const paletteOf = (seedId: string): PublicationVisualPaletteColors =>
  PUBLICATION_VISUAL_PALETTE_COLORS[publicationVisualSeed({ id: seedId }).paletteIndex];

export const tiltDegreesOf = (seedId: string): number => PUBLICATION_VISUAL_TILT_DEGREES[publicationVisualSeed({ id: seedId }).tilt];

/** La ligne d'un `linear-gradient(<angle>deg, …)` CSS sur ce cadre : même longueur, même centre. */
export function gradientLine(angleDeg: number, frame: OgFrame): { x1: number; y1: number; x2: number; y2: number } {
  const radians = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(radians);
  const dy = -Math.cos(radians);
  const half = (Math.abs(frame.width * dx) + Math.abs(frame.height * dy)) / 2;
  const cx = frame.width / 2;
  const cy = frame.height / 2;
  return { x1: cx - dx * half, y1: cy - dy * half, x2: cx + dx * half, y2: cy + dy * half };
}

type Rgba = { readonly color: string; readonly opacity: number };

/** `rgba(r, g, b, a)` → une couleur SVG et son opacité. */
export function rgbaOf(value: string): Rgba {
  const parts = /rgba?\(([^)]+)\)/i.exec(value)?.[1]?.split(',').map((part) => Number(part.trim())) ?? [];
  const [r = 0, g = 0, b = 0, a = 1] = parts;
  const hex = [r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('');
  return { color: `#${hex.toUpperCase()}`, opacity: a };
}

const svgDocument = (frame: OgFrame, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}" viewBox="0 0 ${frame.width} ${frame.height}">${body}</svg>`;

/** Le fond de l'Imager : le dégradé de la palette à 160°, et sa lueur en haut à droite. */
export function imagerBackgroundSvg(seedId: string, frame: OgFrame): string {
  const palette = paletteOf(seedId);
  const { x1, y1, x2, y2 } = gradientLine(160, frame);
  const stops = palette.background.map(([offset, color]) => `<stop offset="${offset}" stop-color="${color}"/>`).join('');
  const glowRadius = Math.hypot(0.75 * frame.width, 0.75 * frame.height);
  const glow = palette.glow === null ? null : rgbaOf(palette.glow);
  const glowDefs = glow === null
    ? ''
    : `<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${0.75 * frame.width}" cy="${0.25 * frame.height}" r="${glowRadius}"><stop offset="0" stop-color="${glow.color}" stop-opacity="${glow.opacity}"/><stop offset="0.55" stop-color="${glow.color}" stop-opacity="0"/></radialGradient>`;
  const glowRect = glow === null ? '' : `<rect width="${frame.width}" height="${frame.height}" fill="url(#g)"/>`;
  return svgDocument(
    frame,
    `<defs><linearGradient id="b" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>${glowDefs}</defs><rect width="${frame.width}" height="${frame.height}" fill="url(#b)"/>${glowRect}`
  );
}

/** Le motif `cadre` : un filet à l'accent, posé à 2,4 cqi des bords, incliné avec le texte. */
export function frameMotifSvg(seedId: string, frame: OgFrame): string {
  const u = unit(frame);
  const inset = 2.4 * u;
  const angle = tiltDegreesOf(seedId);
  return svgDocument(
    frame,
    `<rect x="${inset}" y="${inset}" width="${frame.width - 2 * inset}" height="${frame.height - 2 * inset}" rx="${0.6 * u}" fill="none" stroke="${paletteOf(seedId).accent}" stroke-opacity="0.55" stroke-width="${0.3 * u}" transform="rotate(${angle} ${frame.width / 2} ${frame.height / 2})"/>`
  );
}

/** Les deux voiles qui rendent l'habillage lisible sur n'importe quel fond. */
export function veilsSvg(frame: OgFrame): string {
  const top = 0.22 * frame.height;
  const bottom = 0.2 * frame.height;
  return svgDocument(
    frame,
    `<defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.6"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient><linearGradient id="f" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#000" stop-opacity="0.55"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect width="${frame.width}" height="${top}" fill="url(#t)"/><rect y="${frame.height - bottom}" width="${frame.width}" height="${bottom}" fill="url(#f)"/>`
  );
}

/**
 * Où se pose la zone auteur — l'avatar, la boîte de sa décoration, la pastille d'humeur
 * et le nom. « Il faut SURTOUT montrer son avatar » (porteur, #22628) : 10 cqi de diamètre
 * (120 px aux deux formats, qui ont la même largeur), lisible dans une vignette de 300 px ;
 * la pastille à 40 % de ce diamètre ; le nom en gras, 3,7 cqi (44 px), centré sur l'avatar.
 */
export type OgAuthorGeometry = {
  readonly edge: number;
  readonly discLeft: number;
  readonly discTop: number;
  /** Le diamètre de l'avatar. */
  readonly disc: number;
  /** Le côté de la boîte de la décoration (viewBox 0 0 100 100, l'avatar au rayon 42). */
  readonly ringBox: number;
  readonly ringLeft: number;
  readonly ringTop: number;
  /** Le diamètre de la pastille d'humeur et son centre, en bas à droite de l'avatar. */
  readonly mood: number;
  readonly moodCenterX: number;
  readonly moodCenterY: number;
  readonly nameLeft: number;
  /** La taille du nom, en pixels. */
  readonly nameSize: number;
  /** Le bas de toute la zone auteur (décoration et pastille comprises). */
  readonly bottom: number;
};

export function ogAuthorGeometry(frame: OgFrame): OgAuthorGeometry {
  const u = unit(frame);
  const edge = Math.round(3.3 * u);
  const disc = Math.round(10 * u);
  const ringBox = Math.round((disc * 50) / RING_AVATAR_RADIUS);
  const inset = Math.round((ringBox - disc) / 2);
  const discTop = Math.max(inset, Math.round(2.4 * u));
  const mood = Math.round(disc * 0.4);
  const moodCenterX = Math.round(edge + disc * 0.86);
  const moodCenterY = Math.round(discTop + disc * 0.86);
  return {
    edge,
    discLeft: edge,
    discTop,
    disc,
    ringBox,
    ringLeft: edge - inset,
    ringTop: discTop - inset,
    mood,
    moodCenterX,
    moodCenterY,
    nameLeft: Math.round(edge + disc + inset + 1.6 * u),
    nameSize: Math.round(3.7 * u),
    bottom: Math.max(discTop - inset + ringBox, moodCenterY + Math.ceil(mood / 2))
  };
}

/**
 * Où se pose le film d'un cadre illustré (#22637) : la loi des clients (`ringDecorFit`), la place
 * libre `room` étant celle qui sépare la boîte du contour du bord de l'image et du nom. Quand le
 * film demande plus, l'avatar et son contour se réduisent ENSEMBLE de `scale`, centrés.
 */
export type OgRingDecorPlacement = { readonly left: number; readonly top: number; readonly side: number; readonly scale: number };

export function ogRingDecorPlacement(frame: OgFrame, reach: number): OgRingDecorPlacement {
  const g = ogAuthorGeometry(frame);
  const room = Math.max(0, Math.min(g.ringTop, g.ringLeft, g.nameLeft - g.ringLeft - g.ringBox));
  const fit = ringDecorFit({ box: g.ringBox, reach, room });
  const side = 2 * Math.round(fit.side / 2);
  const centerX = g.discLeft + g.disc / 2;
  const centerY = g.discTop + g.disc / 2;
  return { left: Math.round(centerX - side / 2), top: Math.round(centerY - side / 2), side, scale: fit.scale };
}

/** La hauteur que le texte de l'Imager peut prendre, centré : jamais jusque dans la zone auteur. */
export function ogBodyMaxHeight(frame: OgFrame): number {
  const u = unit(frame);
  const clear = ogAuthorGeometry(frame).bottom + 1.5 * u;
  return Math.min(frame.height - 24 * u, frame.height - 2 * clear);
}

/** Le masque qui découpe l'avatar en rond. */
export function circleMaskSvg(size: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#FFFFFF"/></svg>`;
}

/** Le fond de la pastille d'humeur : un disque blanc, cerclé d'une ombre légère. */
export function moodBadgeSvg(size: number): string {
  const c = size / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${c}" cy="${c}" r="${c}" fill="#000000" fill-opacity="0.18"/><circle cx="${c}" cy="${c}" r="${c - Math.max(1, size * 0.04)}" fill="#FFFFFF"/></svg>`;
}

/** La pastille de l'auteur : le dégradé de la planche et son anneau blanc. */
export function avatarDiscSvg(size: number, ring: number): string {
  const full = size + 2 * ring;
  const c = full / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${full}" height="${full}"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F472B6"/><stop offset="1" stop-color="#6366F1"/></linearGradient></defs><circle cx="${c}" cy="${c}" r="${c}" fill="#FFFFFF" fill-opacity="0.85"/><circle cx="${c}" cy="${c}" r="${size / 2}" fill="url(#a)"/></svg>`;
}

/** Une pilule : le fond de la pastille de type, du ▶ d'une vidéo, de « 1/N ». */
export function pillSvg(width: number, height: number, opacity: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${height / 2}" fill="#000" fill-opacity="${opacity}"/></svg>`;
}

/** ▶ de la planche (`I.play`, viewBox 24). */
export function playGlyphSvg(size: number, color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24"><path d="M7.5 4.8v14.4L19.5 12z" fill="${color}"/></svg>`;
}

/** Le bouton rond d'un son : un disque blanc, ▶ indigo légèrement décalé. */
export function audioPlayButtonSvg(size: number, glyph: number, nudge: number): string {
  const offset = (size - glyph) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#FFFFFF"/><svg x="${offset + nudge}" y="${offset}" width="${glyph}" height="${glyph}" viewBox="0 0 24 24"><path d="M7.5 4.8v14.4L19.5 12z" fill="#1E1B4B"/></svg></svg>`;
}

/** 48 barres stables, tirées de la graine de l'identifiant (la planche : `wave(n, seed)`). */
export function ogWaveform(seedId: string, count = 48): readonly number[] {
  const seed = fnv1a32(seedId) || 7;
  const step = (x: number): number => (Math.imul(x, 1103515245) + 12345) >>> 0;
  return Array.from({ length: count }).reduce<{ readonly x: number; readonly bars: readonly number[] }>(
    (acc, _, index) => {
      const x = step(acc.x);
      const value = 0.25 + (((x >>> 16) % 1000) / 1000) * 0.75;
      const envelope = Math.sin((Math.PI * (index + 0.5)) / count) * 0.5 + 0.5;
      return { x, bars: [...acc.bars, value * envelope] };
    },
    { x: seed, bars: [] }
  ).bars;
}

export function waveformSvg(bars: readonly number[], width: number, height: number, gap: number, radius: number): string {
  const barWidth = (width - gap * (bars.length - 1)) / bars.length;
  const rects = bars
    .map((bar, index) => {
      const barHeight = Math.max(radius * 2, bar * height);
      return `<rect x="${index * (barWidth + gap)}" y="${(height - barHeight) / 2}" width="${barWidth}" height="${barHeight}" rx="${radius}" fill="#FFFFFF" fill-opacity="0.92"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${rects}</svg>`;
}

/** Le panneau translucide du motif `panneau`. */
export function panelSvg(width: number, height: number, radius: number, ink: string): string {
  const fill = ink === '#FFFFFF' ? 'fill="#FFFFFF" fill-opacity="0.08"' : 'fill="#FFFFFF" fill-opacity="0.62"';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${radius}" ${fill}/></svg>`;
}

/** Le filet du motif `filet`. */
export function ruleSvg(width: number, height: number, color: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${height / 2}" fill="${color}"/></svg>`;
}

/** L'image se pose ENTIÈRE sur son propre flou quand son format s'écarte de plus de 25 % de celui du cadre. */
export function needsBlurredBackdrop(size: { readonly width: number; readonly height: number }, frame: OgFrame): boolean {
  const ratio = size.width / size.height / (frame.width / frame.height);
  return Math.abs(ratio - 1) > 0.25;
}

/** La taille du texte de l'Imager : 6,4 cqi jusqu'à 40 caractères, 5 jusqu'à 90, 4 au-delà, modulée par la typographie. */
export function bodyFontSizePx(params: { readonly text: string; readonly typefaceScale: number; readonly frameWidth: number }): number {
  const length = Array.from(params.text).length;
  const cqi = length <= 40 ? 6.4 : length <= 90 ? 5 : 4;
  return (cqi * params.typefaceScale * params.frameWidth) / 100;
}

const PICTOGRAPHS = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0F}\u{200D}\u{20E3}\u{1F3FB}-\u{1F3FF}]/gu;

/** L'image n'embarque pas de police d'émojis : un pictogramme y serait un carré vide. */
export function withoutPictographs(text: string): string {
  return text.replace(PICTOGRAPHS, '').replace(/\s+/g, ' ').trim();
}

export function initialsOf(name: string): string {
  const words = name.replace(/^@/, '').trim().split(/\s+/).filter((word) => word.length > 0);
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toLocaleUpperCase();
}

export type OgTextRole = 'initials' | 'author' | 'mood' | 'kind' | 'mark' | 'body' | 'duration' | 'position';

export type OgTextRun = { readonly role: OgTextRole; readonly text: string };

const durationRun = (durationMs: number | null): readonly OgTextRun[] =>
  durationMs !== null && durationMs > 0 ? [{ role: 'duration', text: formatClock(durationMs / 1000) }] : [];

/** La liste FERMÉE de ce qui s'écrit dans l'image, dans l'ordre où l'habillage le pose. */
export function ogTextRuns(card: OgCard): readonly OgTextRun[] {
  const chrome: readonly OgTextRun[] = [
    { role: 'initials', text: initialsOf(card.authorName) },
    { role: 'author', text: card.authorName },
    ...(card.authorMood === null ? [] : [{ role: 'mood' as const, text: card.authorMood }]),
    { role: 'kind', text: card.kindLabel },
    { role: 'mark', text: 'meeshy' }
  ];
  const face = card.face;
  if (face.kind === 'video' || face.kind === 'audio') return [...chrome, ...durationRun(face.durationMs)];
  if (face.kind === 'image') return face.count > 1 ? [...chrome, { role: 'position', text: `1/${face.count}` }] : chrome;
  const body = withoutPictographs(face.text ?? '');
  return body.length > 0 ? [...chrome, { role: 'body', text: body }] : chrome;
}
