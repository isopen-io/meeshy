/**
 * LE TOURNAGE D'UN SVG AUTONOME (#22855) — le pendant de `exportLottie`
 * (`shoot.ts`) pour un sticker qui n'est pas décrit par le moteur Mee : un
 * fichier du catalogue, ou celui d'un créateur. Rien n'est préréglé : la boîte
 * de vue, la découpe et le rythme sont LUS dans le document (`page-prepare.ts`),
 * le découpage en entrée et boucle en est déduit (`film-plan.ts`), puis le
 * mouvement est mesuré image par image (`page-export.ts`).
 *
 * UNE LÉGENDE NE SE FILME PAS : une pièce marquée `data-legende` (le mot écrit
 * sous la fusion de deux moitiés) est retirée avant le tournage. Chaque client
 * l'écrit dans la langue de son lecteur — le Prisme —, ce qu'un tracé figé en
 * français ne peut pas faire.
 *
 * LE TREMBLÉ NON PLUS (#22859) : les pièces qui « bouillent » sont calmées
 * avant le tournage (`calmFilters`), et le film le dit dans ses pertes.
 */
import type { Page } from '@playwright/test';

import { packDotLottie } from './dotlottie';
import { planFilm, type FilmPlan } from './film-plan';
import type { ExportOptions, ExportResult } from './page-export';
import type { SceneFacts } from './page-prepare';
import { pageScript } from './shoot';

export const FILM_FPS = 30;
export const FILM_MAX_LOOP = 6;
/** La perte d'un film dont le dessin « bout » sur le web (`calmFilters`, #22859). */
export const TREMBLE = 'tremblé';

export type Film = {
  readonly animation: unknown;
  readonly bytes: Uint8Array;
  readonly plan: FilmPlan;
  readonly lossy: readonly string[];
  readonly times: readonly number[];
  /** Le sélecteur de la pièce qui porte le filtre de découpe, ou nul si le dessin n'en a pas. */
  readonly cutScene: string | null;
};

type PageApi = {
  readonly __meeExpandUses: () => number;
  readonly __meeDescribeScene: () => SceneFacts;
  readonly __meeCalmFilters: () => number;
  readonly __meeExportSticker: (o: ExportOptions) => ExportResult;
};

export const filmDocument = (svg: string, size: number): string =>
  `<html><head><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style></head><body>${svg}</body></html>`;

export async function shootFilm(page: Page, o: { readonly id: string; readonly svg: string; readonly size: number }): Promise<Film> {
  await page.setContent(filmDocument(o.svg, o.size));
  await page.addScriptTag({ content: await pageScript() });
  const facts = await page.evaluate(() => {
    const api = globalThis as unknown as PageApi;
    document.querySelectorAll('svg [data-legende]').forEach((caption) => caption.remove());
    api.__meeExpandUses();
    const calmed = api.__meeCalmFilters();
    return { ...api.__meeDescribeScene(), calmed };
  });
  if (!facts.square) throw new Error(`${o.id} : boîte de vue non carrée`);
  const plan = planFilm(facts, { fps: FILM_FPS, maxLoop: FILM_MAX_LOOP });
  const options: ExportOptions = {
    fps: FILM_FPS,
    frames: plan.frames,
    scene: facts.scene,
    box: facts.box,
    dieCut: facts.dieCut,
    startMs: plan.startMs,
    poster: plan.poster,
    name: o.id,
    ...(plan.loopFrom > 0 ? { loopFrom: plan.loopFrom } : {}),
  };
  const result = await page.evaluate((options) => (globalThis as unknown as PageApi).__meeExportSticker(options), options);
  if (result.unsupported.length > 0) throw new Error(`${o.id} : éléments non exportés — ${[...new Set(result.unsupported)].join(', ')}`);
  const lossy = facts.calmed > 0 ? [TREMBLE, ...result.lossy] : result.lossy;
  const cutScene = facts.dieCut === null ? null : facts.scene;
  return { animation: result.animation, bytes: packDotLottie({ id: o.id, animation: result.animation }), plan, lossy, times: result.times, cutScene };
}
