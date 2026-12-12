/**
 * LE TOURNAGE DES FILMS DU CATALOGUE DE STICKERS (#22855) — iOS n'a pas de
 * lecteur SVG : il joue des films `.lottie`. Chaque sticker du catalogue
 * (`public/stickers/catalogue/svg/<dossier>/<nom>.svg`) est tourné dans
 * Chromium (`sticker-lottie/film.ts`), puis JUGÉ : le SVG du web et le film
 * joué par lottie-web sont comparés à plusieurs instants. Un film qui passe
 * est écrit sous `films/<dossier>/<nom>.lottie` ; un film qui échoue n'est PAS
 * écrit, et sa cause est rangée sous `sans` — iOS garde alors l'image, jamais
 * un film faux. Un film juste à l'œil doit encore tenir dans le vocabulaire
 * du format ouvert (`sticker-lottie/film-format.ts`, #22930).
 *
 * L'index `films.json` porte, par film, l'empreinte du SVG tourné, l'image
 * où sa boucle commence et l'empreinte du film ; `films-sans.json` garde les
 * causes d'absence. Le témoin `catalogue-films.test.ts` confronte ces
 * empreintes aux fichiers : un dessin changé sans retournage rougit.
 *
 * `--instants` tourne les films des Instants SANS leur donnée (#23590) : le
 * dessin de chaque entrée de `instants-lignes.json`, privé des lignes que le client
 * réécrit (`catalogue-instants/blank.ts`), sous `films-instants/`, avec ses
 * propres index. Les films d'origine ne changent pas : un ancien client les
 * joue toujours.
 *
 * Usage : `bun scripts/catalogue-films.ts [--only <dossier>] [--ids a,b]
 * [--from <dossier de SVG>] [--out <dossier>] [--dry] [--list] [--instants]`
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import { FILM_FPS, filmDocument, shootFilm, type Film } from './sticker-lottie/film';
import { judgePackedFilm, refusalCause } from './sticker-lottie/film-format';
import type { CatalogueInstantIndex } from '@meeshy/shared/types/sticker-catalogue-instants';

import { blankSvg } from './catalogue-instants/blank';
import { CATALOGUE_FILMS, INSTANT_FILMS, filmSourceHash, mergeFilmIndex, readFilmIndex, serializeFilms, serializeMissing, type FilmVerdict } from './sticker-lottie/film-index';
import { browserLaunch, lottieWebSource, openJudge, openStage, playFilm } from './sticker-lottie/parity';

const CATALOGUE = fileURLToPath(new URL('../public/stickers/catalogue', import.meta.url));
const SIZE = 360;
const WORST = 0.09;
const SOLID = 0.004;
const CUT = 0.02;
const WORKERS = 4;

const args = process.argv.slice(2);
const value = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const only = value('--only');
const ids = value('--ids')?.split(',');
const from = value('--from');
const out = value('--out');
const dry = args.includes('--dry');
const list = args.includes('--list');
const instants = args.includes('--instants');
const shelf = instants ? INSTANT_FILMS : CATALOGUE_FILMS;
const instantIndex = instants ? (JSON.parse(readFileSync(join(CATALOGUE, 'instants-lignes.json'), 'utf8')) as CatalogueInstantIndex) : null;
if (from !== undefined && only === undefined) throw new Error('--from demande --only <nom du dossier>');

type Job = { readonly dir: string; readonly name: string; readonly file: string; readonly svg: () => string };

/** Le dessin que le film doit montrer : celui du fichier, ou, pour un Instant, celui-ci sans sa donnée. */
const sourceOf = (dir: string, name: string, file: string) => (): string => {
  const svg = readFileSync(file, 'utf8');
  const instant = instantIndex?.items[`${dir}.${name}`];
  return instant === undefined ? svg : blankSvg(svg, instant);
};

const folders = only === undefined ? readdirSync(join(CATALOGUE, 'svg')).sort() : [only];
const jobs: readonly Job[] = folders.flatMap((dir) => {
  const source = from ?? join(CATALOGUE, 'svg', dir);
  return readdirSync(source)
    .filter((file) => file.endsWith('.svg'))
    .map((file) => ({ dir, name: file.slice(0, -4), file: join(source, file), svg: sourceOf(dir, file.slice(0, -4), join(source, file)) }))
    .filter((job) => ids === undefined || ids.includes(job.name))
    .filter((job) => instantIndex === null || instantIndex.items[`${job.dir}.${job.name}`] !== undefined)
    .sort((a, b) => (a.name < b.name ? -1 : 1));
});

const lottieWeb = lottieWebSource();
const browser = await chromium.launch(browserLaunch());
const queue = [...jobs];
const verdicts: FilmVerdict[] = [];
const pct = (ratio: number) => `${(ratio * 100).toFixed(2)} %`;

type Stage = Awaited<ReturnType<typeof openStage>>;
type Bench = { readonly stage: Stage; readonly player: Stage; readonly judge: Awaited<ReturnType<typeof openJudge>> };
type Measure = { readonly ratio: number; readonly solid: number };

/** Le SVG et le film au même instant, pour chaque image demandée. */
const compareAt = async (bench: Bench, film: Film, animation: unknown, frames: readonly number[], folder: string | null): Promise<readonly Measure[]> => {
  const references: string[] = [];
  for (const frame of frames) {
    await bench.stage.page.evaluate((ms) => document.getAnimations().forEach((a) => (a.pause(), (a.currentTime = ms))), film.times[frame] as number);
    references.push(await bench.stage.capture());
  }
  const show = await playFilm(bench.player.page, animation, SIZE, lottieWeb);
  const measures: Measure[] = [];
  for (const [index, frame] of frames.entries()) {
    await show(frame);
    const shot = await bench.player.capture();
    const { ratio, solid, diff } = await bench.judge.compare(references[index] as string, shot);
    measures.push({ ratio, solid });
    if (folder === null) continue;
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${frame}-svg.png`), Buffer.from(references[index] as string, 'base64'));
    writeFileSync(join(folder, `${frame}-lottie.png`), Buffer.from(shot, 'base64'));
    writeFileSync(join(folder, `${frame}-diff.png`), Buffer.from(diff, 'base64'));
  }
  return measures;
};

const artOnly = (animation: unknown): unknown => {
  const whole = animation as { readonly layers: readonly { readonly nm: string }[] };
  return { ...whole, layers: whole.layers.filter((layer) => layer.nm === 'art') };
};

/**
 * Deux jugements pour un sticker découpé. La DÉCOUPE d'abord, dessin entier
 * contre film entier à un instant : le liseré et l'ombre y sont, à la
 * tolérance d'un contour arrondi là où le filtre du web le fait carré. Puis le
 * DESSIN, sans sa découpe des deux côtés, au seuil strict : rien ne doit
 * manquer ni bouger.
 */
const judgeOne = async (job: Job, bench: Bench): Promise<FilmVerdict> => {
  const svg = job.svg();
  const base = { dir: job.dir, name: job.name, hash: filmSourceHash(svg) };
  try {
    const film = await shootFilm(bench.stage.page, { id: `${job.dir}.${job.name}`, svg, size: SIZE });
    const { frames, loopFrom } = film.plan;
    const loop = frames - loopFrom;
    const picks = [...new Set([0, Math.floor(loopFrom / 2), loopFrom, loopFrom + Math.floor(loop / 4), loopFrom + Math.floor(loop / 2), loopFrom + Math.floor((3 * loop) / 4)])];
    const folder = out === undefined ? null : join(out, job.dir, job.name);
    const cut = film.cutScene === null ? 0 : ((await compareAt(bench, film, film.animation, [loopFrom], folder === null ? null : join(folder, 'decoupe')))[0]?.solid ?? 1);
    if (film.cutScene !== null) await bench.stage.page.evaluate((scene) => document.querySelector(scene)?.removeAttribute('filter'), film.cutScene);
    const art = await compareAt(bench, film, film.cutScene === null ? film.animation : artOnly(film.animation), picks, folder);
    const worst = Math.max(...art.map((measure) => measure.solid));
    const widest = Math.max(...art.map((measure) => measure.ratio));
    const mean = art.reduce((sum, measure) => sum + measure.ratio, 0) / art.length;
    const facts = { worst, cut, mean, bytes: film.bytes.length, frames, seam: film.plan.seam, lossy: film.lossy };
    const losses = film.lossy.length > 0 ? ` (${film.lossy.join(', ')})` : '';
    if (worst > SOLID || widest > WORST) return { ...base, ...facts, film: null, cause: `parité ${pct(worst)}${losses}` };
    if (cut > CUT) return { ...base, ...facts, film: null, cause: `découpe ${pct(cut)}${losses}` };
    const [refusal] = judgePackedFilm(film.bytes);
    if (refusal !== undefined) return { ...base, ...facts, film: null, cause: refusalCause(refusal) };
    return { ...base, ...facts, film: { bytes: film.bytes, loopFrom }, cause: null };
  } catch (error) {
    await bench.stage.page.setContent(filmDocument('', SIZE)).catch(() => undefined);
    return { ...base, worst: 1, cut: 0, mean: 1, bytes: 0, frames: 0, seam: false, lossy: [], film: null, cause: String(error instanceof Error ? error.message : error).split('\n')[0]?.replace(/^.*?: /, '').slice(0, 90) ?? 'erreur' };
  }
};

await Promise.all(
  Array.from({ length: WORKERS }, async () => {
    const bench: Bench = { stage: await openStage(browser, SIZE), player: await openStage(browser, SIZE), judge: await openJudge(browser, SIZE) };
    for (let job = queue.shift(); job !== undefined; job = queue.shift()) {
      const verdict = await judgeOne(job, bench);
      verdicts.push(verdict);
      process.stdout.write(verdict.film === null ? 'x' : '.');
    }
  }),
);
await browser.close();

if (!dry) {
  for (const verdict of verdicts) {
    const folder = join(CATALOGUE, shelf.dir, verdict.dir);
    const path = join(folder, `${verdict.name}.lottie`);
    if (verdict.film === null) rmSync(path, { force: true });
    else {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path, verdict.film.bytes);
    }
  }
  const index = mergeFilmIndex(readFilmIndex(CATALOGUE, shelf), verdicts, FILM_FPS);
  writeFileSync(join(CATALOGUE, shelf.films), serializeFilms(index));
  writeFileSync(join(CATALOGUE, shelf.missing), serializeMissing(index));
}

const kept = verdicts.filter((verdict) => verdict.film !== null);
const lost = verdicts.filter((verdict) => verdict.film === null);
const mean = (list: readonly number[]) => (list.length === 0 ? 0 : list.reduce((sum, n) => sum + n, 0) / list.length);
process.stdout.write(`\n${verdicts.length} stickers : ${kept.length} films, ${lost.length} sans film${dry ? ' (rien écrit)' : ''}\n`);
process.stdout.write(`  films : ${(mean(kept.map((v) => v.bytes)) / 1024).toFixed(1)} Ko en moyenne, ${(Math.max(0, ...kept.map((v) => v.bytes)) / 1024).toFixed(1)} Ko au plus, écart moyen ${pct(mean(kept.map((v) => v.mean)))}, ${kept.filter((v) => v.seam).length} à couture\n`);
const causes = new Map<string, number>();
lost.forEach((verdict) => {
  const key = (verdict.cause ?? '').replace(/[\d.,]+ %/, 'N %');
  causes.set(key, (causes.get(key) ?? 0) + 1);
});
[...causes.entries()].sort((a, b) => b[1] - a[1]).forEach(([cause, count]) => process.stdout.write(`  ${count} × ${cause}\n`));
[...verdicts].sort((a, b) => b.worst - a.worst).slice(0, list ? verdicts.length : 8).forEach((v) => process.stdout.write(`  ${v.dir}/${v.name} : dessin ${pct(v.worst)}, découpe ${pct(v.cut)}${v.film === null ? ' SANS FILM' : ''}${v.lossy.length > 0 ? ` [${v.lossy.join(', ')}]` : ''}\n`));
