#!/usr/bin/env node
// Le cache pré-rempli des stickers d'iOS (#23147) : les packs que l'application embarque — ceux que le registre
// dit `builtin` : les émotions et les moments de Mee et de Meo, et Mee & Meo (#23999, #24015) —, lus sans
// réseau dès le premier lancement, à la FORME COMMUNE aux trois plateformes
// (`StickerPrefilledCache.swift`) :
//
//   index.json                    { "revisions": [ { "slug": "mee", "rev": 1 }, … ] }
//   manifests/<slug>@<rev>.json   les octets du manifeste, tels que la passerelle les sert
//   aliases.json                  la table d'alias des stickers (#23999), telle que le dépôt la garde
//   assets/<sha16>.<ext>          les actifs, sous le nom de leur adresse (/api/v1/pack-assets/<sha16>.<ext>)
//
// La source est le registre (`packages/shared/design/sticker-packs/packs.json`, version COURANTE de chaque
// pack) et le magasin de la passerelle (`services/gateway/assets/packs/`). Chaque fichier est vérifié à son
// empreinte avant d'être copié : un actif altéré n'entre jamais dans l'application.
//
//   node scripts/build-ios-sticker-prefill.mjs           écrit le cache
//   node scripts/build-ios-sticker-prefill.mjs --check   rend 1 si le cache committé a dérivé du registre
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY = join(ROOT, 'packages/shared/design/sticker-packs/packs.json');
const STORE = join(ROOT, 'services/gateway/assets/packs');
/** La table d'alias des stickers (#23999) : un favori d'avant le découpage thématique se relit sans réseau. */
const ALIASES = join(ROOT, 'packages/shared/design/sticker-packs/aliases.json');
const OUTPUT = join(ROOT, 'packages/MeeshySDK/Sources/MeeshyUI/StickerPrefilledCache');
const ASSET_FILE = /^[0-9a-f]{16}\.(lottie|webp)$/;

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function verified(file, expected) {
  const bytes = readFileSync(join(STORE, file));
  if (bytes.length !== expected.bytes || sha256(bytes) !== expected.sha256) {
    throw new Error(`${file} ne tient pas son empreinte (${expected.bytes} octets, ${expected.sha256})`);
  }
  return bytes;
}

/** Les fichiers que le cache doit porter : chemin relatif → octets. */
function expectedFiles() {
  const registry = JSON.parse(readFileSync(REGISTRY, 'utf8'));
  const files = new Map();
  const embedded = registry.filter((pack) => pack.domain === 'sticker' && pack.origin === 'builtin').map((pack) => pack.slug);
  if (embedded.length === 0) throw new Error('le registre ne porte aucun pack embarqué');
  const revisions = embedded.map((slug) => {
    const entry = registry.find((pack) => pack.slug === slug && pack.domain === 'sticker');
    if (!entry) throw new Error(`le registre ne porte pas le pack « ${slug} »`);
    const manifestBytes = verified(entry.contract.src, entry.contract);
    const manifest = JSON.parse(manifestBytes.toString('utf8'));
    if (manifest.pack !== slug || manifest.rev !== entry.version) {
      throw new Error(`le manifeste de « ${slug} » se dit ${manifest.pack}@${manifest.rev}, le registre ${slug}@${entry.version}`);
    }
    files.set(`manifests/${slug}@${manifest.rev}.json`, manifestBytes);
    for (const variant of manifest.items.flatMap((item) => item.variants)) {
      const name = `${variant.sha256.slice(0, 16)}.${variant.format}`;
      if (!ASSET_FILE.test(name)) throw new Error(`actif hors forme dans « ${slug} » : ${name}`);
      files.set(`assets/${name}`, verified(name, variant));
    }
    return { slug, rev: manifest.rev };
  });
  files.set('index.json', Buffer.from(`${JSON.stringify({ revisions }, null, 2)}\n`));
  files.set('aliases.json', readFileSync(ALIASES));
  return files;
}

function presentFiles(directory, base = directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? presentFiles(path, base) : [relative(base, path)];
  });
}

function check(expected) {
  const present = new Set(presentFiles(OUTPUT));
  const drift = [
    ...[...expected.keys()].filter((path) => !present.has(path) || !readFileSync(join(OUTPUT, path)).equals(expected.get(path))),
    ...[...present].filter((path) => !expected.has(path)),
  ];
  if (drift.length === 0) {
    console.log(`build-ios-sticker-prefill: ${expected.size} fichiers, conformes au registre.`);
    return 0;
  }
  console.error(`build-ios-sticker-prefill: ${drift.length} fichier(s) dérivé(s) du registre, dont :`);
  drift.slice(0, 20).forEach((path) => console.error(`  ${path}`));
  console.error('Régénérer : node scripts/build-ios-sticker-prefill.mjs');
  return 1;
}

function write(expected) {
  rmSync(OUTPUT, { recursive: true, force: true });
  for (const [path, bytes] of expected) {
    mkdirSync(dirname(join(OUTPUT, path)), { recursive: true });
    writeFileSync(join(OUTPUT, path), bytes);
  }
  const total = [...expected.values()].reduce((sum, bytes) => sum + bytes.length, 0);
  console.log(`build-ios-sticker-prefill: ${expected.size} fichiers écrits, ${Math.round(total / 1024)} Ko.`);
  return 0;
}

const expected = expectedFiles();
process.exit(process.argv.includes('--check') ? check(expected) : write(expected));
