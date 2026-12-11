/**
 * LES STICKERS DU CATALOGUE SANS FILM, RENDUS EN WEBP 512 (#23144, #23145) —
 * un sticker dont le film n'a pas passé la parité (`films-sans.json`, 407 le
 * 2026-12-10) devient un WebP adressé par son contenu (décision #23141, § 8 :
 * le SVG ne voyage plus). Chaque dessin est rendu par le Chromium que le dépôt
 * épingle, HORS RÉSEAU (`stage.ts`), image par image (`render.ts`) : fixe, ou
 * animé seulement si le dessin bouge ; une variante par langue où il est
 * dessiné (`sources.ts`).
 *
 * Chaque fichier passe le juge de la décision (`judgeStickerWebp`) et est
 * DÉCODÉ puis confronté, instant par instant, aux images que le navigateur a
 * rendues : au-delà des bornes de parité des films (masse 0,4 %, écart 9 %),
 * rien n'est écrit. Les fichiers vont au magasin de la passerelle
 * (`services/gateway/assets/packs/<sha16>.webp`), jamais effacés (une version
 * publiée est immuable) ; l'index des identités héritées
 * (`catalogue-webp.json`, `webp-index.ts`) est ce que lit le lot des
 * manifestes de packs.
 *
 * `--check` rejoue tout sans rien écrire : mêmes octets que l'index, mêmes
 * fichiers au magasin, et chaque fichier du magasin confronté au rendu du SVG,
 * dossier par dossier. Tout écart sort chiffré, avec le code 1.
 *
 * Usage : `bun scripts/sticker-webp/catalogue-webp.ts [--only <dossier>]
 * [--ids a,b] [--check] [--dry] [--workers <n>] [--store <dossier>]
 * [--index <fichier>]` — `--store` et `--index` rendent ailleurs, pour mesurer.
 * Une option inconnue, sans sa valeur, ou une sélection qui ne trouve aucun
 * dessin s'arrête avec le code 2 (`cli-args.ts`).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser } from '@playwright/test';

import { PACK_LANGUAGES } from '@meeshy/shared/types/content-pack';

import { readFilmIndex } from '../sticker-lottie/film-index';
import { parseCatalogueWebpArgs, selected, unmatchedSelection } from './cli-args';
import { decodeStickerWebp, encoderVersions, type LadderStep } from './encode';
import { renderWebp, type RenderOptions } from './render';
import { catalogueWebpCount, catalogueWebpSources, formatCatalogueWebpCount, type CatalogueWebpSource } from './sources';
import { STAGE_LAUNCH_ARGS, openStage } from './stage';
import { timelineGap, type TimelineGap } from './verify';
import {
  CATALOGUE_WEBP_INDEX_FILE,
  CATALOGUE_WEBP_SIZE,
  catalogueWebpAsset,
  catalogueWebpReaderBytes,
  compareReplay,
  mergeCatalogueWebpEntries,
  readCatalogueWebpIndex,
  serializeCatalogueWebpIndex,
  type CatalogueWebpEntry,
  type CatalogueWebpIndex,
} from './webp-index';

const CATALOGUE = fileURLToPath(new URL('../../public/stickers/catalogue', import.meta.url));
const STORE = fileURLToPath(new URL('../../../../services/gateway/assets/packs', import.meta.url));
/** Les bornes de parité des films (`../catalogue-films.ts`) : la masse dit qu'une image est FAUSSE, l'écart borne l'à-peu-près. */
const SOLID = 0.004;
const WORST = 0.09;
const MAX_LOOP_MS = 6000;
/** De la plus fidèle à la plus légère : la cadence d'abord, la qualité ensuite. */
const LADDER: readonly LadderStep[] = [
  { fps: 15, quality: 75 },
  { fps: 12, quality: 70 },
  { fps: 10, quality: 65 },
  { fps: 8, quality: 60 },
  { fps: 6, quality: 55 },
];

const parsed = parseCatalogueWebpArgs(process.argv.slice(2), { store: STORE, index: CATALOGUE_WEBP_INDEX_FILE });
if (!parsed.ok) {
  console.error(parsed.error);
  process.exit(2);
}
const { only, ids, check, dry, workers, store, index: indexFile } = parsed.options;

const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
const kib = (bytes: number): string => `${(bytes / 1024).toFixed(1)} Ko`;
const mib = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(2)} Mio`;
const percent = (ratio: number): string => `${(ratio * 100).toFixed(2)} %`;

const { sources, refused } = catalogueWebpSources(readFilmIndex(CATALOGUE).sans);
const count = catalogueWebpCount(sources);
console.log(formatCatalogueWebpCount(count));
if (refused.length > 0) console.error(`${refused.length} entrée(s) de films-sans.json sans dessin à rendre : ${refused.map((r) => `${r.folder}/${r.name} (${r.reason})`).join(', ')}`);
if (refused.length > 0 || count.gaps.length > 0) {
  console.error('Le compte des dessins sans film a changé : vérifier films-sans.json, puis CATALOGUE_WEBP_EXPECTED (sources.ts).');
  process.exit(1);
}

const unmatched = unmatchedSelection(sources, { only, ids });
if (unmatched.length > 0) {
  console.error(`Aucun dessin sans film ne répond à : ${unmatched.join(', ')}`);
  process.exit(2);
}
const jobs = sources.filter(selected({ only, ids }));
const partial = jobs.length !== sources.length;
const previous = readCatalogueWebpIndex(indexFile);

type Stored = { readonly present: boolean; readonly gap: TimelineGap | null };
type Outcome = {
  readonly source: CatalogueWebpSource;
  readonly svg: string;
  readonly webp:
    | { readonly ok: true; readonly bytes: Uint8Array; readonly frames: number; readonly animated: boolean; readonly step: number; readonly loopMs: number; readonly seam: boolean; readonly gap: TimelineGap }
    | { readonly ok: false; readonly cause: string };
  /** `--check` : le fichier que l'index nomme, au magasin, confronté au rendu du SVG. */
  readonly stored: Stored | null;
};

const keyOf = (source: Pick<CatalogueWebpSource, 'id' | 'lang'>): string => `${source.id} ${source.lang}`;
const indexed = new Map((previous?.stickers ?? []).map((entry) => [keyOf(entry), entry]));

async function storedGap(source: CatalogueWebpSource, rendered: Parameters<typeof timelineGap>[0]): Promise<Stored> {
  const entry = indexed.get(keyOf(source));
  const path = entry === undefined ? null : join(store, catalogueWebpAsset(entry));
  if (path === null || !existsSync(path)) return { present: false, gap: null };
  const bytes = new Uint8Array(readFileSync(path));
  if (sha256(bytes) !== entry?.sha256) return { present: false, gap: null };
  return { present: true, gap: timelineGap(rendered, await decodeStickerWebp(bytes, CATALOGUE_WEBP_SIZE), CATALOGUE_WEBP_SIZE) };
}

const options: RenderOptions = { size: CATALOGUE_WEBP_SIZE, ladder: LADDER, maxLoopMs: MAX_LOOP_MS };

/** Chaque dessin a sa page neuve (`stage.ts`) : son rendu ne dépend d'aucun autre. */
async function renderJob(browser: Browser, source: CatalogueWebpSource): Promise<Outcome> {
  const svg = readFileSync(join(CATALOGUE, source.svg), 'utf8');
  const stage = await openStage(browser, CATALOGUE_WEBP_SIZE);
  const result = await renderWebp(stage, svg, options).finally(() => stage.close());
  if (!result.ok) return { source, svg: sha256(svg), webp: { ok: false, cause: result.refusals.map((r) => r.reason).join(', ') || 'aucune marche' }, stored: null };
  const stored = check ? await storedGap(source, result.rendered) : null;
  const { bytes, frames, animated, step, gap } = result;
  return { source, svg: sha256(svg), webp: { ok: true, bytes, frames, animated, step, loopMs: result.plan.loopMs, seam: result.plan.seam, gap }, stored };
}

const withinBounds = (gap: TimelineGap | null): boolean => gap !== null && gap.ok && gap.solid <= SOLID && gap.ratio <= WORST;
const gapText = (gap: TimelineGap | null): string =>
  gap === null ? 'absent' : gap.ok ? `écart ${percent(gap.ratio)}, masse ${percent(gap.solid)} (image ${gap.frame})` : `boucle de ${gap.found} ms au lieu de ${gap.expected} ms`;

/**
 * Un navigateur par ouvrier : chaque navigateur compose ses pages dans UN
 * processus, qui plafonnait à un cœur quel que soit le nombre de pages
 * (mesuré le 2026-12-10). Le rendu n'en dépend pas : chaque dessin a sa page.
 */
async function renderAll(browsers: readonly Browser[]): Promise<readonly Outcome[]> {
  const outcomes: Outcome[] = [];
  let next = 0;
  const started = Date.now();
  await Promise.all(
    browsers.map(async (browser) => {
      for (let job = jobs[next++]; job !== undefined; job = jobs[next++]) {
        const outcome = await renderJob(browser, job);
        outcomes.push(outcome);
        const line = outcome.webp.ok
          ? `${outcome.webp.animated ? `${outcome.webp.frames} images, ${outcome.webp.loopMs} ms${outcome.webp.seam ? ' (couture)' : ''}` : 'fixe'}, ${kib(outcome.webp.bytes.byteLength)}, marche ${outcome.webp.step}, ${gapText(outcome.webp.gap)}`
          : `REFUSÉ : ${outcome.webp.cause}`;
        console.log(`[${outcomes.length}/${jobs.length} · ${Math.round((Date.now() - started) / 1000)} s] ${job.id} ${job.lang} — ${line}`);
      }
    }),
  );
  return outcomes;
}

const browsers = await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, jobs.length)) }, () => chromium.launch({ args: [...STAGE_LAUNCH_ARGS] })));
const TOOLS = ['platform', 'chromium', 'sharp', 'libwebp'] as const;
const toolchain: CatalogueWebpIndex['toolchain'] = { platform: `${process.platform}-${process.arch}`, chromium: browsers[0]?.version() ?? 'inconnue', ...encoderVersions() };
const outcomes = await renderAll(browsers);
await Promise.all(browsers.map((browser) => browser.close()));

const entries: readonly CatalogueWebpEntry[] = outcomes.flatMap((outcome) => {
  if (!outcome.webp.ok) return [];
  const digest = sha256(outcome.webp.bytes);
  const { bytes, frames } = outcome.webp;
  return [{ id: outcome.source.id, lang: outcome.source.lang, src: catalogueWebpAsset({ sha256: digest }), sha256: digest, bytes: bytes.byteLength, frames, svg: outcome.svg }];
});

/** Par dossier : le compte, le poids, l'animé, l'écart le plus grand et un échantillon nommé. */
function folderReport(): readonly string[] {
  const folders = [...new Set(outcomes.map((outcome) => outcome.source.folder))].sort();
  return folders.map((folder) => {
    const mine = outcomes.filter((outcome) => outcome.source.folder === folder).sort((a, b) => (keyOf(a.source) < keyOf(b.source) ? -1 : 1));
    const made = mine.flatMap((outcome) => (outcome.webp.ok ? [{ outcome, webp: outcome.webp }] : []));
    const weight = made.reduce((total, { webp }) => total + webp.bytes.byteLength, 0);
    const heaviest = made.reduce<(typeof made)[number] | undefined>((best, item) => (best === undefined || item.webp.bytes.byteLength > best.webp.bytes.byteLength ? item : best), undefined);
    const worst = made.reduce<(typeof made)[number] | undefined>((best, item) => {
      const solid = (candidate: (typeof made)[number]): number => (candidate.webp.gap.ok ? candidate.webp.gap.solid : Infinity);
      return best === undefined || solid(item) > solid(best) ? item : best;
    }, undefined);
    const sample = mine[0];
    const sampleGap = sample === undefined ? 'aucun' : `${sample.source.id} ${sample.source.lang} : ${gapText(check ? sample.stored?.gap ?? null : sample.webp.ok ? sample.webp.gap : null)}`;
    return [
      `${folder} : ${made.length}/${mine.length} rendus, ${made.filter(({ webp }) => webp.animated).length} animés, ${kib(weight)} (moyenne ${kib(weight / Math.max(1, made.length))}, max ${heaviest === undefined ? '—' : `${kib(heaviest.webp.bytes.byteLength)} ${heaviest.outcome.source.id}`})`,
      `  pire écart : ${worst === undefined ? '—' : `${worst.outcome.source.id} ${worst.outcome.source.lang} — ${gapText(worst.webp.gap)}`}`,
      `  échantillon${check ? ' (fichier du magasin)' : ''} : ${sampleGap}`,
    ].join('\n');
  });
}

console.log(`\n${folderReport().join('\n')}`);
console.log(`\nmarches : ${LADDER.map((step, at) => `${step.fps} i/s q${step.quality} × ${outcomes.filter((o) => o.webp.ok && o.webp.step === at).length}`).join(' · ')}`);
/* Deux variantes aux mêmes octets sont UN fichier au magasin. */
const files = new Map(entries.map((entry) => [entry.sha256, entry.bytes]));
const total = [...files.values()].reduce((sum, bytes) => sum + bytes, 0);
const readers = PACK_LANGUAGES.map((language) => `${language} ${mib(catalogueWebpReaderBytes(entries, language))}`).join(' · ');
console.log(`poids : ${mib(total)} au magasin pour ${files.size} fichiers (${entries.length} entrées) ; un lecteur qui aurait tout vu : ${readers}`);

const refusedRenders = outcomes.filter((outcome) => !outcome.webp.ok);
const outOfBounds = outcomes.filter((outcome) => outcome.webp.ok && !withinBounds(outcome.webp.gap));
const failures = [
  ...refusedRenders.map((outcome) => `${outcome.source.id} ${outcome.source.lang} : ${outcome.webp.ok ? '' : outcome.webp.cause}`),
  ...outOfBounds.map((outcome) => `${outcome.source.id} ${outcome.source.lang} : ${outcome.webp.ok ? gapText(outcome.webp.gap) : ''} (bornes : masse ${percent(SOLID)}, écart ${percent(WORST)})`),
];
if (failures.length > 0) {
  console.error(`\n${failures.length} dessin(s) sans WebP juste — rien n'est écrit :\n  ${failures.join('\n  ')}`);
  process.exit(1);
}

function checkReplay(index: CatalogueWebpIndex | null): number {
  if (index === null) {
    console.error(`--check : aucun index à rejouer (${indexFile})`);
    return 1;
  }
  /* Un rejeu complet confronte TOUT l'index : une entrée dont le dessin a quitté films-sans.json est un écart, jamais un oubli. */
  const rendered = new Set(jobs.map(keyOf));
  const expected = partial ? index.stickers.filter((entry) => rendered.has(keyOf(entry))) : index.stickers;
  const replay = compareReplay(expected, entries);
  const toolchainDiff = TOOLS.filter((tool) => toolchain[tool] !== index.toolchain[tool]);
  const absent = outcomes.filter((outcome) => outcome.stored !== null && !outcome.stored.present);
  const storedOff = outcomes.filter((outcome) => outcome.stored?.present === true && !withinBounds(outcome.stored.gap));
  console.log(`\nrejeu : ${replay.identical}/${expected.length} identiques à l'octet près, ${replay.changed.length} différents, ${replay.missing.length} absents du rejeu, ${replay.extra.length} absents de l'index`);
  replay.changed.forEach((change) => console.log(`  différent : ${change.id} ${change.lang} — index ${change.expected.slice(0, 16)}, rejeu ${change.found.slice(0, 16)}`));
  replay.missing.forEach((gone) => console.log(`  absent du rejeu : ${gone.id} ${gone.lang}`));
  replay.extra.forEach((extra) => console.log(`  absent de l'index : ${extra.id} ${extra.lang}`));
  toolchainDiff.forEach((tool) => console.log(`  outillage : ${tool} ${index.toolchain[tool]} à l'index, ${toolchain[tool]} ici`));
  console.log(`magasin : ${outcomes.length - absent.length}/${outcomes.length} fichiers présents et intacts, ${storedOff.length} au-delà des bornes face au rendu du SVG`);
  absent.forEach((outcome) => console.log(`  absent ou altéré : ${outcome.source.id} ${outcome.source.lang}`));
  storedOff.forEach((outcome) => console.log(`  au-delà des bornes : ${outcome.source.id} ${outcome.source.lang} — ${gapText(outcome.stored?.gap ?? null)}`));
  const differences = replay.changed.length + replay.missing.length + replay.extra.length + absent.length + storedOff.length;
  console.log(differences === 0 ? 'Rejeu identique.' : `${differences} écart(s).`);
  return differences === 0 ? 0 : 1;
}

function write(index: CatalogueWebpIndex | null): void {
  if (partial && index !== null && TOOLS.some((tool) => toolchain[tool] !== index.toolchain[tool])) {
    throw new Error("rendu partiel sur un autre outillage que celui de l'index : relancer le rendu complet");
  }
  mkdirSync(store, { recursive: true });
  const written = outcomes.flatMap((outcome) => {
    if (!outcome.webp.ok) return [];
    const path = join(store, catalogueWebpAsset({ sha256: sha256(outcome.webp.bytes) }));
    if (existsSync(path)) {
      if (!Buffer.from(readFileSync(path)).equals(Buffer.from(outcome.webp.bytes))) throw new Error(`le magasin porte d'autres octets sous ${path}`);
      return [];
    }
    writeFileSync(path, outcome.webp.bytes);
    return [path];
  });
  const stickers = partial ? mergeCatalogueWebpEntries(index?.stickers ?? [], entries) : mergeCatalogueWebpEntries([], entries);
  const kept = new Set(stickers.map((entry) => entry.sha256));
  const orphans = (index?.stickers ?? []).filter((entry) => !kept.has(entry.sha256));
  writeFileSync(indexFile, serializeCatalogueWebpIndex({ version: 1, size: CATALOGUE_WEBP_SIZE, toolchain, count: stickers.length, stickers }));
  console.log(`\n${written.length} fichier(s) écrit(s) au magasin, ${stickers.length} entrées à l'index (${indexFile}).`);
  if (orphans.length > 0) console.log(`${orphans.length} fichier(s) que l'index ne nomme plus restent au magasin (une version publiée est immuable) : ${orphans.map(catalogueWebpAsset).join(', ')}`);
}

if (check) process.exit(checkReplay(previous));
if (!dry) write(previous);
