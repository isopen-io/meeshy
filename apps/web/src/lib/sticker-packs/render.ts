import { STICKER_LINE_HEIGHT, STICKER_PACK_LIMITS, STICKER_TEXT_BASELINE, layoutStickerText, stickerZoneFont } from '@meeshy/shared/types/sticker-pack';
import type { StickerPackItem, StickerTextZone } from '@meeshy/shared/types/sticker-pack';
import { stickerGaugeArcPath, stickerGaugeFraction, stickerGaugeShapes } from '@meeshy/shared/types/sticker-gauge';
import type { StickerGauge, StickerGaugePaint, StickerGaugeShape } from '@meeshy/shared/types/sticker-gauge';
import { stickerZoneWritten } from '@meeshy/shared/types/sticker-zone-pieces';

import { PAPER, escapeSvg } from '@/lib/mee/art';

/**
 * LE DESSIN D'UN STICKER DE PACK (#9141).
 *
 * Fixe et cinématique : l'image elle-même — un GIF ou un WebP animé s'anime
 * seul dans un `<img>`. Instant : l'image posée dans le carré de 512, puis le
 * texte de chaque zone, mis en page par `layoutStickerText` — la MÊME
 * fonction que la validation du pack — et découpé par la zone. Deux gardes,
 * pour une promesse : la mise en page tient dans la zone, et si une police
 * exotique trahissait la métrique, la découpe empêche encore le texte d'en
 * sortir. Sous les textes, chaque jauge (#23532) : la pièce graduée que le
 * film publié n'a plus, posée à la valeur que sa zone écrit. Une zone à
 * morceaux (#23531) écrit sa valeur répartie, chaque morceau dans sa boîte.
 */

const C = STICKER_PACK_LIMITS.canvas;
const WEIGHT: Readonly<Record<StickerTextZone['weight'], number>> = { regular: 500, bold: 700, black: 900 };
const ANCHOR: Readonly<Record<StickerTextZone['align'], 'start' | 'middle' | 'end'>> = { start: 'start', center: 'middle', end: 'end' };
const SYSTEM_FONTS = "system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
/** Les polices des zones sont servies telles quelles, à côté des dessins du catalogue (#23530). */
const FONTS_ROOT = '/stickers/catalogue/';

/** La police d'une zone telle que le texte l'écrit : son nom de zone et sa graisse, ou la police système à la graisse de la zone. */
function zoneFace(zone: StickerTextZone): { readonly family: string; readonly weight: number } {
  const font = stickerZoneFont(zone.font);
  if (font === undefined) return { family: SYSTEM_FONTS, weight: WEIGHT[zone.weight] };
  return { family: `'meeshy-zone-${zone.font}',${SYSTEM_FONTS}`, weight: font.weight ?? 400 };
}

/** Une déclaration par police connue des zones : le document la charge une fois, au premier texte qui l'emploie. */
function fontFaces(zones: readonly StickerTextZone[]): string {
  const fonts = new Map(
    zones.flatMap((zone) => {
      const font = stickerZoneFont(zone.font);
      return font === undefined || zone.font === undefined ? [] : [[zone.font, font] as const];
    }),
  );
  const faces = [...fonts].map(
    ([id, font]) => `@font-face{font-family:'meeshy-zone-${id}';src:url('${FONTS_ROOT}${font.file}') format('truetype');font-weight:${font.weight ?? 400};font-display:swap}`,
  );
  return faces.length === 0 ? '' : `<style>${faces.join('')}</style>`;
}

export type PackSlots = Readonly<Record<string, string>>;

/** Les valeurs qu'un Instant accepte : une par zone, non vide, jamais plus longue que sa zone ne l'admet. */
export function packSlotsFor(item: Pick<StickerPackItem, 'zones'>, typed: PackSlots): PackSlots {
  return Object.fromEntries(
    item.zones.flatMap((zone) => {
      const value = [...(typed[zone.slot]?.trim() ?? '')].slice(0, zone.maxLength).join('').trim();
      return value === '' ? [] : [[zone.slot, value]];
    }),
  );
}

const anchorX = (zone: StickerTextZone): number =>
  zone.align === 'start' ? zone.box.x : zone.align === 'end' ? zone.box.x + zone.box.width : zone.box.x + zone.box.width / 2;

/** Une zone penchée (#23796) tourne, découpe comprise, autour du centre de sa boîte. */
const tilted = (zone: StickerTextZone, svg: string): string =>
  zone.rotation === undefined || zone.rotation === 0
    ? svg
    : `<g transform="rotate(${zone.rotation} ${zone.box.x + zone.box.width / 2} ${zone.box.y + zone.box.height / 2})">${svg}</g>`;

/** Le texte d'une zone, centré verticalement dans sa boîte, ligne par ligne, penché comme elle. */
export function zoneText(zone: StickerTextZone, value: string, clipId: string): string {
  const layout = layoutStickerText(value, zone);
  const step = layout.fontSize * STICKER_LINE_HEIGHT;
  const top = zone.box.y + (zone.box.height - layout.lines.length * step) / 2;
  const x = anchorX(zone);
  const lines = layout.lines
    .map((line, i) => `<tspan x="${x}" y="${(top + i * step + layout.fontSize * STICKER_TEXT_BASELINE).toFixed(1)}">${escapeSvg(line)}</tspan>`)
    .join('');
  const { x: bx, y: by, width, height } = zone.box;
  const face = zoneFace(zone);
  return tilted(zone, `<clipPath id="${clipId}"><rect x="${bx}" y="${by}" width="${width}" height="${height}"/></clipPath><g clip-path="url(#${clipId})"><text data-zone="${escapeSvg(zone.slot)}" text-anchor="${ANCHOR[zone.align]}" font-family="${face.family}" font-size="${layout.fontSize}" font-weight="${face.weight}" fill="${zone.color}" stroke="${PAPER}" stroke-width="${(layout.fontSize * 0.14).toFixed(1)}" stroke-linejoin="round" paint-order="stroke">${lines}</text></g>`);
}

const n = (value: number): string => String(Number(value.toFixed(2)));

type Painted = { readonly attribute: string; readonly defs: string };

/** Une couleur s'écrit telle quelle ; un dégradé se déclare sous la clé de sa pièce, dans la boîte de la forme. */
function painted(paint: StickerGaugePaint, id: string): Painted {
  if ('color' in paint) return { attribute: paint.color, defs: '' };
  const { from, to, x1, y1, x2, y2 } = paint.gradient;
  return {
    attribute: `url(#${id})`,
    defs: `<linearGradient id="${id}" x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`,
  };
}

function shapeSvg(shape: StickerGaugeShape, id: string): string {
  if (shape.kind === 'bouton') {
    const stroke = shape.stroke === null ? '' : ` stroke="${shape.stroke}" stroke-width="${n(shape.strokeWidth)}"`;
    return `<circle cx="${n(shape.cx)}" cy="${n(shape.cy)}" r="${n(shape.r)}" fill="${shape.fill}"${stroke}/>`;
  }
  const paint = painted(shape.paint, id);
  const opacity = shape.opacity === 1 ? '' : ` opacity="${n(shape.opacity)}"`;
  switch (shape.kind) {
    case 'arc':
      return `${paint.defs}<path d="${stickerGaugeArcPath(shape)}" fill="none" stroke="${paint.attribute}" stroke-width="${n(shape.width)}" stroke-linecap="${shape.cap}"${opacity}/>`;
    case 'barre':
      return `${paint.defs}<rect x="${n(shape.x)}" y="${n(shape.y)}" width="${n(shape.width)}" height="${n(shape.height)}" rx="${n(shape.radius)}" fill="${paint.attribute}"${opacity}/>`;
    case 'aiguille':
      return `${paint.defs}<line x1="${n(shape.x1)}" y1="${n(shape.y1)}" x2="${n(shape.x2)}" y2="${n(shape.y2)}" stroke="${paint.attribute}" stroke-width="${n(shape.width)}" stroke-linecap="${shape.cap}"${opacity}/>`;
  }
}

/** La jauge posée à la valeur que `text` écrit, dans la matrice du dessin ; rien quand le texte ne dit aucune valeur. */
export function gaugeSvg(gauge: StickerGauge, text: string, id: string): string {
  const fraction = stickerGaugeFraction(gauge, text);
  if (fraction === null) return '';
  const shapes = stickerGaugeShapes(gauge, fraction).map((shape, i) => shapeSvg(shape, `${id}-${i}`)).join('');
  return gauge.m === undefined ? shapes : `<g transform="matrix(${gauge.m.map(n).join(' ')})">${shapes}</g>`;
}

/**
 * Le SVG d'un Instant : `imageHref` est l'adresse de l'image (une URL servie
 * pour l'affichage, une `data:` pour la rastérisation de repli). `uid` doit
 * être unique dans le document hôte : il préfixe les découpes.
 */
export function renderInstantSvg(
  item: Pick<StickerPackItem, 'zones' | 'title'> & { readonly gauges?: readonly StickerGauge[] },
  o: { readonly imageHref?: string; readonly slots: PackSlots; readonly uid: string; readonly size?: number },
): string {
  const uid = o.uid.replace(/[^a-zA-Z0-9-]/g, '');
  const size = o.size !== undefined ? String(o.size) : '100%';
  const written = (slot: string): string | undefined => o.slots[slot] ?? item.zones.find((zone) => zone.slot === slot)?.defaultText;
  const gauges = (item.gauges ?? []).map((gauge, i) => {
    const text = written(gauge.slot);
    return text === undefined ? '' : gaugeSvg(gauge, text, `pk-${uid}-g${i}`);
  });
  /* Sans image : le calque des zones posé au-dessus d'un film (#23218). */
  const image = o.imageHref === undefined ? '' : `<image href="${escapeSvg(o.imageHref)}" x="0" y="0" width="${C}" height="${C}" preserveAspectRatio="xMidYMid meet"/>`;
  const texts = item.zones
    .flatMap((zone, i) => stickerZoneWritten(zone, o.slots[zone.slot] ?? zone.defaultText).map((writing, j) => zoneText(writing.zone, writing.text, j === 0 ? `pk-${uid}-${i}` : `pk-${uid}-${i}-${j}`)))
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${C} ${C}" width="${size}" height="${size}" role="img" aria-label="${escapeSvg(item.title)}">${image}${gauges.join('')}${fontFaces(item.zones)}${texts}</svg>`;
}
