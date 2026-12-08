import type { StickerCompositionLayer, StickerCompositionPlan } from '@meeshy/shared/utils/sticker-composition';

/**
 * **LA PEINTURE D'UN STICKER CONSTRUIT** (#22985) — le sticker d'origine et la
 * réponse posés dans le carré de 512 selon la loi partagée
 * `stickerCompositionPlan` (#22982). Un sticker se pose ENTIER (contenu dans
 * son calque) ; une image ou une image de vidéo REMPLIT son calque, dans un
 * cadre arrondi ; des emoji s'y écrivent ; un texte se pose dans la bande de
 * légende, sur deux lignes au plus, contouré pour rester lisible sur tout fond.
 * Le fond reste transparent.
 */

export type StickerLayerSource = { readonly image: CanvasImageSource; readonly width: number; readonly height: number };

export type ComposedReplyPaint =
  | { readonly kind: 'text' | 'emoji'; readonly text: string }
  | { readonly kind: 'sticker' | 'image' | 'video'; readonly source: StickerLayerSource };

const CAPTION_FONT = '800 {size}px system-ui, -apple-system, "Segoe UI", sans-serif';
const EMOJI_FONT = '{size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
const fontOf = (pattern: string, size: number): string => pattern.replace('{size}', String(Math.round(size)));

type Box = { readonly x: number; readonly y: number; readonly side: number };

const boxOf = (layer: StickerCompositionLayer, side: number): Box => {
  const boxSide = layer.size * side;
  return { x: layer.cx * side - boxSide / 2, y: layer.cy * side - boxSide / 2, side: boxSide };
};

function drawContained(ctx: CanvasRenderingContext2D, source: StickerLayerSource, box: Box): void {
  if (source.width <= 0 || source.height <= 0) return;
  const scale = Math.min(box.side / source.width, box.side / source.height);
  const width = source.width * scale;
  const height = source.height * scale;
  ctx.drawImage(source.image, box.x + (box.side - width) / 2, box.y + (box.side - height) / 2, width, height);
}

function drawCovering(ctx: CanvasRenderingContext2D, source: StickerLayerSource, box: Box, cornerRadius: number): void {
  if (source.width <= 0 || source.height <= 0) return;
  const crop = Math.min(source.width, source.height);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.side, box.side, cornerRadius * box.side);
  ctx.clip();
  ctx.drawImage(source.image, (source.width - crop) / 2, (source.height - crop) / 2, crop, crop, box.x, box.y, box.side, box.side);
  ctx.restore();
}

function withRotation(ctx: CanvasRenderingContext2D, layer: StickerCompositionLayer, side: number, paint: () => void): void {
  ctx.save();
  if (layer.rotation !== 0) {
    ctx.translate(layer.cx * side, layer.cy * side);
    ctx.rotate((layer.rotation * Math.PI) / 180);
    ctx.translate(-layer.cx * side, -layer.cy * side);
  }
  paint();
  ctx.restore();
}

/** Les lignes d'une légende : mot à mot, `maxLines` au plus, la dernière tronquée d'une ellipse si le texte déborde. */
export function captionLines(text: string, maxLines: number, fits: (line: string) => boolean): readonly string[] {
  const words = text.trim().split(/\s+/).filter((word) => word !== '');
  const lines = words.reduce<string[]>((acc, word) => {
    const last = acc[acc.length - 1];
    if (last !== undefined && fits(`${last} ${word}`)) return [...acc.slice(0, -1), `${last} ${word}`];
    return [...acc, word];
  }, []);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const shortened = (line: string): string => (line === '' || fits(`${line}…`) ? line.trimEnd() : shortened([...line].slice(0, -1).join('')));
  return [...kept.slice(0, -1), `${shortened(kept[maxLines - 1] ?? '')}…`];
}

function paintCaption(ctx: CanvasRenderingContext2D, plan: StickerCompositionPlan, text: string): void {
  const caption = plan.caption;
  if (caption === null) return;
  const side = plan.side;
  const width = caption.width * side;
  const lineHeight = (caption.height * side) / caption.maxLines;
  const size = lineHeight * 0.82;
  ctx.font = fontOf(CAPTION_FONT, size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = size * 0.18;
  // harmony-exempt: encre du sticker peinte en canvas dans le fichier exporté, hors du DOM
  ctx.strokeStyle = '#111827';
  // harmony-exempt: encre du sticker peinte en canvas dans le fichier exporté, hors du DOM
  ctx.fillStyle = '#FFFFFF';
  const lines = captionLines(text, caption.maxLines, (line) => ctx.measureText(line).width <= width);
  const top = caption.y * side + (caption.height * side - lines.length * lineHeight) / 2;
  lines.forEach((line, index) => {
    const y = top + lineHeight * (index + 0.5);
    ctx.strokeText(line, (caption.x + caption.width / 2) * side, y, width);
    ctx.fillText(line, (caption.x + caption.width / 2) * side, y, width);
  });
}

export function paintStickerComposition(
  ctx: CanvasRenderingContext2D,
  input: { readonly plan: StickerCompositionPlan; readonly origin: StickerLayerSource | null; readonly reply: ComposedReplyPaint },
): void {
  const { plan, origin, reply } = input;
  ctx.clearRect(0, 0, plan.side, plan.side);
  for (const layer of plan.layers) {
    const box = boxOf(layer, plan.side);
    withRotation(ctx, layer, plan.side, () => {
      if (layer.role === 'origin') {
        if (origin !== null) drawContained(ctx, origin, box);
        return;
      }
      if (reply.kind === 'emoji') {
        ctx.font = fontOf(EMOJI_FONT, box.side * 0.8);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(reply.text, box.x + box.side / 2, box.y + box.side / 2, box.side);
        return;
      }
      if (reply.kind === 'sticker') drawContained(ctx, reply.source, box);
      if (reply.kind === 'image' || reply.kind === 'video') drawCovering(ctx, reply.source, box, layer.cornerRadius);
    });
  }
  if (reply.kind === 'text') paintCaption(ctx, plan, reply.text);
}
