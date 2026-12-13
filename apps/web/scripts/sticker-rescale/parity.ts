/**
 * LE TÉMOIN DE PARITÉ DE LA TOILE 512 (#23144) — un film converti doit être
 * son original AGRANDI, rien d'autre. Chaque film de l'échantillon
 * (`sample.ts` : quelques films par dossier du catalogue, par langue d'un pack
 * écrit et par famille de Mee, et tous ceux qui bouclent à partir d'une image)
 * est joué deux fois par lottie-web dans Chromium, à la même taille :
 *
 * - l'ORIGINAL, que le lecteur étire de sa toile (216 à 300) ;
 * - l'ACTIF converti, que le lecteur étire de sa toile de 512.
 *
 * La taille est celle d'un sticker affiché sur un téléphone, 600 pixels
 * (200 pt à 3x) : les deux films y passent par l'échelle du lecteur, comme
 * partout où un sticker s'affiche. À 512 pile (`--size 512`), l'actif seul est
 * dessiné sans transform, et Chromium trace alors un trait autrement : un
 * liseré peut s'écarter sur une rangée entière le long d'un bord, sans que le
 * dessin diffère (mesuré le 2026-12-11 sur `nouveau-trait/sous-la-couette` :
 * 0,145 % de pixels pleins à 512, le même écart que sans l'arrondi au
 * centième, et rien à 600 ni à 360).
 *
 * Les deux images de chaque instant comparé passent au juge de parité du
 * catalogue (`sticker-lottie/parity.ts` : deux fonds, un clair et un sombre,
 * l'écart moyen des trois canaux au-delà de 40). `solid` compte les pixels
 * dont les quatre voisins s'écartent aussi : une pièce perdue, décalée ou une
 * ombre mal agrandie y restent, l'antialiasing n'y entre pas. À 600 pixels,
 * une ombre que la conversion n'aurait PAS agrandie laisse 1,74 % de pixels
 * pleins (ombre dure de 10, film `v1/cactus-fete`) ; l'ombre agrandie, aucun.
 *
 * Usage, depuis `apps/web` : `bun scripts/sticker-rescale/parity.ts [--per <n>]
 * [--only <rayon>,<rayon>] [--size <px>] [--out <dossier>]`. `--only` ne garde
 * que les rayons qui commencent ainsi (`nouveau-trait`, `moqueurs/`, `mee/`).
 * Échoue si un instant dépasse `SOLID_MAX` ou `RATIO_MAX` ; `--out` écrit les
 * trois images (original, actif, écart) de l'instant le plus éloigné de
 * chaque film.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { chromium } from '@playwright/test';

import { openPackedFilm } from '../sticker-lottie/film-format';
import { browserLaunch, lottieWebSource, openJudge, openStage, playFilm, type Verdict } from '../sticker-lottie/parity';
import { convertFromDisk, legacyFilms } from './repo';
import { sampleFilms, sampledFrames, shelfOf } from './sample';
import type { LegacyFilm } from './sources';

/** Les pixels « pleins » qui s'écartent, au plus : une pièce perdue ou une ombre mal agrandie en laisse des milliers. */
const SOLID_MAX = 0.0002;
/** Le liseré d'antialiasing qu'un calque filtré laisse le long des contours, au plus. */
const RATIO_MAX = 0.02;
/** Un sticker affiché sur un téléphone : 200 pt à 3x. */
const DISPLAY_SIZE = 600;

const args = process.argv.slice(2);
const valueOf = (flag: string): string | undefined => {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : undefined;
};
const perShelf = Number(valueOf('--per') ?? '3');
const only = valueOf('--only')?.split(',') ?? [''];
const out = valueOf('--out');
const size = Number(valueOf('--size') ?? String(DISPLAY_SIZE));
if (out !== undefined) mkdirSync(out, { recursive: true });

type Timing = { readonly ip: number; readonly op: number };
type Measure = { readonly film: LegacyFilm; readonly frame: number; readonly verdict: Verdict; readonly original: string; readonly converted: string };

const films = sampleFilms(legacyFilms(), { perShelf }).filter((film) => only.some((prefix) => shelfOf(film).startsWith(prefix)));
const lottieWeb = lottieWebSource();
const browser = await chromium.launch(browserLaunch());
const judge = await openJudge(browser, size);
const [before, after] = await Promise.all([openStage(browser, size), openStage(browser, size)]);

const measureFilm = async (film: LegacyFilm): Promise<readonly Measure[]> => {
  const original = openPackedFilm(new Uint8Array(readFileSync(film.path)))?.animation as Timing | undefined;
  const conversion = convertFromDisk(film);
  if (original === undefined || !conversion.ok) throw new Error(`${film.identity} [${film.lang}] : film illisible ou refusé`);
  const converted = openPackedFilm(conversion.packed)?.animation;
  const showBefore = await playFilm(before.page, original, size, lottieWeb);
  const showAfter = await playFilm(after.page, converted, size, lottieWeb);
  const measures: Measure[] = [];
  for (const frame of sampledFrames({ ip: original.ip, op: original.op, loopFrom: film.loopFrom })) {
    await showBefore(frame);
    await showAfter(frame);
    const [a, b] = [await before.capture(), await after.capture()];
    measures.push({ film, frame, verdict: await judge.compare(a, b), original: a, converted: b });
  }
  return measures;
};

const worstOf = (measures: readonly Measure[]): Measure | undefined =>
  measures.reduce<Measure | undefined>((worst, measure) => (worst === undefined || measure.verdict.solid > worst.verdict.solid || (measure.verdict.solid === worst.verdict.solid && measure.verdict.ratio > worst.verdict.ratio) ? measure : worst), undefined);

const worsts: Measure[] = [];
for (const film of films) {
  const worst = worstOf(await measureFilm(film));
  if (worst === undefined) continue;
  worsts.push(worst);
  if (out !== undefined) {
    const stem = `${film.identity}.${film.lang === '*' ? 'all' : film.lang}.${worst.frame}`;
    writeFileSync(join(out, `${stem}.original.png`), Buffer.from(worst.original, 'base64'));
    writeFileSync(join(out, `${stem}.converted.png`), Buffer.from(worst.converted, 'base64'));
    writeFileSync(join(out, `${stem}.diff.png`), Buffer.from(worst.verdict.diff, 'base64'));
  }
}
await browser.close();

const percent = (value: number): string => `${(value * 100).toFixed(3)} %`;
const shelves = [...new Set(worsts.map(({ film }) => shelfOf(film)))];
for (const shelf of shelves) {
  const of = worsts.filter(({ film }) => shelfOf(film) === shelf);
  const ratio = Math.max(...of.map(({ verdict }) => verdict.ratio));
  const solid = Math.max(...of.map(({ verdict }) => verdict.solid));
  console.log(`${shelf.padEnd(18)} ${String(of.length).padStart(3)} films  écart ${percent(ratio)} au plus, plein ${percent(solid)} au plus`);
}
const failing = worsts.filter(({ verdict }) => verdict.solid > SOLID_MAX || verdict.ratio > RATIO_MAX);
const ratio = Math.max(...worsts.map(({ verdict }) => verdict.ratio));
const solid = Math.max(...worsts.map(({ verdict }) => verdict.solid));
const mean = worsts.reduce((sum, { verdict }) => sum + verdict.ratio, 0) / Math.max(1, worsts.length);
console.log(`${worsts.length} films, ${shelves.length} rayons, à ${size} px : écart ${percent(ratio)} au plus (moyenne ${percent(mean)}), plein ${percent(solid)} au plus — bornes ${percent(RATIO_MAX)} et ${percent(SOLID_MAX)}`);
for (const { film, frame, verdict } of failing) console.log(`  hors borne — ${film.identity} [${film.lang}] image ${frame} : écart ${percent(verdict.ratio)}, plein ${percent(verdict.solid)}`);
if (failing.length > 0) process.exit(1);
