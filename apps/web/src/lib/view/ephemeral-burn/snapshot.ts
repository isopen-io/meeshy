/**
 * LA BULLE REDESSINÉE (#17941) — un DOM ne se lit pas en texture sans tainter le
 * canvas. La rangée est donc REPEINTE dans un canvas 2D, qui devient la texture
 * du fragment : le fond de chaque élément peint (rectangle arrondi, couleur et
 * rayon calculés ; un dégradé, de sa première couleur), puis le texte, mot par
 * mot, aux boîtes que `Range.getClientRects()` donne — police et couleur du
 * parent. Un média (image, vidéo, SVG, cadre) est peint comme un BLOC de la
 * couleur du fond qui le porte : une image d'une autre origine tainterait le
 * canvas, et la conception veut de toute façon qu'un média brûle en nappe.
 *
 * Deux temps, pour être témoigné : `planBubblePaint` lit (au travers de
 * `BubbleMeasure`, que les témoins remplacent) et rend une liste
 * d'opérations relatives à la rangée ; `paintBubblePlan` les exécute.
 */

export type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type BubbleStyle = {
  readonly backgroundColor: string;
  readonly backgroundImage: string;
  readonly radius: number;
  readonly color: string;
  readonly font: string;
  readonly hidden: boolean;
};

export type BubbleMeasure = {
  rectOf(element: Element): Box;
  styleOf(element: Element): BubbleStyle;
  wordBoxes(node: Text): readonly { readonly text: string; readonly box: Box }[];
};

export type PaintOp =
  | { readonly kind: 'box'; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly radius: number; readonly color: string }
  | { readonly kind: 'text'; readonly text: string; readonly x: number; readonly y: number; readonly font: string; readonly color: string };

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const MEDIA_TAGS = new Set(['IMG', 'VIDEO', 'CANVAS', 'SVG', 'PICTURE', 'IFRAME', 'OBJECT', 'EMBED']);
/** Une bulle n'a pas des milliers de mots ; au-delà, le reste brûle avec le fond. */
const MAX_OPS = 1500;

const isTransparent = (color: string): boolean => color === '' || color === 'transparent' || /rgba\([^)]*,\s*0(\.0+)?\)$/.test(color) || /\/\s*0\)$/.test(color);

const firstGradientColor = (image: string): string | null => {
  if (!image.includes('gradient')) return null;
  return /(rgba?\([^)]*\)|#[0-9a-f]{3,8}\b)/i.exec(image)?.[1] ?? null;
};

const fillOf = (style: BubbleStyle): string | null => {
  if (!isTransparent(style.backgroundColor)) return style.backgroundColor;
  return firstGradientColor(style.backgroundImage);
};

// harmony-exempt: peint sur un canvas hors du DOM, où aucune variable CSS ne se résout
const MEDIA_FALLBACK = 'rgba(128, 128, 128, 0.6)';

export function planBubblePaint(root: Element, measure: BubbleMeasure, options: { readonly skip?: Element } = {}): readonly PaintOp[] {
  const origin = measure.rectOf(root);
  const ops: PaintOp[] = [];
  const relative = (box: Box): Box => ({ x: box.x - origin.x, y: box.y - origin.y, width: box.width, height: box.height });

  const visit = (element: Element, inherited: string | null): void => {
    if (ops.length >= MAX_OPS || element === options.skip) return;
    const style = measure.styleOf(element);
    if (style.hidden) return;
    const own = fillOf(style);
    const box = relative(measure.rectOf(element));
    if (MEDIA_TAGS.has(element.tagName.toUpperCase())) {
      ops.push({ kind: 'box', ...box, radius: style.radius, color: own ?? inherited ?? MEDIA_FALLBACK });
      return;
    }
    if (own !== null && box.width > 0 && box.height > 0) ops.push({ kind: 'box', ...box, radius: style.radius, color: own });
    const fill = own ?? inherited;
    for (const child of Array.from(element.childNodes)) {
      if (ops.length >= MAX_OPS) return;
      if (child.nodeType === ELEMENT_NODE) visit(child as Element, fill);
      if (child.nodeType !== TEXT_NODE) continue;
      for (const word of measure.wordBoxes(child as Text)) {
        const at = relative(word.box);
        ops.push({ kind: 'text', text: word.text, x: at.x, y: at.y + at.height / 2, font: style.font, color: style.color });
      }
    }
  };

  visit(root, null);
  return ops;
}

export type PaintCanvas2d = {
  fillStyle: string | CanvasGradient | CanvasPattern;
  font: string;
  textBaseline: CanvasTextBaseline;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  beginPath(): void;
  roundRect?: (x: number, y: number, width: number, height: number, radii: number) => void;
  rect(x: number, y: number, width: number, height: number): void;
  fill(): void;
  fillText(text: string, x: number, y: number): void;
};

export function paintBubblePlan(ctx: PaintCanvas2d, ops: readonly PaintOp[], at: { readonly ratio: number; readonly offsetX: number; readonly offsetY: number }): void {
  ctx.setTransform(at.ratio, 0, 0, at.ratio, at.offsetX * at.ratio, at.offsetY * at.ratio);
  ctx.textBaseline = 'middle';
  for (const op of ops) {
    ctx.fillStyle = op.color;
    if (op.kind === 'text') {
      ctx.font = op.font;
      ctx.fillText(op.text, op.x, op.y);
      continue;
    }
    ctx.beginPath();
    const radius = Math.max(0, Math.min(op.radius, op.width / 2, op.height / 2));
    if (ctx.roundRect === undefined) ctx.rect(op.x, op.y, op.width, op.height);
    else ctx.roundRect(op.x, op.y, op.width, op.height, radius);
    ctx.fill();
  }
}

const rectToBox = (rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number }): Box => ({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });

/** La mesure du vrai navigateur : styles calculés et boîtes de mots par `Range`. */
export const domBubbleMeasure: BubbleMeasure = {
  rectOf: (element) => rectToBox(element.getBoundingClientRect()),
  styleOf: (element) => {
    const style = getComputedStyle(element);
    return {
      backgroundColor: style.backgroundColor,
      backgroundImage: style.backgroundImage,
      radius: Number.parseFloat(style.borderTopLeftRadius) || 0,
      color: style.color,
      font: style.font !== '' ? style.font : `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`,
      hidden: style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0',
    };
  },
  wordBoxes: (node) => {
    const document = node.ownerDocument;
    if (typeof document.createRange !== 'function') return [];
    const range = document.createRange();
    return Array.from(node.data.matchAll(/\S+/g)).flatMap((match) => {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      const first = range.getClientRects()[0];
      return first === undefined || first.width === 0 ? [] : [{ text: match[0], box: rectToBox(first) }];
    });
  },
};
