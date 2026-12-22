#!/usr/bin/env node
/**
 * LE GATE DE POIDS de la v4 — l'heritier direct de check-bundle-budget.mjs de
 * la v3, porte du manifeste Next au manifeste Vite.
 *
 * Il mesure ce que le lecteur TELECHARGE AVANT LE PREMIER PIXEL, pas la somme
 * du repertoire : seuls comptent le document, sa feuille et les modules que le
 * document reference lui-meme. Un chunk d'ecran charge a la demande ne se
 * compte pas ici — c'est tout l'interet de l'avoir sorti du socle.
 *
 * Usage :
 *   node scripts/measure-weight.mjs [--dist <chemin>] [--json]
 */
import { gzipSync } from 'node:zlib';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { budgetCap, budgetCapPath, buildTarget } from './lib/budget-cap.mjs';
import { readChunkManifest } from './lib/chunk-manifest.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

const args = process.argv.slice(2);
const valueOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const dist = join(ROOT, valueOf('--dist', 'dist'));
const asJson = args.includes('--json');

const BUDGETS_PATH = join(ROOT, 'budgets.json');

/** La cible mesurée : le web, ou la coque Capacitor dont un plafond peut être propre (`capacitor: { value }`, #25751). */
const target = buildTarget(process.env);
const capPath = (path, entry) => budgetCapPath(path, entry, target);

if (!existsSync(dist)) {
  console.error(`Rien a mesurer : ${dist} n'existe pas. Lancer d'abord \`bun run build\`.`);
  process.exit(1);
}

/**
 * LE NOM D'UN CHUNK SE LIT DANS LE MANIFESTE (#25747) — l'URL n'en porte plus
 * que l'empreinte. Chaque motif de `budgets.json` se lit sur la DÉSIGNATION
 * du fichier (le chemin qu'il aurait porté avec son nom), et chaque fichier
 * se rapporte sous elle : le gate désigne toujours un coupable par son nom.
 * Un manifeste absent ou périmé fait échouer la mesure, jamais la rassurer.
 */
let manifest;
try {
  manifest = readChunkManifest(dist);
} catch (error) {
  console.error(`measure-weight : ${error.message}`);
  process.exit(1);
}
const named = (file) => manifest.designationOf(file);

const gz = (path) => gzipSync(readFileSync(path), { level: 9 }).length;
const kb = (bytes) => Math.round((bytes / 1024) * 100) / 100;

/**
 * Ce que le DOCUMENT reference — la seule definition honnete de « avant le
 * premier pixel ». On lit l'index produit plutot que le manifeste : c'est ce
 * que le navigateur lit, lui aussi.
 */
const index = readFileSync(join(dist, 'index.html'), 'utf8');
const documentReferences = [
  /* `.json` : la configuration du déploiement (#18988), PRÉCHARGÉE par le
     document et attendue avant le premier rendu (`runtime-config.ts`) — une
     requête du chemin critique, comptée comme l'était `config.js`. */
  ...index.matchAll(/(?:src|href)="([^"]+\.(?:js|css|json))"/g),
]
  /**
   * La base de construction change la FORME des chemins : « /assets/x.js » en
   * web, « ./assets/x.js » sous Capacitor (base relative). Sans cette
   * normalisation, les chunks critiques ne se retrouvaient pas dans
   * l'inventaire du repertoire et se comptaient une SECONDE fois comme
   * « a la demande » — un chiffre faux dans le sens rassurant.
   */
  .map((m) => m[1].replace(/^\.?\//, ''));

const critical = documentReferences
  .filter((f) => existsSync(join(dist, f)))
  .map((f) => ({ file: f, gzip: gz(join(dist, f)) }));

const documentGzip = gzipSync(Buffer.from(index), { level: 9 }).length;

// Tout le reste du repertoire : les ecrans a la demande. Un binaire WASM
// (le pont libsignal, #17114) est un module charge a la demande comme un
// chunk : il se mesure en gzip -9 et se borne par `on_demand_chunks`.
const allAssets = [];
/** Les polices sont relevees dans la MEME traversee, mais a part : une police
 * n'est pas un MODULE (aucun chunk ne l'importe), et elle se mesure en octets
 * BRUTS — voir plus bas. Deux traversees auraient fini par diverger. */
const fontFiles = [];
const walk = (dir, prefix = '') => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const relatif = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(path, relatif);
    else if (/\.(js|css|wasm)$/.test(entry.name)) allAssets.push({ file: relatif, gzip: gz(path) });
    else if (entry.name.endsWith('.woff2')) fontFiles.push({ file: relatif, bytes: statSync(path).size });
  }
};
walk(dist);

const criticalNames = new Set(critical.map((c) => c.file));
const onDemand = allAssets.filter((a) => !criticalNames.has(a.file));

/**
 * LE LECTEUR AUDIO EST HORS PREMIÈRE PEINTURE (#5805) — un widget « à la
 * demande » qui finirait INLINÉ dans le socle (une dépendance statique mal
 * placée, un import qui remonte au mauvais niveau) grossirait `first_paint`
 * en silence tant que la somme reste sous le plafond : le gate de POIDS ne
 * dit RIEN sur l'EMPLACEMENT. Ce témoin cherche la MARQUE du lecteur
 * (`data-voice-card`, posée par `attachment-blocks.tsx` et par lui seul) dans
 * les fichiers CRITIQUES eux-mêmes — sa présence prouverait qu'il n'a pas
 * atteint le chunk de route (`route-table.tsx`), quelle que soit la marge
 * restante. C'était son libellé « Lire l'audio » jusqu'à ce qu'il passe au
 * catalogue d'interface : le chercher ici aurait mesuré le CATALOGUE, plus le
 * lecteur.
 */
const AUDIO_PLAYER_LITERAL = 'data-voice-card';
const audioPlayerLeaks = critical
  .filter((c) => c.file.endsWith('.js'))
  .filter((c) => readFileSync(join(dist, c.file), 'utf8').includes(AUDIO_PLAYER_LITERAL))
  .map((c) => named(c.file));

const criticalJs = critical.filter((c) => c.file.endsWith('.js')).reduce((s, c) => s + c.gzip, 0);
const criticalCss = critical.filter((c) => c.file.endsWith('.css')).reduce((s, c) => s + c.gzip, 0);
const firstPaint = documentGzip + criticalJs + criticalCss;

const budgets = JSON.parse(readFileSync(BUDGETS_PATH, 'utf8'));
const profile = budgets.network.profile;
/** Le temps de TELECHARGEMENT seul, hors latence — un plancher, jamais un LCP. */
const seconds = (bytes) => Math.round(((bytes * 8) / profile.download_bps) * 100) / 100;

/**
 * LES POLICES DES STORIES (#6951) — mesurées en octets BRUTS, et c'est une
 * correction, pas une approximation : un WOFF2 porte déjà sa compression
 * (Brotli), et le regzipper l'ALOURDIT. Mesuré sur les treize familles, le
 * gzip -9 rend plus d'octets que le fichier lui-même — une somme en gzip
 * dirait donc un poids que personne ne télécharge.
 *
 * Elles ne passent pas par `allAssets` (qui ne collecte que `.js`, `.css` et `.wasm`)
 * parce qu'une police n'est pas un MODULE : aucun chunk ne l'importe, c'est
 * le navigateur qui la demande quand un caractère de son `unicode-range` doit
 * être peint. Son coût est donc conditionnel par nature, et les TROIS gardes
 * ci-dessous portent sur les trois façons de le rendre inconditionnel :
 * la faire entrer dans la feuille CRITIQUE, la faire PRÉCACHER par le service
 * worker, ou en ajouter une sans le dire.
 */
const fontsSpec = budgets.story_fonts ?? {};
const fontPattern = new RegExp(fontsSpec.pattern ?? '^$');

const storyFonts = fontFiles.filter((f) => fontPattern.test(named(f.file)));
const storyFontsBytes = storyFonts.reduce((s, f) => s + f.bytes, 0);
const fontFailures = [];

const declaredFiles = fontsSpec.files?.value;
if (typeof declaredFiles === 'number' && storyFonts.length !== declaredFiles) {
  fontFailures.push(
    `  INVENTAIRE : ${storyFonts.length} police(s) produite(s), ${declaredFiles} declaree(s)` +
      ` (budgets.json › story_fonts.files) — une famille de moins, c'est une famille que le studio propose et que personne ne peint`,
  );
}
const declaredBytes = fontsSpec.bytes?.value;
if (typeof declaredBytes === 'number' && storyFontsBytes !== declaredBytes) {
  fontFailures.push(
    `  CLIQUET : ${storyFontsBytes} octets de polices, ${declaredBytes} declares (budgets.json › story_fonts.bytes)` +
      ` — un binaire ne DERIVE pas, donc cet ecart est une SUBSTITUTION : la rouvrir est le geste attendu, pas la contourner`,
  );
}

/**
 * LES POLICES DES CADRES DE GLOIRE (#10158) — meme regle, inventaire a part :
 * leurs fichiers portent le prefixe `glory-`, que le motif de `story_fonts`
 * exclut. Tant que le peintre des cadres (L7) ne les importe pas, Vite n'en
 * emet AUCUN — c'est la preuve qu'aucun chemin ne les atteint ; des qu'il les
 * importe, l'inventaire et les octets sont EXACTS, comme pour les stories.
 */
const gloryFontsSpec = budgets.glory_fonts ?? {};
const gloryFontPattern = new RegExp(gloryFontsSpec.pattern ?? '^$');
const gloryFonts = fontFiles.filter((f) => gloryFontPattern.test(named(f.file)));
const gloryFontsBytes = gloryFonts.reduce((s, f) => s + f.bytes, 0);
if (gloryFonts.length > 0 && typeof gloryFontsSpec.files?.value === 'number' && gloryFonts.length !== gloryFontsSpec.files.value) {
  fontFailures.push(
    `  INVENTAIRE : ${gloryFonts.length} police(s) de cadre produite(s), ${gloryFontsSpec.files.value} declaree(s) (budgets.json › glory_fonts.files)`,
  );
}
if (gloryFonts.length > 0 && typeof gloryFontsSpec.bytes?.value === 'number' && gloryFontsBytes !== gloryFontsSpec.bytes.value) {
  fontFailures.push(
    `  CLIQUET : ${gloryFontsBytes} octets de polices de cadre, ${gloryFontsSpec.bytes.value} declares (budgets.json › glory_fonts.bytes) — une SUBSTITUTION, a rouvrir`,
  );
}

/** Une `@font-face` dans un fichier CRITIQUE ferait payer sa regle a tous les
 * lecteurs, et rapprocherait la police d'un telechargement au premier pixel. */
const criticalFontFaces = critical
  .filter((c) => c.file.endsWith('.css'))
  .filter((c) => readFileSync(join(dist, c.file), 'utf8').includes('@font-face'))
  .map((c) => named(c.file));

/**
 * ET LE PRECACHE, qui est la facon la plus chere de se tromper : `globPatterns`
 * nommait `woff2`, donc Workbox inscrivait les TREIZE fichiers au manifeste et
 * chaque visiteur les telechargeait A L'INSTALLATION — 247 Ko, plus de quatre
 * fois la premiere peinture entiere, pour des polices que la plupart des
 * lecteurs ne verront jamais. Mesure du defaut avant correction : 13 entrees.
 */
const swPath = join(dist, 'sw.js');
const precachedFonts = existsSync(swPath)
  ? [...readFileSync(swPath, 'utf8').matchAll(/"([^"]+\.woff2)"/g)].map((m) => m[1])
  : [];

/**
 * LES CHUNKS À LA DEMANDE, PAR NOM (#5695) — chaque entrée de
 * `budgets.json › on_demand_chunks` borne un `pattern` (préfixe de la
 * DÉSIGNATION du fichier produit par Vite, lue dans le manifeste — #25747) : un `lazy()` cassé INLINE le module dans un chunk
 * voisin plutôt que d'échouer bruyamment — le chunk nommé disparaît SANS
 * ERREUR ailleurs. C'est pour ça que l'ABSENCE de fichier correspondant est
 * un échec au même titre qu'un dépassement.
 */
const onDemandChunkEntries = Object.entries(budgets.on_demand_chunks ?? {}).filter(([key]) => key !== 'subject');

/**
 * QUI IMPORTE QUI, STATIQUEMENT (revue-correction #5793) — les arêtes
 * `import … from "./autre-chunk.js"` des fichiers produits. Un chunk n'est « à
 * la demande » que si la SEULE façon de l'atteindre est un `import()` : dès
 * qu'un chunk de route l'importe statiquement, le navigateur doit le
 * télécharger AVANT d'exécuter cette route, et le plafond ci-dessus mesure
 * alors un coût qui n'est plus optionnel.
 *
 * Le défaut qui a motivé ce relevé : `view/use-typing-emitter.ts` importait
 * `api/realtime.ts` (le possesseur de la connexion, donc `socket.io-client`),
 * et `routes/thread.tsx` importe ce hook — ouvrir une conversation exigeait
 * 17 Ko gzip de plus, pendant que `budgets.json` affirmait « jamais dans le
 * socle ». Un libellé ne garde rien ; cette arête, oui.
 */
const staticImportEdges = new Map(
  allAssets
    .filter((a) => a.file.endsWith('.js'))
    .map((a) => [
      a.file,
      [...readFileSync(join(dist, a.file), 'utf8').matchAll(/import[^;\n]*?from"\.\/([^"]+)"/g)].map(
        (m) => `assets/${m[1]}`,
      ),
    ]),
);
const staticImportersOf = (file) =>
  [...staticImportEdges.entries()].filter(([, targets]) => targets.includes(file)).map(([importer]) => named(importer));

/**
 * LA LISTE DE PRÉCHARGEMENT D'UN CHUNK (#24828) — chaque `import()` laisse
 * dans le chunk qui l'écrit la liste de TOUT ce que sa cible atteint
 * (`__vite__mapDeps`). Un écran qui importe à la demande un module partagé
 * grossit donc de chaque découpage de ce module, sans une ligne changée chez
 * lui. `preload_entries` borne le nombre d'entrées de cette liste ; une liste
 * présente mais illisible est un échec, jamais un zéro.
 */
const preloadEntriesOf = (file) => {
  const source = readFileSync(join(dist, file), 'utf8');
  if (!source.includes('__vite__mapDeps')) return 0;
  const list = /m\.f=\[([^\]]*)\]/.exec(source);
  return list === null ? null : list[1].split(',').filter((entry) => entry.trim() !== '').length;
};

const onDemandChunks = {};
const onDemandChunkFailures = [];
for (const [name, spec] of onDemandChunkEntries) {
  const pattern = new RegExp(spec.pattern);
  const matches = allAssets.filter((a) => pattern.test(named(a.file)));
  const gzip = matches.reduce((s, a) => s + a.gzip, 0);
  onDemandChunks[name] = { pattern: spec.pattern, files: matches.map((m) => named(m.file)), gzip_9_bytes: gzip, kb: kb(gzip) };
  const cap = budgetCap(spec.kb, target);
  if (matches.length === 0) {
    onDemandChunkFailures.push(`  AUCUN FICHIER : « ${name} » (motif ${spec.pattern}) — le lazy() est-il cassé ?`);
  } else if (typeof cap === 'number' && onDemandChunks[name].kb > cap) {
    onDemandChunkFailures.push(
      `  DEPASSEMENT : « ${name} » ${onDemandChunks[name].kb} Ko > plafond ${cap} Ko (budgets.json › ${capPath(`on_demand_chunks.${name}.kb`, spec.kb)})`,
    );
  }
  const preloadCap = budgetCap(spec.preload_entries, target);
  if (typeof preloadCap === 'number' && matches.length > 0) {
    const counts = matches.map((m) => preloadEntriesOf(m.file));
    onDemandChunks[name].preload_entries = counts.includes(null) ? null : counts.reduce((s, n) => s + n, 0);
    if (onDemandChunks[name].preload_entries === null) {
      onDemandChunkFailures.push(`  LISTE DE PRECHARGEMENT ILLISIBLE : « ${name} » porte __vite__mapDeps sans liste reconnue`);
    } else if (onDemandChunks[name].preload_entries > preloadCap) {
      onDemandChunkFailures.push(
        `  LISTE DE PRECHARGEMENT : « ${name} » ${onDemandChunks[name].preload_entries} entrees > plafond ${preloadCap}` +
          ` (budgets.json › ${capPath(`on_demand_chunks.${name}.preload_entries`, spec.preload_entries)}) — un import() de ce chunk vise un module qui atteint du code partage : le faire passer par un relais`,
      );
    }
  }
  /** `static_chunks` (#25632) — le nombre de chunks que ce chunk fait charger AVANT de s'exécuter : sa fermeture par
   * imports STATIQUES, lui compris, hors ceux de la première peinture (déjà là). C'est la CASCADE, pas le poids, qui
   * bornait le premier média d'une story : 215 chunks pour 450 fichiers avant lui. */
  const staticChunksCap = budgetCap(spec.static_chunks, target);
  if (typeof staticChunksCap === 'number' && matches.length > 0) {
    const reached = new Set();
    const queue = matches.map((m) => m.file);
    while (queue.length > 0) {
      const file = queue.pop();
      if (reached.has(file) || criticalNames.has(file)) continue;
      reached.add(file);
      queue.push(...(staticImportEdges.get(file) ?? []));
    }
    onDemandChunks[name].static_chunks = reached.size;
    if (reached.size > staticChunksCap) {
      onDemandChunkFailures.push(
        `  CASCADE : « ${name} » fait charger ${reached.size} chunks statiques > plafond ${staticChunksCap}` +
          ` (budgets.json › ${capPath(`on_demand_chunks.${name}.static_chunks`, spec.static_chunks)}) — ce qui ne se peint pas au premier rendu passe par un import()`,
      );
    }
  }
  /** `dynamic_only: true` — AUCUN autre fichier produit ne doit l'importer
   * statiquement : la seule voie d'accès est un `import()`. */
  if (spec.dynamic_only === true) {
    const importers = matches.flatMap((m) => staticImportersOf(m.file));
    onDemandChunks[name].static_importers = importers;
    if (importers.length > 0) {
      onDemandChunkFailures.push(
        `  PLUS A LA DEMANDE : « ${name} » est importé STATIQUEMENT par ${importers.join(', ')}` +
          ` — la seule voie autorisée est un import() (budgets.json › on_demand_chunks.${name}.dynamic_only)`,
      );
    }
  }
}

const measure = {
  target,
  document_gzip_9_bytes: documentGzip,
  critical_js_gzip_9_bytes: criticalJs,
  critical_css_gzip_9_bytes: criticalCss,
  first_paint_gzip_9_bytes: firstPaint,
  first_paint_kb: kb(firstPaint),
  requests_before_first_pixel: 1 + critical.length,
  download_3g_s: seconds(firstPaint),
  on_demand_gzip_9_bytes: onDemand.reduce((s, a) => s + a.gzip, 0),
  critical_detail: Object.fromEntries(critical.map((c) => [named(c.file), c.gzip])),
  on_demand_detail: onDemandChunks,
  /** En octets BRUTS : un WOFF2 est deja compresse, le regzipper l'alourdit. */
  story_fonts_bytes: storyFontsBytes,
  story_fonts_files: storyFonts.length,
  story_fonts_precached: precachedFonts.length,
  story_fonts_detail: Object.fromEntries(storyFonts.map((f) => [named(f.file), f.bytes])),
  glory_fonts_bytes: gloryFontsBytes,
  glory_fonts_files: gloryFonts.length,
};

if (asJson) {
  console.log(JSON.stringify(measure, null, 2));
} else {
  console.log(`\n  cible ${measure.target}\n`);
  for (const c of critical) console.log(`  ${String(kb(c.gzip)).padStart(8)} Ko  ${named(c.file)}`);
  console.log(`  ${String(kb(documentGzip)).padStart(8)} Ko  index.html`);
  console.log(`  ${'-'.repeat(48)}`);
  console.log(`  ${String(measure.first_paint_kb).padStart(8)} Ko  AVANT LE PREMIER PIXEL`);
  console.log(`  ${String(measure.requests_before_first_pixel).padStart(8)}     requetes`);
  console.log(`  ${String(measure.download_3g_s).padStart(8)} s   de telechargement seul sur ${profile.name}`);
  console.log(`  ${String(kb(measure.on_demand_gzip_9_bytes)).padStart(8)} Ko  a la demande (hors premiere peinture)\n`);
  for (const [name, detail] of Object.entries(onDemandChunks)) {
    const preload = detail.preload_entries === undefined ? '' : `, ${detail.preload_entries} entrees prechargees`;
    console.log(`    ${String(detail.kb).padStart(6)} Ko  chunk « ${name} » (${detail.files.length} fichier(s)${preload})`);
  }
  console.log(
    `\n  ${String(kb(storyFontsBytes)).padStart(6)} Ko  polices de story (${storyFonts.length} familles, octets BRUTS)` +
      ` — jamais toutes chez un meme lecteur : le navigateur n'en demande une que pour peindre un caractere de son unicode-range\n`,
  );
}

const cap = budgetCap(budgets.first_paint?.kb, target);
let rc = 0;
if (typeof cap === 'number') {
  if (measure.first_paint_kb > cap) {
    console.error(
      `\n  DEPASSEMENT : ${measure.first_paint_kb} Ko > plafond ${cap} Ko` +
        ` (budgets.json › ${capPath('first_paint.kb', budgets.first_paint?.kb)})\n`,
    );
    rc = 1;
  }
}

if (onDemandChunkFailures.length > 0) {
  console.error(`\n${onDemandChunkFailures.join('\n')}\n`);
  rc = 1;
}

if (fontFailures.length > 0) {
  console.error(`\n${fontFailures.join('\n')}\n`);
  rc = 1;
}

if (criticalFontFaces.length > 0) {
  console.error(
    `\n  UNE @font-face A ATTEINT LA FEUILLE CRITIQUE : ${criticalFontFaces.join(', ')} — les polices de story vivent` +
      ` avec le chunk qui les NOMME (src/styles/story-fonts.css, importe par lib/canvas/text-appearance.ts), jamais dans le socle (#6951)\n`,
  );
  rc = 1;
}

if (precachedFonts.length > 0) {
  console.error(
    `\n  LE SERVICE WORKER PRECACHE ${precachedFonts.length} POLICE(S) : ${precachedFonts.slice(0, 3).join(', ')}…` +
      ` — chaque visiteur les telechargerait A L'INSTALLATION, qu'il ouvre une story ou non.` +
      ` Les exclure par globIgnores (vite/pwa.ts), c'est ce qui rend leur cout CONDITIONNEL (#6951)\n`,
  );
  rc = 1;
}

if (audioPlayerLeaks.length > 0) {
  console.error(
    `\n  LE LECTEUR AUDIO A ATTEINT LA PREMIERE PEINTURE : le litteral "${AUDIO_PLAYER_LITERAL}" apparait dans ` +
      `${audioPlayerLeaks.join(', ')} (fichier CRITIQUE) au lieu du chunk de route (#5805)\n`,
  );
  rc = 1;
}

process.exit(rc);
