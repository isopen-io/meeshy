// LE SOCLE DE CHAQUE PACK, ÉCRIT AU CATALOGUE (#24016).
//
//   node tools/stickers-generateurs/socle/build.mjs [--packs a,b] [--check]
//
// Pour chaque pack de `packs.mjs` (ou ceux de `--packs`) : dessine `texte`, `heure`, `position` et son direct dans la
// famille du pack, écrit `svg/<dossier>/socle-<pack>-<sorte>.svg` (et, dans un dossier écrit, le même dessin sous
// chaque langue), et pose dans `core.json` et les sept documents de
// langue l'entrée, le titre et les mots-clés de chaque sticker. La suite se rejoue ensuite, dans cet ordre :
//
//   bun tools/stickers-generateurs/packs-thematiques/decoupage.ts       le pack, la clé et la sorte
//   (apps/web) bun scripts/catalogue-films.ts --only <dossier> --ids …  les films, jugés
//   (apps/web) bun scripts/catalogue-instants.ts                         le relevé des lignes de donnée
//   (apps/web) bun scripts/catalogue-films.ts --instants --only …        les films sans donnée
//   node tools/stickers-generateurs/cadre/mesure.mjs --index              le cadre de chaque film
//   (apps/web) bun scripts/sticker-rescale/run.ts                        les films 512 au magasin
//   (packages/shared) bun run compose:sticker-pack-covers && bun run generate:sticker-packs
//
// `--check` n'écrit rien et sort 1 si un dessin ou une entrée a dérivé de ce que le générateur produit.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { FAMILIES } from './familles/index.mjs';
import { CATALOGUE, REPO } from './kit.mjs';
import { SOCLE_PACKS } from './packs.mjs';

const LANGS = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'];

/** Chaque sorte : sa donnée, sa catégorie, son humeur, son emoji, ses mots-clés (déjà traduits au catalogue), son nom. */
export const KINDS = {
  texte: {
    d: 'texte', c: 'message', m: 'salut', e: '💬', k: ['message', 'écrire', 'mot', 'bulle'],
    title: (p) => `Texte · ${p.texte}`,
    name: { fr: 'Ton texte', en: 'Your text', es: 'Tu texto', pt: 'O teu texto', de: 'Dein Text', it: 'Il tuo testo', ar: 'نصّك' },
  },
  heure: {
    d: 'heure', c: 'heure', m: 'quotidien', e: '🕒', k: ['heure', 'quelle heure', 'à quelle heure', 'rendez-vous'],
    title: () => 'Heure · 18:30',
    name: { fr: 'L’heure', en: 'The time', es: 'La hora', pt: 'A hora', de: 'Die Uhrzeit', it: 'L’ora', ar: 'الوقت' },
  },
  position: {
    d: 'lieu', c: 'lieu', m: 'quotidien', e: '📍', k: ['t’es où', 'je suis à', 'ici', 'position', 'localisation'],
    title: () => 'Position · Paris',
    name: { fr: 'Ma position', en: 'My location', es: 'Mi ubicación', pt: 'A minha localização', de: 'Mein Standort', it: 'La mia posizione', ar: 'موقعي' },
  },
  rebours: {
    d: 'date', c: 'rebours', m: 'fete', e: '⏳', k: ['compte à rebours', 'bientôt', 'plus que', 'compte les jours', 'j-3', 'hâte'],
    title: () => 'J-3',
    name: { fr: 'Compte à rebours', en: 'Countdown', es: 'Cuenta atrás', pt: 'Contagem decrescente', de: 'Countdown', it: 'Conto alla rovescia', ar: 'العد التنازلي' },
  },
  trajet: {
    d: 'distance', c: 'trajet', m: 'quotidien', e: '🚗', k: ['j’arrive', 'en route', 'dans combien de temps', 'trajet', 'km'],
    title: () => 'En route · 2,4 km',
    name: { fr: 'En route', en: 'On my way', es: 'En camino', pt: 'A caminho', de: 'Unterwegs', it: 'In arrivo', ar: 'في الطريق' },
  },
};

/**
 * Les langues des dossiers ÉCRITS (`drawnIn`, celle d'écriture en tête), lues dans le module que le découpage génère
 * (`packages/shared/types/sticker-catalogue-packs.ts`) : un client sert à chaque lecteur `svg/<dossier>/<langue>/`.
 */
const WRITTEN = new Map(
  [...readFileSync(join(REPO, 'packages/shared/types/sticker-catalogue-packs.ts'), 'utf8').matchAll(/dir: '([a-z0-9-]+)'[^}\n]*drawnIn: \[([^\]]*)\]/g)].map(([, dir, list]) => [
    dir,
    [...list.matchAll(/'([a-z]+)'/g)].map((m) => m[1]),
  ]),
);

/**
 * Les fichiers d'un dessin du socle : le sien, et dans un dossier écrit le MÊME dessin sous chaque autre langue
 * (#24037). Le socle ne porte aucun mot figé : chaque lecteur, ancien client compris, trouve sa variante, et le film
 * sans donnée de l'original vaut pour toutes.
 */
export const filesOf = (dir, name) => {
  const file = join(CATALOGUE, 'svg', dir, `${name}.svg`);
  return [file, ...(WRITTEN.get(dir) ?? []).slice(1).map((language) => join(CATALOGUE, 'svg', dir, language, `${name}.svg`))];
};

export const kindsOf = (p) => ['texte', 'heure', 'position', ...(p.live === null || p.live === undefined ? [] : [p.live])];
export const socleId = (p, kind) => `${p.dir}.socle-${p.pack}-${kind}`;

/** Ce que le générateur écrit : chaque dessin, et chaque entrée du catalogue et de ses documents de langue. */
export function plan(packs, docs) {
  return packs.flatMap((p) =>
    kindsOf(p).map((kind) => {
      const k = KINDS[kind];
      const id = socleId(p, kind);
      const svg = FAMILIES[p.family][kind](p);
      const entry = { id, f: p.pack, t: k.title(p), m: k.m, c: k.c, k: [...k.k, ...(p.kw ?? [])], d: k.d, e: `${k.e}${p.emoji ?? ''}`, r: 'svg' };
      const titles = Object.fromEntries(LANGS.filter((l) => l !== 'fr').map((l) => [l, `${k.name[l]} · ${docs[l].packs[p.pack]?.name ?? p.name ?? p.pack}`]));
      return { id, files: filesOf(p.dir, `socle-${p.pack}-${kind}`), svg, entry, titles };
    }),
  );
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

function main() {
  const args = process.argv.slice(2);
  const only = args.includes('--packs') ? args[args.indexOf('--packs') + 1].split(',') : null;
  const check = args.includes('--check');
  const packs = SOCLE_PACKS.filter((p) => only === null || only.includes(p.pack));
  const docs = Object.fromEntries(LANGS.map((l) => [l, readJson(join(CATALOGUE, `${l}.json`))]));
  const core = readJson(join(CATALOGUE, 'core.json'));
  const items = plan(packs, docs);
  const drift = items.flatMap((item) => item.files.filter((file) => !existsSync(file) || readFileSync(file, 'utf8') !== item.svg));
  const known = new Map(core.stickers.map((entry, index) => [entry.id, index]));
  const stickers = [...core.stickers];
  items.forEach(({ id, entry }) => {
    const at = known.get(id);
    const previous = at === undefined ? undefined : stickers[at];
    const merged = previous === undefined ? entry : { ...entry, f: previous.f, ...(previous.n === undefined ? {} : { n: previous.n }), ...(previous.o === undefined ? {} : { o: previous.o }) };
    if (at === undefined) stickers.push(merged);
    else stickers[at] = merged;
  });
  if (check) {
    const stale = items.filter(({ id, entry }) => {
      const current = core.stickers.find((sticker) => sticker.id === id);
      return current === undefined || JSON.stringify({ ...current, f: undefined, n: undefined, o: undefined }) !== JSON.stringify({ ...entry, f: undefined });
    });
    if (drift.length + stale.length === 0) return process.stdout.write(`socle : ${items.length} stickers conformes.\n`);
    process.stderr.write(`socle : ${drift.length} dessins et ${stale.length} entrées ont dérivé\n${[...drift, ...stale.map((item) => item.id)].join('\n')}\n`);
    process.exit(1);
  }
  items.forEach(({ files, svg }) => files.forEach((file) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, svg);
  }));
  writeFileSync(join(CATALOGUE, 'core.json'), JSON.stringify({ ...core, count: stickers.length, stickers }));
  LANGS.filter((l) => l !== 'fr').forEach((l) => {
    const doc = docs[l];
    writeFileSync(join(CATALOGUE, `${l}.json`), JSON.stringify({ ...doc, titles: { ...doc.titles, ...Object.fromEntries(items.map((item) => [item.id, item.titles[l]])) } }));
  });
  process.stdout.write(`socle : ${packs.length} packs, ${items.length} stickers écrits (${drift.length} dessins neufs ou changés).\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
