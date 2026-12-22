/**
 * LE NOM D'UN CHUNK SE LIT DANS LE MANIFESTE DE CONSTRUCTION, JAMAIS DANS SON
 * URL (#25747).
 *
 * Les chunks et les feuilles d'écran ne portent plus que leur empreinte
 * (`assets/AbC1234.js`) : la table de préchargement de l'entrée nomme chacun
 * d'eux, et leur nom lisible coûtait 5 Ko gzip à la première peinture de tout
 * lecteur. Les gates, eux, désignent toujours un coupable par son NOM
 * (`budgets.json › on_demand_chunks`, les sondes réseau des gates Playwright,
 * les préchauffages) : ils le lisent ici.
 *
 * Le manifeste (`vite/chunk-manifest.ts`) associe chaque fichier émis à sa
 * DÉSIGNATION, le chemin qu'il aurait porté avec son nom
 * (`assets/story-reader-AbC1234.js`). Les motifs écrits contre les anciens
 * noms gardent ainsi leur portée sans être réécrits. Un fichier que la
 * construction n'a pas renommé (entrée, worker, police, binaire) se désigne
 * par son propre chemin.
 *
 * Il vit À CÔTÉ du dossier construit (`dist` → `dist-chunks.json`), jamais
 * dedans : rien de ce qu'il porte n'est servi au navigateur, précaché par le
 * worker ni embarqué dans une coque. `.gitignore` (`dist-*`) l'écarte du dépôt.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Le chemin du manifeste d'un dossier construit : `<dist>-chunks.json`, à côté de lui. */
export const chunkManifestPath = (dist) => `${resolve(dist).replace(/[/\\]+$/, '')}-chunks.json`;

const assetFiles = (dist) => {
  const assets = join(dist, 'assets');
  if (!existsSync(assets)) return [];
  const walk = (dir, prefix) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? walk(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
    );
  return walk(assets, 'assets/');
};

/**
 * Le manifeste d'un dossier construit, CONFRONTÉ au disque : un fichier de
 * `assets/` qu'il ne connaît pas, ou une entrée qui ne désigne plus rien, le
 * rendent PÉRIMÉ et le refusent. Un gate qui lirait un vieux manifeste
 * mesurerait des chunks qui ne sont plus ceux du dossier, en silence.
 */
export function readChunkManifest(dist) {
  const path = chunkManifestPath(dist);
  if (!existsSync(path)) {
    throw new Error(`manifeste de construction absent : ${path} — lancer \`bun run build\` (vite/chunk-manifest.ts l'écrit à côté du dossier construit).`);
  }
  const files = JSON.parse(readFileSync(path, 'utf8')).files ?? {};
  const onDisk = assetFiles(dist);
  const unknown = onDisk.filter((file) => !(file in files));
  const gone = Object.keys(files).filter((file) => !existsSync(join(dist, file)));
  if (unknown.length > 0 || gone.length > 0) {
    throw new Error(
      `manifeste de construction PÉRIMÉ (${path}) : ${unknown.length} fichier(s) de assets/ qu'il ne connaît pas` +
        ` (${unknown.slice(0, 3).join(', ')}), ${gone.length} entrée(s) sans fichier (${gone.slice(0, 3).join(', ')})` +
        ' — reconstruire ce dossier par `bun run build`, jamais le copier sans son manifeste.',
    );
  }
  return manifestOf(files);
}

/** Les lectures d'un manifeste déjà chargé — séparées pour être testées sans disque. */
export function manifestOf(files) {
  const designationOf = (file) => files[file] ?? file;
  return {
    files,
    designationOf,
    /** Les fichiers émis dont la DÉSIGNATION répond au motif — la lecture d'un motif de `budgets.json`. */
    filesDesignatedBy: (pattern) => Object.keys(files).filter((file) => pattern.test(designationOf(file))),
    /** Une URL servie, ramenée à la désignation de son fichier (`/assets/AbC1234.js` → `/assets/story-reader-AbC1234.js`). */
    designateUrl: (url) => {
      const parsed = new URL(url, 'http://gate.invalid');
      const file = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
      return file in files ? `/${files[file]}${parsed.search}` : `${parsed.pathname}${parsed.search}`;
    },
  };
}
