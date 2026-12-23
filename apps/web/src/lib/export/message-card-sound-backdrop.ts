import { formatDuration, normalizePeaks, type CardAudioMedia, type CardAudioStyle } from './message-card-media';
import type { CardOp } from './message-card-ops';
import { canvasFont, type CardPalette } from './message-card-templates';
import { textDirection, truncateLines, wrapText, type Measure } from './message-card-text';

/**
 * **UN SON EN FOND** (#25964) — LOI PURE, `docs/product/imager-vue-finale.md`
 * § 9 : son lecteur couvre toute la carte sous le voile, le texte par-dessus.
 * Les barres jouées prennent l'accent pendant l'export.
 */
const MARGIN = 96;
const NAME_LINES = 4;

export function soundBackdropOps(
  audio: CardAudioMedia,
  style: CardAudioStyle,
  card: { readonly width: number; readonly height: number; readonly palette: CardPalette; readonly rtl: boolean; readonly measure: Measure },
): readonly CardOp[] {
  const { width, height, palette, rtl, measure } = card;
  const native = (size: number, weight: number) => canvasFont({ family: null, weight, style: 'normal' }, size);
  const wave = (y: number, tall: number, mirror: boolean): CardOp => ({ kind: 'wave', x: 0, y, width, height: tall, peaks: normalizePeaks(audio.peaks), mirror, color: palette.accent, dim: palette.quoteInk });
  const duration: CardOp = { kind: 'text', text: formatDuration(audio.durationMs), x: rtl ? MARGIN : width - MARGIN, y: height - 60, font: native(30, 600), color: palette.replyInk, align: rtl ? 'left' : 'right', direction: 'ltr' };
  switch (style) {
    case 'onde':
      return [wave(height * 0.25, height * 0.5, true), duration];
    case 'spectre':
      return [wave(height * 0.4, height * 0.6, false), duration];
    case 'pastille': {
      const radius = 0.34 * Math.min(width, height);
      return [
        { kind: 'dot', x: width / 2, y: height / 2, radius, color: palette.accent },
        { kind: 'play', x: width / 2 + radius * 0.06, y: height / 2, size: radius * 0.8, color: '#FFFFFF' },
        duration,
      ];
    }
    case 'etiquette': {
      const size = Math.round(width * 0.12);
      const font = native(size, 700);
      const room = width - 2 * MARGIN;
      const lines = truncateLines(wrapText(audio.name, room, font, measure), NAME_LINES, room, font, measure);
      const leading = Math.round(size * 1.15);
      const top = (height - lines.length * leading) / 2;
      return [
        ...lines.map((text, index): CardOp => ({ kind: 'text', text, x: rtl ? width - MARGIN : MARGIN, y: top + index * leading + size, font, color: palette.accent, align: rtl ? 'right' : 'left', direction: textDirection(text) })),
        duration,
      ];
    }
  }
}
