/**
 * **L'EXTRAIT D'UN SON OU D'UNE VIDÉO** (#25964) — LOI PURE à trois miroirs,
 * vecteurs `packages/shared/fixtures/imager/clip.vectors.json`. Tout par
 * défaut ; sinon une durée, une part, ou deux poignées. La fenêtre tient
 * toujours dans le média, dure au moins une seconde, et six au plus en GIF.
 */
export type CardClipOutput = 'gif' | 'video';
export type CardClipLength = 's3' | 's5' | 's6' | 's15' | 's30' | 's60' | 'q1' | 'q2' | 'q3' | 'all';
export type CardClipWindow = { readonly start: number; readonly duration: number };

export const MIN_CLIP_SECONDS = 1;
export const GIF_CLIP_SECONDS = 6;
/** Sans durée connue, on anime six secondes depuis le début. */
export const UNKNOWN_CLIP_SECONDS = 6;
const LONG_MEDIA_SECONDS = 60;

const FIXED: Readonly<Partial<Record<CardClipLength, number>>> = { s3: 3, s5: 5, s6: 6, s15: 15, s30: 30, s60: 60 };
const PARTS: Readonly<Partial<Record<CardClipLength, number>>> = { q1: 0.25, q2: 0.5, q3: 0.75 };

const milli = (seconds: number): number => Math.round(seconds * 1000) / 1000;
const known = (total: number | null): number | null => (total !== null && Number.isFinite(total) && total > 0 ? total : null);
const ceilingOf = (output: CardClipOutput, total: number): number => (output === 'gif' ? Math.min(GIF_CLIP_SECONDS, total) : total);
const floorOf = (total: number): number => Math.min(MIN_CLIP_SECONDS, total);

export function clipLengths(output: CardClipOutput, total: number | null): readonly CardClipLength[] {
  const whole = known(total);
  if (whole === null) return [];
  const fixed = (output === 'gif' ? (['s3', 's6'] as const) : (['s5', 's15', 's30', 's60'] as const)).filter((length) => (FIXED[length] ?? 0) < whole);
  if (output === 'gif') return whole <= GIF_CLIP_SECONDS ? [...fixed, 'all'] : fixed;
  return [...fixed, ...(whole > LONG_MEDIA_SECONDS ? (['q1', 'q2', 'q3'] as const) : []), 'all'];
}

export const defaultClipLength = (output: CardClipOutput, total: number | null): CardClipLength => (output === 'gif' && (known(total) ?? 0) > GIF_CLIP_SECONDS ? 's6' : 'all');

export function clipWindow(params: { readonly output: CardClipOutput; readonly total: number | null; readonly length: CardClipLength; readonly start: number }): CardClipWindow {
  const whole = known(params.total);
  if (whole === null) return { start: 0, duration: UNKNOWN_CLIP_SECONDS };
  const wanted = FIXED[params.length] ?? (PARTS[params.length] ?? 1) * whole;
  const duration = Math.max(floorOf(whole), Math.min(wanted, ceilingOf(params.output, whole)));
  const start = Number.isFinite(params.start) ? params.start : 0;
  return { start: milli(Math.min(Math.max(0, start), whole - duration)), duration: milli(duration) };
}

/** Tirer une poignée : l'autre bord ne bouge pas. */
export function trimClip(window: CardClipWindow, handle: 'start' | 'end', to: number, media: { readonly output: CardClipOutput; readonly total: number }): CardClipWindow {
  const floor = floorOf(media.total);
  const ceiling = ceilingOf(media.output, media.total);
  const end = window.start + window.duration;
  if (handle === 'start') {
    const start = Math.min(Math.max(0, end - ceiling, to), end - floor);
    return { start: milli(start), duration: milli(end - start) };
  }
  const next = Math.max(Math.min(media.total, window.start + ceiling, to), window.start + floor);
  return { start: milli(window.start), duration: milli(next - window.start) };
}
