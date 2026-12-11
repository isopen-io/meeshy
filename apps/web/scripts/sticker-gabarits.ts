/**
 * LE TOURNAGE DES DEUX CENTS GABARITS (#23144, lot C3) — chaque PDF vectoriel
 * qu'écrit `StickerTemplateExportTests` (MeeshyUITests) passe par
 * `pdftocairo -svg`, se pose sur le carré de 512 (`sticker-gabarits/cairo-svg.ts`),
 * puis est tourné en `.lottie` par le même moteur que le catalogue
 * (`sticker-lottie/film.ts`), puis remis à la forme PUBLIÉE (toile 512, `sticker-rescale/rescale.ts`,
 * bornes `PUBLICATION_STICKER_FILM_BOUNDS`), comme les films de C2a. Le film est JUGÉ contre le SVG de cairo TEL QUEL
 * (découpes, glyphes, dégradés), et, pour un gabarit sans zone, contre son rendu
 * iOS ordinaire, sur un fond clair et un fond sombre : un film
 * qui s'en écarte, qui pèse plus de 96 Ko ou que le format ouvert refuse n'est
 * PAS écrit, et sa cause est rangée. Un gabarit à PROBLÈME (`assemble.ts`)
 * n'écrit aucun film.
 *
 * Il écrit dans `--out` les films (`<clé>.<langue>.lottie`) et `gabarits.json`,
 * l'index que `generate:sticker-packs` lira pour publier `meeshy-gabarits` :
 * par gabarit, sa clé d'item, ses variantes (langue, empreinte, poids) et ses
 * zones posées sur le carré de 512.
 *
 * Usage : `bun scripts/sticker-gabarits.ts --from <dossier de l'export iOS>
 * --out <dossier> [--ids a.b,c.d] [--partiel] [--dry] [--diff <dossier>]`.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium } from '@playwright/test';
import { PUBLICATION_STICKER_FILM_BOUNDS } from '@meeshy/shared/utils/sticker-film-format';
import { packPublishedStickerFilm } from '@meeshy/shared/utils/sticker-film-package';

import { iosReferenceSvg, normalizeCairoSvg, referenceCairoSvg } from './sticker-gabarits/cairo-svg';
import { gabaritFrame, gabaritItemKey, gabaritPngOf, parseGabaritExportIndex, zoneFitProblems, zoneOnCanvas, type ExportedGabarit } from './sticker-gabarits/export-index';
import { GABARIT_MAX_BYTES, GABARIT_SOLID, GABARIT_WORST, gabaritVerdict, serializeGabaritIndex, withheld, type GabaritVariantVerdict } from './sticker-gabarits/verdict';
import { filmDocument, shootFilm } from './sticker-lottie/film';
import { judgePackedFilm, refusalCause } from './sticker-lottie/film-format';
import { browserLaunch, lottieWebSource, openJudge, openStage, playFilm } from './sticker-lottie/parity';
import { rescaleStickerFilm } from './sticker-rescale/rescale';

const SIZE = 360;

const args = process.argv.slice(2);
const value = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const from = value('--from');
const out = value('--out');
const ids = value('--ids')?.split(',');
const diffDir = value('--diff');
const dry = args.includes('--dry');
if (from === undefined || out === undefined) throw new Error('usage : --from <dossier de l’export iOS> --out <dossier>');

const exported = parseGabaritExportIndex(JSON.parse(readFileSync(join(from, 'index.json'), 'utf8')), args.includes('--partiel') ? 'partiel' : undefined);
const chosen = exported.filter((g) => ids === undefined || ids.includes(g.id));
const scratch = mkdtempSync(join(tmpdir(), 'gabarits-'));

/** `pdftocairo` écrit le SVG de la première page ; un PDF sans page ou illisible arrête ce gabarit seul. */
const cairoSvgOf = (pdf: string, name: string): string => {
  const target = join(scratch, `${name}.svg`);
  execFileSync('pdftocairo', ['-svg', '-f', '1', '-l', '1', pdf, target], { stdio: 'pipe' });
  return readFileSync(target, 'utf8');
};

const lottieWeb = lottieWebSource();
const browser = await chromium.launch(browserLaunch());
const bench = { stage: await openStage(browser, SIZE), player: await openStage(browser, SIZE), judge: await openJudge(browser, SIZE) };

/**
 * Un gabarit sans zone se juge AUSSI contre son rendu iOS ordinaire (le PNG écrit à côté du PDF) : ce que
 * la capture PDF rend autrement que l'écran ne passe pas en silence. Un gabarit à zones ne le peut pas — son
 * rendu ordinaire porte la valeur témoin que le film ne porte pas —, et le dit dans son index.
 */
const judgeAgainstIos = async (gabarit: ExportedGabarit, pdf: string, shot: string) => {
  const png = readFileSync(join(from, gabaritPngOf(pdf))).toString('base64');
  await bench.stage.page.setContent(filmDocument(iosReferenceSvg(png, gabarit.page), SIZE));
  return bench.judge.compare(await bench.stage.capture(), shot);
};

const shootVariant = async (gabarit: ExportedGabarit, lang: string, pdf: string): Promise<GabaritVariantVerdict> => {
  const name = `${gabaritItemKey(gabarit.id)}.${lang === '*' ? 'any' : lang}`;
  try {
    const cairo = cairoSvgOf(join(from, pdf), name);
    const { svg, lossy } = normalizeCairoSvg(cairo);
    await bench.stage.page.setContent(filmDocument(referenceCairoSvg(cairo), SIZE));
    const reference = await bench.stage.capture();
    const film = await shootFilm(bench.stage.page, { id: name, svg, size: SIZE });
    const show = await playFilm(bench.player.page, film.animation, SIZE, lottieWeb);
    await show(0);
    const shot = await bench.player.capture();
    const first = await bench.judge.compare(reference, shot);
    const { diff } = first;
    const ios = gabarit.zones.length === 0 ? await judgeAgainstIos(gabarit, pdf, shot) : null;
    const ratio = Math.max(first.ratio, ios?.ratio ?? 0);
    const solid = Math.max(first.solid, ios?.solid ?? 0);
    if (diffDir !== undefined) {
      mkdirSync(diffDir, { recursive: true });
      writeFileSync(join(diffDir, `${name}-reference.png`), Buffer.from(reference, 'base64'));
      writeFileSync(join(diffDir, `${name}-film.png`), Buffer.from(shot, 'base64'));
      writeFileSync(join(diffDir, `${name}-diff.png`), Buffer.from(diff, 'base64'));
    }
    const rescaled = rescaleStickerFilm(film.animation, { loopFrom: film.plan.loopFrom });
    if (!rescaled.ok) return { lang, name, film: null, ratio, solid, lossy, cause: `toile 512 : ${rescaled.problem.reason} ${rescaled.problem.path}` };
    const packed = packPublishedStickerFilm(rescaled.film.animation);
    const [refusal] = judgePackedFilm(packed, PUBLICATION_STICKER_FILM_BOUNDS);
    return gabaritVerdict({ lang, name, bytes: packed, ratio, solid, lossy, refusal: refusal === undefined ? null : refusalCause(refusal) });
  } catch (error) {
    await bench.stage.page.setContent(filmDocument('', SIZE)).catch(() => undefined);
    return { lang, name, film: null, ratio: 1, solid: 1, lossy: [], cause: String(error instanceof Error ? error.message : error).split('\n')[0]?.slice(0, 120) ?? 'erreur' };
  }
};

const results = [];
for (const gabarit of chosen) {
  const frame = gabaritFrame(gabarit.page);
  const zones = gabarit.zones.map((zone) => zoneOnCanvas(zone, frame));
  const problems = [...(gabarit.problems ?? []), ...zones.flatMap(zoneFitProblems)];
  const variants: GabaritVariantVerdict[] = [];
  for (const [lang, pdf] of Object.entries(gabarit.variants)) variants.push(await shootVariant(gabarit, lang, pdf));
  results.push({ gabarit, zones, problems, variants });
  process.stdout.write(problems.length > 0 || variants.some((v) => v.film === null) ? 'x' : '.');
}
await browser.close();

const entries = results.map(({ gabarit, zones, problems, variants }) => withheld({ id: gabarit.id, key: gabaritItemKey(gabarit.id), family: gabarit.family, emoji: gabarit.emoji, zones, problems, variants }));
const index = serializeGabaritIndex(entries);
if (!dry) {
  mkdirSync(out, { recursive: true });
  entries.forEach(({ variants }) => variants.forEach((v) => v.film !== null && writeFileSync(join(out, `${v.name}.lottie`), v.film)));
  // Un tournage partiel (`--ids`) n'écrit pas l'index : il remplacerait celui des deux cents par quelques lignes.
  if (ids === undefined) writeFileSync(join(out, 'gabarits.json'), index);
}

const all = entries.flatMap((r) => r.variants);
const kept = all.filter((v) => v.film !== null);
const heaviest = Math.max(0, ...kept.map((v) => v.film?.length ?? 0));
process.stdout.write(`\n${results.length} gabarits, ${all.length} variantes : ${kept.length} films, ${all.length - kept.length} refusés${dry ? ' (rien écrit)' : ''}\n`);
process.stdout.write(`  plafond ${GABARIT_MAX_BYTES / 1024} Ko (le plus lourd : ${(heaviest / 1024).toFixed(1)} Ko), parité ≤ ${GABARIT_SOLID * 100} % plein et ≤ ${GABARIT_WORST * 100} % au total\n`);
all.filter((v) => v.film === null).forEach((v) => process.stdout.write(`  ${v.name} : ${v.cause ?? ''}\n`));
results.filter((r) => r.problems.length > 0).forEach((r) => process.stdout.write(`  ${r.gabarit.id} : ${r.problems.join(' ; ')}\n`));
const digest = createHash('sha256').update(index).digest('hex').slice(0, 16);
process.stdout.write(`  index ${digest}\n`);
if (kept.length !== all.length || results.some((r) => r.problems.length > 0)) process.exitCode = 1;
