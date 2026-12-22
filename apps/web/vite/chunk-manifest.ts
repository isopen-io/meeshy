import { rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Plugin } from 'vite';

import { chunkManifestPath } from '../scripts/lib/chunk-manifest.mjs';

/**
 * **LES URL DES CHUNKS NE PORTENT QUE LEUR EMPREINTE** (#25747).
 *
 * La table de préchargement de l'entrée (`m.f`) nomme chaque chunk et chaque
 * feuille d'écran : un millier de noms, payés à la première peinture de tout
 * lecteur. Leur partie lisible (`query-stories`, `card-caches`…) en coûtait
 * 5 Ko gzip, pour un nom que le navigateur ne lit jamais. Les chunks et les
 * feuilles s'émettent donc sous leur seule empreinte de sept caractères
 * (42 bits, `[hash:7]` : rolldown refuse moins).
 *
 * Deux fichiers ne peuvent pas prendre le même nom : rolldown suffixe le
 * second, sans tenir compte de la casse (mesuré : `x.js`, `X2.js`), et
 * `designations` refuse en plus toute paire qui ne différerait que par la
 * casse — une coque iOS se monte sur un système de fichiers qui l'ignore.
 *
 * Les entrées (`index`, `libsignal-build-entry`), les workers, les polices et
 * les binaires gardent leur nom : aucun n'est dans la table.
 */
export const CHUNK_FILE_NAMES = 'assets/[hash:7].js';

const isStylesheet = (names: readonly string[]): boolean => names.some((name) => name.endsWith('.css'));

export const assetFileNames = ({ names }: { readonly names: readonly string[] }): string =>
  isStylesheet(names) ? 'assets/[hash:7][extname]' : 'assets/[name]-[hash][extname]';

export type EmittedFile =
  | { readonly type: 'chunk'; readonly fileName: string; readonly name: string; readonly isEntry: boolean }
  | { readonly type: 'asset'; readonly fileName: string; readonly names: readonly string[] };

const stemOf = (fileName: string): string => fileName.slice(fileName.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');

/**
 * La DÉSIGNATION d'un fichier émis : le chemin qu'il aurait porté avec son nom
 * (`assets/<nom>-<empreinte>.<ext>`), que les gates et les préchauffages
 * lisent à la place de l'URL (`scripts/lib/chunk-manifest.mjs`).
 */
export function designationOf(file: EmittedFile): string {
  if (file.type === 'chunk') return file.isEntry ? file.fileName : `assets/${file.name}-${stemOf(file.fileName)}.js`;
  const sheet = file.names.find((name) => name.endsWith('.css'));
  return sheet === undefined ? file.fileName : `assets/${stemOf(sheet)}-${stemOf(file.fileName)}.css`;
}

/** Les manquements du bundle : deux fichiers dont les noms ne diffèrent que par la casse. */
export function caseCollisions(files: readonly EmittedFile[]): readonly string[] {
  const folded = files.map((file) => file.fileName.toLowerCase());
  return [...new Set(folded)]
    .map((key) => files.filter((_, index) => folded[index] === key).map((file) => file.fileName))
    .filter((group) => group.length > 1)
    .map((group) => group.join(' / '));
}

export function designations(files: readonly EmittedFile[]): Readonly<Record<string, string>> {
  return Object.fromEntries(files.map((file) => [file.fileName, designationOf(file)]));
}

/**
 * Le greffon : il écrit le manifeste À CÔTÉ du dossier construit, jamais
 * dedans — ni nginx, ni le worker, ni une coque ne peuvent le servir. Il
 * l'efface au départ de chaque construction : une construction en échec ne
 * laisse pas un manifeste qui décrirait la précédente.
 */
export function chunkManifest(root: string): Plugin {
  const state = { outDir: resolve(root, 'dist') };
  return {
    name: 'meeshy-chunk-manifest',
    apply: 'build',
    configResolved(config) {
      state.outDir = resolve(config.root, config.build.outDir);
    },
    buildStart() {
      rmSync(chunkManifestPath(state.outDir), { force: true });
    },
    writeBundle(options, bundle) {
      const files: EmittedFile[] = Object.values(bundle).map((output) =>
        output.type === 'chunk'
          ? { type: 'chunk', fileName: output.fileName, name: output.name, isEntry: output.isEntry }
          : { type: 'asset', fileName: output.fileName, names: output.names },
      );
      const collisions = caseCollisions(files);
      if (collisions.length > 0) {
        this.error(`deux fichiers émis ne diffèrent que par la casse (vite/chunk-manifest.ts, #25747) : ${collisions.join(' ; ')}`);
      }
      const dir = options.dir ?? state.outDir;
      writeFileSync(chunkManifestPath(dir), `${JSON.stringify({ files: designations(files) }, null, 1)}\n`);
    },
  };
}
