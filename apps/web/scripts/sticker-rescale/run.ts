/**
 * LES FILMS HÉRITÉS PASSENT À LA TOILE 512 (#23144) — les films du catalogue
 * et ceux de Mee sont convertis (`convert.ts`), jugés par le profil de
 * publication, écrits au magasin adressé par contenu de la passerelle, et
 * leur index est remis aux manifestes des packs (`legacy-films.json`).
 *
 * Usage, depuis `apps/web` :
 *
 *   bun scripts/sticker-rescale/run.ts           convertit, écrit le magasin et l'index
 *   bun scripts/sticker-rescale/run.ts --check   rejoue en mémoire : sort 1 si un octet diffère
 *
 * Un film refusé n'est ni écrit ni tu : le rapport le chiffre (poids, borne,
 * chemin), RIEN n'est écrit — ni le magasin, ni l'index, qui perdrait son
 * identité — et la commande sort 1. Une identité que l'index portait et que
 * les sources n'ont plus arrête de même la commande : la retirer est une
 * décision, qui se prend en retirant son entrée de l'index. Le magasin ne
 * perd jamais rien : un actif que l'index ne cite plus est nommé, et le
 * témoin des orphelins dit s'il faut le retirer (`store.ts`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { conversionReport } from './convert';
import { LEGACY_FILMS_FILE, buildLegacyFilmIndex, lostIdentities, readLegacyFilmIndex, serializeLegacyFilmIndex } from './legacy-index';
import { PACK_STORE, convertFromDisk, currentToolchain, legacyFilms } from './repo';
import { storeDrift, storeFiles, storeWrites } from './store';

const check = process.argv.includes('--check');
const started = performance.now();

const films = legacyFilms();
const conversions = films.map(convertFromDisk);
const report = conversionReport(conversions);
const index = buildLegacyFilmIndex(conversions, currentToolchain());
const text = serializeLegacyFilmIndex(index);
const planned = storeFiles(conversions);
const previous = readLegacyFilmIndex();
const readStored = (src: string): Uint8Array | null => {
  const path = join(PACK_STORE, src);
  return existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
};
const drift = storeDrift({ planned, previous: previous?.films.map((entry) => entry.src) ?? [], read: readStored });
const indexStale = !existsSync(LEGACY_FILMS_FILE) || readFileSync(LEGACY_FILMS_FILE, 'utf8') !== text;
const lost = lostIdentities({ previous, next: index });

const catalogue = films.filter((film) => film.identity.startsWith('cat.')).length;
const sizes = [...planned.values()].map((bytes) => bytes.length);
const seconds = ((performance.now() - started) / 1000).toFixed(1);
console.log(`${films.length} films hérités (${catalogue} du catalogue, ${films.length - catalogue} de Mee) : ${report.written} convertis, ${report.refused} refusés, en ${seconds} s`);
console.log(`${planned.size} actifs au magasin (${report.written - planned.size} variantes partagent le dessin d'une autre), ${Math.max(0, ...sizes)} o au plus, ${sizes.reduce((sum, size) => sum + size, 0)} o en tout`);
for (const line of report.lines) console.log(`  refusé — ${line}`);
for (const identity of lost) console.log(`  perdue — ${identity} : l’index la portait, les sources ne l’ont plus`);

const uncited = drift.uncited.map((src) => `  plus cité par l’index, gardé au magasin : ${src}`);

if (check) {
  const lines = [
    ...drift.missing.map((src) => `  absent du magasin : ${src}`),
    ...drift.changed.map((src) => `  octets différents : ${src}`),
    ...uncited,
    ...(indexStale ? [`  index périmé : ${LEGACY_FILMS_FILE}`] : []),
  ];
  for (const line of lines) console.log(line);
  if (lines.length > 0 || report.refused > 0 || lost.length > 0) process.exit(1);
  console.log('à jour : le rejeu donne les mêmes octets, au magasin comme dans l’index');
} else {
  const writes = storeWrites({ drift, indexStale, refused: report.refused, lost: lost.length });
  for (const src of writes.files) writeFileSync(join(PACK_STORE, src), planned.get(src) as Uint8Array);
  if (writes.index) writeFileSync(LEGACY_FILMS_FILE, text);
  for (const line of uncited) console.log(line);
  if (report.refused > 0 || lost.length > 0) {
    console.log(`rien n’est écrit : ${report.refused} film(s) refusé(s), ${lost.length} identité(s) perdue(s) — l’index les perdrait`);
    process.exit(1);
  }
  console.log(`magasin : ${drift.missing.length} écrits, ${drift.changed.length} réécrits, ${drift.uncited.length} plus cités (gardés) ; index ${writes.index ? 'écrit' : 'inchangé'}`);
}
