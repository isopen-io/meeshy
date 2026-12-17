import { MEE_CADRE_TABLE } from './cadre-table';

/**
 * LE CADRE D'UN STICKER DE MEE (#24022, demande du porteur du 2026-12-15) — un sticker animé ne sort jamais de sa
 * scène, sur toute sa durée. Un dessin qui débordait (un bras levé, une tête qui saute) est mis à l'échelle
 * autour du centre de la scène, puis recentré, d'après la boîte qu'il couvre sur toute son animation, mesurée
 * dans le film par `tools/stickers-generateurs/cadre/mesure.mjs` et rangée dans `cadre-table.ts` par
 * `tools/stickers-generateurs/cadre/mee.mjs`.
 *
 * Le bandeau d'un Instant (`data-mee-band`) reste HORS de la mise à l'échelle : iOS le redessine en natif à sa
 * place fixe, et il tient déjà dans la scène.
 */
export type MeeFit = { readonly k: number; readonly dx: number; readonly dy: number };

export const MEE_CADRE: Readonly<Record<string, MeeFit>> = MEE_CADRE_TABLE;

/** Le centre et le côté de la scène de Mee (`MEE_VIEWBOX` = « -8 -8 216 216 »). */
const CENTER = 100;
const SIDE = 216;
const BAND = /<g data-mee-band>[\s\S]*?<\/g>/;
const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

export function framedScene(scene: string, fit: MeeFit | undefined): string {
  if (fit === undefined) return scene;
  const band = BAND.exec(scene)?.[0] ?? '';
  const art = band === '' ? scene : scene.replace(band, '');
  const transform = `translate(${r2(CENTER + fit.dx * SIDE)} ${r2(CENTER + fit.dy * SIDE)}) scale(${r3(fit.k)}) translate(${-CENTER} ${-CENTER})`;
  return `<g data-cadre="" transform="${transform}">${art}</g>${band}`;
}
