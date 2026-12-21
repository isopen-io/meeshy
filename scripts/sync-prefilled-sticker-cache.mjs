#!/usr/bin/env node
/**
 * `node scripts/sync-prefilled-sticker-cache.mjs --dest <dossier> [--dest <dossier>…] [--check]` (#23144)
 *
 * Le cache PRÉ-REMPLI des packs embarqués — Mee, Meo et Mee & Meo, les entrées `builtin` du registre
 * `packages/shared/design/sticker-packs/packs.json` — dans la forme commune aux trois clients, celle d'un
 * cache rempli par le réseau :
 *
 *   index.json                    { "revisions": [{ "slug", "rev" }] }, la forme de
 *                                 GET /sticker-packs/installed/revisions
 *   manifests/<slug>@<rev>.json   le manifeste de la version, à l'octet
 *   assets/<sha16>.<ext>          chaque actif qu'il nomme, à l'octet
 *
 * Chaque octet copié est d'abord confronté à l'empreinte que le registre (le manifeste) ou le manifeste
 * (un actif) lui donne. Sans `--check`, la commande écrit ce qui manque ou diffère et retire de
 * `manifests/` et `assets/` ce qui n'y a plus sa place. Avec `--check`, elle n'écrit rien et dit chaque
 * écart. I2, A2 et W-store l'appellent sur le dossier de leur plateforme.
 *
 * Elle ne connaît que SES fichiers : un manifeste nommé `<slug>@<rev>.json`, un actif nommé par son
 * adresse `<sha16>.<ext>`. Tout le reste — un `.DS_Store`, un sous-dossier, le fichier d'un autre outil,
 * le dossier désigné par erreur — n'est ni compté ni effacé.
 *
 * Sortie 0 : à jour (ou écrit). 1 : un cache désynchronisé (`--check`). 2 : aucun dossier désigné, ou une
 * entrée illisible — registre, manifeste ou actif qui ne porte pas son empreinte.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_FILE = join(REPO_ROOT, 'packages/shared/design/sticker-packs/packs.json');
const STORE = join(REPO_ROOT, 'services/gateway/assets/packs');
/** Les fichiers que le cache possède, par dossier : un manifeste par sa version, un actif par son adresse. */
const MANAGED = {
  manifests: /^[a-z0-9][a-z0-9-]*@[1-9][0-9]*\.json$/,
  assets: /^[0-9a-f]{16}\.[a-z0-9]+$/,
};

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Les octets d'un fichier du magasin, qui doivent porter l'empreinte et le poids annoncés. */
function storeFile(src, expected) {
  const path = join(STORE, src);
  if (!existsSync(path)) throw new Error(`${src} : absent du magasin`);
  const bytes = readFileSync(path);
  if (bytes.length !== expected.bytes || sha256(bytes) !== expected.sha256) throw new Error(`${src} : ne porte pas l'empreinte que son référent lui donne`);
  return bytes;
}

const asArray = (value, what) => {
  if (!Array.isArray(value)) throw new Error(`${what} : pas un tableau`);
  return value;
};

/** Le contenu attendu du cache : chemin relatif → octets. */
function expectedTree() {
  const registry = asArray(JSON.parse(readFileSync(REGISTRY_FILE, 'utf8')), 'packs.json');
  const embedded = registry.filter((entry) => entry?.origin === 'builtin');
  if (embedded.length === 0) throw new Error('packs.json : aucun pack embarqué');
  const tree = new Map();
  for (const entry of embedded) {
    if (typeof entry.slug !== 'string' || !Number.isInteger(entry.version) || typeof entry.contract?.src !== 'string') throw new Error(`packs.json : entrée illisible ${JSON.stringify(entry).slice(0, 80)}`);
    const manifest = storeFile(entry.contract.src, entry.contract);
    tree.set(`manifests/${entry.slug}@${entry.version}.json`, manifest);
    const items = asArray(JSON.parse(manifest.toString('utf8')).items, `${entry.slug}@${entry.version} : items`);
    for (const variant of items.flatMap((item) => asArray(item.variants, `${entry.slug} : variants`))) {
      const src = `${String(variant.sha256).slice(0, 16)}.${variant.format}`;
      if (!tree.has(`assets/${src}`)) tree.set(`assets/${src}`, storeFile(src, variant));
    }
  }
  const index = { revisions: embedded.map((entry) => ({ slug: entry.slug, rev: entry.version })) };
  tree.set('index.json', Buffer.from(`${JSON.stringify(index, null, 2)}\n`));
  return tree;
}

/** Ce que le dossier porte aujourd'hui de ce que le cache possède — jamais un fichier qu'il n'a pas nommé. */
function presentFiles(dest) {
  const owned = (dir, name) => MANAGED[dir].test(name) && statSync(join(dest, dir, name)).isFile();
  const managed = Object.keys(MANAGED).flatMap((dir) => (existsSync(join(dest, dir)) ? readdirSync(join(dest, dir)).filter((name) => owned(dir, name)).map((name) => `${dir}/${name}`) : []));
  return existsSync(join(dest, 'index.json')) ? ['index.json', ...managed] : managed;
}

function differences(dest, tree) {
  const present = new Set(presentFiles(dest));
  const missing = [...tree.keys()].filter((path) => !present.has(path)).map((path) => `absent : ${path}`);
  const different = [...tree.entries()].filter(([path, bytes]) => present.has(path) && !readFileSync(join(dest, path)).equals(bytes)).map(([path]) => `différent : ${path}`);
  const unexpected = [...present].filter((path) => !tree.has(path)).map((path) => `en trop : ${path}`);
  return [...missing, ...different, ...unexpected];
}

/** Un dossier dont l'index.json n'est pas celui d'un cache pré-rempli n'en est pas un : rien ne s'y écrit. */
function assertCacheOrEmpty(dest) {
  const path = join(dest, 'index.json');
  if (!existsSync(path)) return;
  const index = (() => {
    try {
      return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      return null;
    }
  })();
  const isCacheIndex = index !== null && typeof index === 'object' && Object.keys(index).join(',') === 'revisions' && Array.isArray(index.revisions);
  if (!isCacheIndex) throw new Error(`${dest} : son index.json n'est pas celui d'un cache pré-rempli, rien n'y est écrit`);
}

function write(dest, tree) {
  Object.keys(MANAGED).forEach((dir) => mkdirSync(join(dest, dir), { recursive: true }));
  for (const [path, bytes] of tree) {
    const target = join(dest, path);
    if (!existsSync(target) || !readFileSync(target).equals(bytes)) writeFileSync(target, bytes);
  }
  presentFiles(dest)
    .filter((path) => !tree.has(path))
    .forEach((path) => rmSync(join(dest, path), { force: true }));
}

function destinations(argv) {
  const dests = argv.flatMap((arg, index) => (arg === '--dest' && argv[index + 1] !== undefined ? [resolve(argv[index + 1])] : []));
  if (dests.length === 0) throw new Error('aucun dossier désigné : --dest <dossier>');
  return dests;
}

function main(argv) {
  const dests = destinations(argv);
  const check = argv.includes('--check');
  const tree = expectedTree();
  const stale = dests.flatMap((dest) => differences(dest, tree).map((line) => `${dest} — ${line}`));
  if (check) {
    stale.forEach((line) => process.stderr.write(`${line}\n`));
    process.stdout.write(`${dests.length} cache(s) pré-rempli(s) vérifié(s) : ${stale.length} écart(s)\n`);
    return stale.length === 0 ? 0 : 1;
  }
  dests.forEach(assertCacheOrEmpty);
  dests.forEach((dest) => write(dest, tree));
  process.stdout.write(`${dests.length} cache(s) pré-rempli(s) écrit(s) : ${tree.size} fichier(s) chacun\n`);
  return 0;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(2);
}
