/**
 * LE DÉCOUPAGE D'UN FILM DE STICKER (#22855) — pur, sans navigateur. Du rythme
 * LU dans le dessin (`page-prepare.ts`), on déduit ce que le tournage filme :
 *
 * - une BOUCLE sans couture, longue du plus petit multiple commun des gestes
 *   sans fin (au dixième de seconde). Au-delà du plafond, la boucle du geste
 *   le plus long, et le film est dit « à couture » : c'est le dessin qu'on
 *   corrige alors (des durées qui se divisent), pas le film qu'on allonge ;
 * - une ENTRÉE, quand le dessin a des gestes finis (la fusion de deux
 *   moitiés) : elle est filmée depuis le début et jouée une fois ;
 * - sinon le film commence quand tous les départs décalés sont passés, et la
 *   pose de repos est mise en tête : la première image d'un film est son image
 *   fixe, pour iOS comme pour « Réduire les animations ».
 */

export type FilmRhythm = { readonly periods: readonly number[]; readonly entrance: number; readonly settled: number };

export type FilmPlan = {
  readonly frames: number;
  readonly loopFrom: number;
  readonly startMs: number;
  readonly poster: 'first' | 'rest';
  readonly seam: boolean;
};

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

const commonTenths = (periods: readonly number[]): number =>
  periods.map((period) => Math.max(1, Math.round(period * 10))).reduce((acc, value) => (acc * value) / gcd(acc, value), 1);

export function loopSecondsOf(periods: readonly number[], maxLoop: number): number {
  if (periods.length === 0) return 0;
  const common = commonTenths(periods) / 10;
  return common <= maxLoop + 1e-9 ? common : Math.max(...periods);
}

export function planFilm(rhythm: FilmRhythm, o: { readonly fps: number; readonly maxLoop: number }): FilmPlan {
  const loop = loopSecondsOf(rhythm.periods, o.maxLoop);
  const loopFrames = Math.round(loop * o.fps);
  const seam = rhythm.periods.length > 0 && commonTenths(rhythm.periods) / 10 > o.maxLoop + 1e-9 && new Set(rhythm.periods).size > 1;
  if (rhythm.entrance > 0) {
    const loopFrom = Math.ceil(Math.max(rhythm.entrance, rhythm.settled) * o.fps - 1e-6);
    return { frames: loopFrom + Math.max(1, loopFrames), loopFrom, startMs: 0, poster: 'first', seam };
  }
  if (loopFrames === 0) return { frames: 1, loopFrom: 0, startMs: 0, poster: 'first', seam: false };
  return { frames: loopFrames, loopFrom: 0, startMs: Math.ceil(rhythm.settled * o.fps - 1e-6) * (1000 / o.fps), poster: 'rest', seam };
}
