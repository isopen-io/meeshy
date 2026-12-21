/**
 * LES INSTANTS QU'UN WEBP DE STICKER MONTRE (#23144) — pur, sans navigateur. Du
 * rythme LU dans le dessin (les animations CSS du SVG, `stage.ts`), on déduit
 * ce que le WebP échantillonne :
 *
 * - une BOUCLE sans couture, longue du plus petit multiple commun des gestes
 *   sans fin, calculé à la MILLISECONDE (au dixième de seconde, 2,25 s devenait
 *   2,3 s et la boucle sautait de 50 ms). Au-delà du plafond, la boucle du geste
 *   le plus long, et le plan dit qu'elle a une couture ; au-delà de ce que le
 *   format admet (10 s), la boucle s'y coupe, avec couture ;
 * - elle commence quand tous les départs décalés et toutes les entrées sont
 *   passés : un WebP animé n'a qu'une boucle, il ne joue pas une entrée une
 *   fois puis la suite, comme le fait un film Lottie (`loopFrom`) ;
 * - les instants divisent la boucle en parts égales, et leurs durées entières
 *   tombent pile sur elle : la somme des durées EST la boucle ;
 * - chaque image dure 8 ms au moins, le plancher du format (`judgeStickerWebp`).
 *
 * Puis la boucle se TOURNE pour que sa première image soit la pose de repos
 * (`restTurn`) : celle que montre un lecteur qui ne joue pas les animations, et
 * « Réduire les animations ». Même règle que les films (`page-export.ts`,
 * `restFrame`), jugée ici sur des distances d'image.
 */
import { STICKER_WEBP_BOUNDS } from '@meeshy/shared/utils/sticker-webp-format';

export type WebpRhythm = {
  /** Les périodes des gestes sans fin, en millisecondes. */
  readonly periodsMs: readonly number[];
  /** L'instant où le dernier geste sans fin a commencé. */
  readonly settledMs: number;
  /** La fin du dernier geste fini (une entrée) ; 0 quand il n'y en a pas. */
  readonly entranceMs: number;
};

export type WebpPlan = {
  readonly startMs: number;
  /** 0 pour une image fixe. */
  readonly loopMs: number;
  readonly seam: boolean;
  /** L'instant du document que montre chaque image. */
  readonly times: readonly number[];
  /** La durée de chaque image, en millisecondes entières ; `[0]` pour une image fixe. */
  readonly delays: readonly number[];
};

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

export function loopOf(periodsMs: readonly number[], maxLoopMs: number): { readonly loopMs: number; readonly seam: boolean } {
  const periods = [...new Set(periodsMs.map((period) => Math.max(1, Math.round(period))))];
  if (periods.length === 0) return { loopMs: 0, seam: false };
  const common = periods.reduce((acc, period) => (acc / gcd(acc, period)) * period, 1);
  const loop = common <= maxLoopMs || periods.length === 1 ? { loopMs: common, seam: false } : { loopMs: Math.max(...periods), seam: true };
  /* Le juge refuse une animation plus longue : elle s'y coupe, plutôt que de refuser tout le rendu. */
  return loop.loopMs <= STICKER_WEBP_BOUNDS.maxDurationMs ? loop : { loopMs: STICKER_WEBP_BOUNDS.maxDurationMs, seam: true };
}

export function planWebp(rhythm: WebpRhythm, o: { readonly fps: number; readonly maxLoopMs: number }): WebpPlan {
  const startMs = Math.round(Math.max(rhythm.settledMs, rhythm.entranceMs, 0));
  const { loopMs, seam } = loopOf(rhythm.periodsMs, o.maxLoopMs);
  if (loopMs === 0) return { startMs, loopMs, seam, times: [startMs], delays: [0] };
  const wanted = Math.max(2, Math.round((loopMs * o.fps) / 1000));
  const count = Math.max(1, Math.min(wanted, Math.floor(loopMs / STICKER_WEBP_BOUNDS.minFrameDurationMs)));
  const edge = (index: number): number => Math.round((index * loopMs) / count);
  return {
    startMs,
    loopMs,
    seam,
    times: Array.from({ length: count }, (_, index) => startMs + (index * loopMs) / count),
    delays: Array.from({ length: count }, (_, index) => edge(index + 1) - edge(index)),
  };
}

/**
 * L'image de la boucle la plus proche du repos — et, quand plusieurs se valent
 * (un dessin qui se pose puis attend), la DERNIÈRE de la plus longue attente :
 * la lecture commence alors sur son geste, pas sur une seconde d'immobilité.
 */
export function restTurn(distances: readonly number[]): number {
  const frames = distances.length;
  if (frames === 0) return 0;
  const least = Math.min(...distances);
  const calm = distances.map((distance) => distance === least);
  if (calm.every(Boolean)) return 0;
  const isCalm = (frame: number): boolean => calm[((frame % frames) + frames) % frames] === true;
  const runBefore = (frame: number): number => {
    let length = 0;
    while (length < frames && isCalm(frame - length)) length += 1;
    return length;
  };
  const ends = calm.flatMap((value, frame) => (value && !isCalm(frame + 1) ? [frame] : []));
  return ends.reduce((best, frame) => (runBefore(frame) > runBefore(best) ? frame : best), ends[0] ?? 0);
}

const rotated = <T>(values: readonly T[], turn: number): readonly T[] => [...values.slice(turn), ...values.slice(0, turn)];

/** La boucle commencée à l'image `turn` : chaque image garde sa durée, la boucle sa longueur. */
export const rotatePlan = (plan: WebpPlan, turn: number): WebpPlan =>
  turn === 0 ? plan : { ...plan, times: rotated(plan.times, turn), delays: rotated(plan.delays, turn) };
