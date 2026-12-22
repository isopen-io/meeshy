import '@/styles/story-fonts.css';

import { CENTERED_FRAMING, framedBox, type CardBox, type CardFraming, type CardPixels } from './message-card-framing';
import { layoutMessageCard, type CardLayout, type CardOp, type CardRegion, type MessageCardInput } from './message-card-layout';
import { opsBetween } from './message-card-scroll';
import { measuredInput } from './message-card-sticker';
import { MEESHY_PNG_METADATA, withPngMetadata } from './png-metadata';
import { canvasFont, templateFonts, templateOf, type CardPalette, type MessageCardTemplate } from './message-card-templates';

/**
 * **LA PEINTURE D'UNE CARTE D'EXPORT** — la moitié impure de
 * `message-card-layout.ts` : elle ATTEND les polices du template (une carte
 * peinte avant l'arrivée du WOFF2 figerait la police système dans l'image),
 * mesure avec le vrai contexte, peint, et rend un PNG signé Meeshy dans ses
 * métadonnées (`png-metadata.ts`).
 *
 * UN SEUL MOTEUR pour l'image exportée, les vignettes de la galerie et les
 * images d'un export animé (`message-card-motion.ts`) : ce que la miniature
 * montre est ce que l'image portera.
 *
 * Chargée à la demande, au premier « Imager » : ni le fil ni le menu ne paient
 * ce module, ni les `@font-face` qu'il importe.
 */

export type Paintable = Pick<
  CanvasRenderingContext2D,
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
  | 'globalAlpha'
  | 'fillRect'
  | 'fillText'
  | 'measureText'
  | 'beginPath'
  | 'arc'
  | 'moveTo'
  | 'lineTo'
  | 'stroke'
  | 'fill'
  | 'setLineDash'
  | 'save'
  | 'restore'
  | 'translate'
  | 'rotate'
  | 'createLinearGradient'
  | 'createRadialGradient'
  | 'roundRect'
  | 'closePath'
  | 'clip'
  | 'drawImage'
> & { direction: CanvasDirection; lineCap: CanvasLineCap };

/** Une source de pixels : une image décodée, ou la vidéo elle-même (sa frame COURANTE). */
export type CardSource = CanvasImageSource & {
  readonly width?: number | SVGAnimatedLength;
  readonly height?: number | SVGAnimatedLength;
  readonly videoWidth?: number;
  readonly videoHeight?: number;
};

/**
 * CE QUE LE PEINTRE REÇOIT EN PLUS DE LA MISE EN PAGE :
 *  - `sources` : les pixels des médias, par rang (`null` : pas encore là, ou
 *    refusé — un cadre neutre prend sa place, jamais un trou) ;
 *  - `progress` : l'avancement d'un export animé, de 0 à 1 — l'onde d'un audio
 *    se colore jusque-là ;
 *  - `strokeFloor` : l'épaisseur MINIMALE d'un trait, en pixels de la carte.
 *    Une vignette réduit la carte au cinquième : l'orbite (3 px, pointillé de
 *    2) y tombait sous le pixel, et le séparateur DISPARAISSAIT de la
 *    miniature. La vignette relève donc ses traits à un pixel et demi d'écran —
 *    le même dessin, lisible à sa taille.
 */
export type PaintOptions = {
  readonly sources?: readonly (CardSource | null)[];
  readonly progress?: number | null;
  readonly strokeFloor?: number;
  /**
   * Une image d'une carte qui DÉFILE (#18671) : le décalage du contenu, en
   * pixels de carte. Le fond, le voile, le cadre et le filigrane remplissent
   * la FENÊTRE (`viewportHeight`) et restent fixes ; seul le contenu glisse.
   */
  readonly scrollOffset?: number;
};

type ResolvedOptions = { readonly sources: readonly (CardSource | null)[]; readonly progress: number | null; readonly strokeFloor: number };

/** L'épaisseur minimale d'un trait pour qu'il reste visible à l'échelle `scale` : un pixel et demi d'écran. */
export const strokeFloorAt = (scale: number): number => (scale >= 1 ? 0 : 1.5 / scale);

/** Le fichier de chaque police du template — attendu, jamais espéré ; une police absente laisse la pile native. */
export async function loadCardFonts(template: MessageCardTemplate, fonts: Pick<FontFaceSet, 'load'> | undefined): Promise<void> {
  if (fonts === undefined) return;
  await Promise.all(templateFonts(template).map((font) => fonts.load(canvasFont(font, 40)).catch(() => undefined)));
}

function paintBackground(ctx: Paintable, layout: CardLayout, palette: CardPalette): void {
  const gradient = ctx.createLinearGradient(0, 0, layout.width * 0.35, layout.height);
  for (const [offset, color] of palette.background) gradient.addColorStop(offset, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, layout.width, layout.height);
  if (palette.glow !== null) {
    const glow = ctx.createRadialGradient(layout.width * 0.85, layout.height * 0.12, 0, layout.width * 0.85, layout.height * 0.12, layout.width * 0.9);
    glow.addColorStop(0, palette.glow);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, layout.width, layout.height);
  }
}

/** Le filigrane : « Meeshy @pseudo », en diagonale, répété sur toute la carte. */
function paintWatermark(ctx: Paintable, layout: CardLayout, palette: CardPalette): void {
  ctx.save();
  ctx.globalAlpha = palette.watermarkAlpha;
  ctx.fillStyle = palette.watermarkInk;
  ctx.font = canvasFont({ family: null, weight: 700, style: 'normal' }, 34);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.direction = 'ltr';
  ctx.translate(layout.width / 2, layout.height / 2);
  ctx.rotate(-Math.PI / 7);
  const step = ctx.measureText(`${layout.watermark}    `).width;
  const span = Math.hypot(layout.width, layout.height);
  for (let row = -span / 2; row < span / 2; row += 150) {
    const shift = ((row / 150) % 2) * (step / 2);
    for (let x = -span / 2 - step + shift; x < span / 2; x += step) ctx.fillText(layout.watermark, x, row);
  }
  ctx.restore();
}

/** Les dimensions intrinsèques d'une source — la vidéo par `videoWidth`, le reste par `width`. */
function sizeOf(source: CardSource): { readonly width: number; readonly height: number } {
  const numeric = (value: number | SVGAnimatedLength | undefined): number => (typeof value === 'number' ? value : 0);
  const width = source.videoWidth !== undefined && source.videoWidth > 0 ? source.videoWidth : numeric(source.width);
  const height = source.videoHeight !== undefined && source.videoHeight > 0 ? source.videoHeight : numeric(source.height);
  return { width, height };
}

const drawFramed = (ctx: Paintable, source: CardSource, pixels: CardPixels, visual: { readonly framing?: CardFraming }, box: CardBox): void => {
  const at = framedBox(visual.framing ?? CENTERED_FRAMING, pixels, box);
  ctx.drawImage(source, at.x, at.y, at.width, at.height);
};

/** Pose une source en « cover » dans son cadre arrondi, selon son cadrage : elle le remplit, sans jamais se déformer. */
function paintMedia(ctx: Paintable, op: Extract<CardOp, { kind: 'media' }>, source: CardSource | null): void {
  if (op.contain === true) {
    paintContained(ctx, op, source);
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(op.x, op.y, op.width, op.height, op.corners === undefined ? op.radius : [...op.corners]);
  ctx.clip();
  ctx.fillStyle = 'rgba(127, 127, 127, 0.28)';
  ctx.fillRect(op.x, op.y, op.width, op.height);
  const size = source === null ? null : sizeOf(source);
  if (source !== null && size !== null && size.width > 0 && size.height > 0) drawFramed(ctx, source, size, op, op);
  ctx.restore();
}

/** Pose un sticker AJUSTÉ (« contain ») : tout le dessin, centré dans son cadre, sans clip arrondi ni fond — son alpha reste transparent. */
function paintContained(ctx: Paintable, op: Extract<CardOp, { kind: 'media' }>, source: CardSource | null): void {
  const size = source === null ? null : sizeOf(source);
  if (source === null || size === null || size.width <= 0 || size.height <= 0) return;
  const scale = Math.min(op.width / size.width, op.height / size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  ctx.drawImage(source, op.x + (op.width - width) / 2, op.y + (op.height - height) / 2, width, height);
}

function paintWave(ctx: Paintable, op: Extract<CardOp, { kind: 'wave' }>, progress: number | null): void {
  const count = op.peaks.length;
  if (count === 0) return;
  const pitch = op.width / count;
  const bar = Math.max(2, pitch * 0.55);
  const middle = op.y + op.height / 2;
  op.peaks.forEach((peak, i) => {
    const h = Math.max(bar, peak * op.height);
    const x = op.x + i * pitch + (pitch - bar) / 2;
    ctx.fillStyle = progress === null || (i + 0.5) / count <= progress ? op.color : op.dim;
    ctx.beginPath();
    ctx.roundRect(x, op.mirror ? middle - h / 2 : op.y + op.height - h, bar, h, bar / 2);
    ctx.fill();
  });
}

function paintText(ctx: Paintable, op: Extract<CardOp, { kind: 'text' }>): void {
  ctx.font = op.font;
  ctx.fillStyle = op.color;
  ctx.textAlign = op.align;
  ctx.direction = op.direction;
  if (op.rotate === undefined) {
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(op.text, op.x, op.y);
    return;
  }
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.translate(op.x, op.y);
  ctx.rotate(op.rotate);
  ctx.fillText(op.text, 0, 0);
  ctx.restore();
}

function paintSeparator(ctx: Paintable, op: Extract<CardOp, { kind: 'separator' }>, strokeFloor: number): void {
  const middle = (op.x1 + op.x2) / 2;
  const lineWidth = Math.max(op.lineWidth, strokeFloor);
  const grow = lineWidth / op.lineWidth;
  ctx.save();
  ctx.strokeStyle = op.color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.setLineDash(op.dash.map((length) => length * grow));
  ctx.beginPath();
  if (op.radius === 0) {
    ctx.moveTo(op.x1, op.y);
    ctx.lineTo(op.x2, op.y);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const radius = Math.max(op.radius, 2 * lineWidth);
  ctx.moveTo(op.x1, op.y);
  ctx.lineTo(middle - radius - 18, op.y);
  ctx.moveTo(middle + radius + 18, op.y);
  ctx.lineTo(op.x2, op.y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(middle, op.y, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** Deux maillons couchés en diagonale, qui se tiennent par le milieu. */
function paintChain(ctx: Paintable, op: Extract<CardOp, { kind: 'chain' }>, strokeFloor: number): void {
  const { size } = op;
  const width = size * 0.6;
  const height = size * 0.36;
  ctx.save();
  ctx.translate(op.x, op.y);
  ctx.rotate(-Math.PI / 4);
  ctx.strokeStyle = op.color;
  ctx.lineWidth = Math.max(size * 0.12, strokeFloor);
  ctx.setLineDash([]);
  for (const x of [-size * 0.56, size * 0.56 - width]) {
    ctx.beginPath();
    ctx.roundRect(x, -height / 2, width, height, height / 2);
    ctx.stroke();
  }
  ctx.restore();
}

function paintOp(ctx: Paintable, op: CardOp, options: ResolvedOptions): void {
  if (options.progress !== null && (op.kind === 'dot' || op.kind === 'play') && op.still === true) return;
  switch (op.kind) {
    case 'text':
      paintText(ctx, op);
      return;
    case 'media':
      paintMedia(ctx, op, options.sources[op.index] ?? null);
      return;
    case 'wave':
      paintWave(ctx, op, options.progress);
      return;
    case 'play': {
      const half = op.size / 2;
      ctx.fillStyle = op.color;
      ctx.beginPath();
      ctx.moveTo(op.x - half * 0.8, op.y - half);
      ctx.lineTo(op.x + half, op.y);
      ctx.lineTo(op.x - half * 0.8, op.y + half);
      ctx.closePath();
      ctx.fill();
      return;
    }
    case 'bar': {
      const width = Math.max(op.width, options.strokeFloor);
      ctx.fillStyle = op.color;
      ctx.beginPath();
      ctx.roundRect(op.x - (width - op.width) / 2, op.y, width, op.height, width / 2);
      ctx.fill();
      return;
    }
    case 'panel':
      ctx.fillStyle = op.color;
      ctx.beginPath();
      ctx.roundRect(op.x, op.y, op.width, op.height, op.corners === undefined ? op.radius : [...op.corners]);
      ctx.fill();
      return;
    case 'chain':
      paintChain(ctx, op, options.strokeFloor);
      return;
    case 'dot':
      ctx.fillStyle = op.color;
      ctx.beginPath();
      ctx.arc(op.x, op.y, Math.max(op.radius, options.strokeFloor), 0, Math.PI * 2);
      ctx.fill();
      return;
    case 'separator':
      paintSeparator(ctx, op, options.strokeFloor);
      return;
  }
}

/** Le visuel EN FOND (#9236) : toute la carte en « cover », sous le voile de la palette — droit, comme le fond. */
function paintBackdrop(ctx: Paintable, layout: CardLayout, sources: readonly (CardSource | null)[]): void {
  const { backdrop } = layout;
  if (backdrop === null) return;
  const source = sources[backdrop.index] ?? null;
  const size = source === null ? null : sizeOf(source);
  if (source !== null && size !== null && size.width > 0 && size.height > 0) drawFramed(ctx, source, size, backdrop, { x: 0, y: 0, width: layout.width, height: layout.height });
  ctx.fillStyle = backdrop.veil;
  ctx.fillRect(0, 0, layout.width, layout.height);
}

export function paintMessageCard(ctx: Paintable, layout: CardLayout, template: MessageCardTemplate, options: PaintOptions = {}): void {
  const viewport = layout.viewportHeight ?? null;
  if (options.scrollOffset !== undefined && viewport !== null) {
    paintScrollFrame(ctx, { ...layout, height: viewport }, layout, template, options);
    return;
  }
  paintBackground(ctx, layout, template.palette);
  paintBackdrop(ctx, layout, options.sources ?? []);
  const resolved: ResolvedOptions = { sources: options.sources ?? [], progress: options.progress ?? null, strokeFloor: options.strokeFloor ?? 0 };
  for (const op of layout.fixed ?? []) paintOp(ctx, op, resolved);
  paintWatermark(ctx, layout, template.palette);
  if (layout.tilt === 0) {
    for (const op of layout.ops) paintOp(ctx, op, resolved);
    return;
  }
  ctx.save();
  ctx.translate(layout.width / 2, layout.height / 2);
  ctx.rotate(layout.tilt);
  ctx.translate(-layout.width / 2, -layout.height / 2);
  for (const op of layout.ops) paintOp(ctx, op, resolved);
  ctx.restore();
}

/** Une image de la vidéo qui défile : `frame` est la fenêtre, `layout` la carte entière ; seul ce que la fenêtre montre se peint. */
function paintScrollFrame(ctx: Paintable, frame: CardLayout, layout: CardLayout, template: MessageCardTemplate, options: PaintOptions): void {
  const offset = Math.max(0, Math.min(layout.height - frame.height, options.scrollOffset ?? 0));
  const resolved: ResolvedOptions = { sources: options.sources ?? [], progress: options.progress ?? null, strokeFloor: options.strokeFloor ?? 0 };
  paintBackground(ctx, frame, template.palette);
  paintBackdrop(ctx, frame, resolved.sources);
  for (const op of layout.fixed ?? []) paintOp(ctx, op, resolved);
  paintWatermark(ctx, frame, template.palette);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, frame.width, frame.height, 0);
  ctx.clip();
  ctx.translate(0, -offset);
  if (layout.tilt !== 0) {
    const middle = offset + frame.height / 2;
    ctx.translate(layout.width / 2, middle);
    ctx.rotate(layout.tilt);
    ctx.translate(-layout.width / 2, -middle);
  }
  for (const op of opsBetween(layout, offset - frame.height / 4, offset + frame.height * 1.25)) paintOp(ctx, op, resolved);
  ctx.restore();
}

/** Les hauteurs d'une carte qui défile, mesurées avec le vrai contexte — `null` quand elle tient dans son format (ou que le canvas est refusé). */
export async function measureCardScroll(
  input: MessageCardInput,
  doc: Document = document,
  sources: readonly (CardSource | null)[] = [],
): Promise<{ readonly contentHeight: number; readonly viewportHeight: number } | null> {
  await loadCardFonts(templateOf(input.template), doc.fonts);
  const ctx = doc.createElement('canvas').getContext('2d');
  if (ctx === null) return null;
  const layout = layoutMessageCard(measuredInput({ ...input, unbounded: true }, sources), (text, font) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  });
  const viewport = layout.viewportHeight ?? null;
  return viewport === null ? null : { contentHeight: layout.height, viewportHeight: viewport };
}

/** Un visuel que l'aperçu laisse cadrer : son rang, son cadre sur la carte, ses pixels. */
export type CardVisual = { readonly index: number; readonly box: CardBox; readonly pixels: CardPixels };

export function cardVisualsOf(layout: CardLayout, sources: readonly (CardSource | null)[]): readonly CardVisual[] {
  const whole = { x: 0, y: 0, width: layout.width, height: layout.viewportHeight ?? layout.height };
  const placed = [
    ...(layout.backdrop === null ? [] : [{ index: layout.backdrop.index, box: whole }]),
    ...layout.ops.flatMap((op) => (op.kind === 'media' && op.contain !== true ? [{ index: op.index, box: { x: op.x, y: op.y, width: op.width, height: op.height } }] : [])),
  ];
  return placed.flatMap(({ index, box }) => {
    const source = sources[index] ?? null;
    const pixels = source === null ? null : sizeOf(source);
    return pixels === null || pixels.width <= 0 || pixels.height <= 0 ? [] : [{ index, box, pixels }];
  });
}

export type RenderedMessageCard = {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  readonly truncated: boolean;
  /** Les zones touchables de l'aperçu, en pixels de la carte. */
  readonly regions: readonly CardRegion[];
  readonly visuals: readonly CardVisual[];
};

type Painted = { readonly layout: CardLayout; readonly blob: Blob };

/**
 * Mesure et peint la carte DANS `canvas` — `null` si le navigateur refuse le
 * contexte (mémoire, contexte perdu). `width` : la largeur voulue, `null` pour
 * la pleine taille. L'échelle se lit sur la MISE EN PAGE : un paysage fait 1920
 * de large, une story 1080.
 */
async function paintInto(canvas: HTMLCanvasElement, input: MessageCardInput, doc: Document, width: number | null, sources: readonly (CardSource | null)[]): Promise<CardLayout | null> {
  const template = templateOf(input.template);
  await loadCardFonts(template, doc.fonts);
  const ctx = canvas.getContext('2d');
  if (ctx === null) return null;
  const layout = layoutMessageCard(measuredInput(input, sources), (text, font) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  });
  const scale = width === null ? 1 : width / layout.width;
  canvas.width = Math.max(1, Math.round(layout.width * scale));
  canvas.height = Math.max(1, Math.round(layout.height * scale));
  if (scale !== 1) ctx.scale(scale, scale);
  paintMessageCard(ctx, layout, template, { sources, strokeFloor: strokeFloorAt(scale) });
  return layout;
}

async function paintCard(input: MessageCardInput, doc: Document, width: number | null, sources: readonly (CardSource | null)[]): Promise<Painted | null> {
  const canvas = doc.createElement('canvas');
  const layout = await paintInto(canvas, input, doc, width, sources);
  if (layout === null) return null;
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return blob === null ? null : { layout, blob };
}

/**
 * La carte peinte EN DIRECT, sous le doigt qui cadre un visuel : la même
 * peinture que l'export, dans un canvas affiché, sans jamais fabriquer de
 * fichier — l'encodage PNG coûterait plus que l'image à montrer.
 */
export async function drawMessageCard(canvas: HTMLCanvasElement, input: MessageCardInput, width: number, sources: readonly (CardSource | null)[] = [], doc: Document = document): Promise<boolean> {
  return (await paintInto(canvas, input, doc, width, sources)) !== null;
}

/** Rend la carte en PNG — `null` si le navigateur refuse le canvas (mémoire, contexte perdu). */
export async function renderMessageCard(
  input: MessageCardInput,
  doc: Document = document,
  sources: readonly (CardSource | null)[] = [],
): Promise<RenderedMessageCard | null> {
  const painted = await paintCard(input, doc, null, sources);
  if (painted === null) return null;
  const stamped = withPngMetadata(new Uint8Array(await painted.blob.arrayBuffer()), MEESHY_PNG_METADATA);
  const blob = new Blob([stamped], { type: 'image/png' });
  const { layout } = painted;
  return { blob, width: layout.width, height: layout.height, truncated: layout.truncated, regions: layout.regions, visuals: cardVisualsOf(layout, sources) };
}

/**
 * La VIGNETTE d'une carte, pour la galerie : la même peinture, réduite à
 * `width` pixels de large, ses traits relevés au pixel d'écran. Elle ne quitte
 * jamais l'appareil — ni métadonnées, ni compteur d'usage.
 */
export async function renderMessageCardThumbnail(
  input: MessageCardInput,
  width: number,
  doc: Document = document,
  sources: readonly (CardSource | null)[] = [],
): Promise<Blob | null> {
  const painted = await paintCard(input, doc, width, sources);
  return painted?.blob ?? null;
}
