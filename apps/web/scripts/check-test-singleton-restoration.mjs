#!/usr/bin/env node
// Un fichier de témoins qui écrit un SINGLETON DE MODULE le rend (#23488,
// troisième et dernier volet de la famille d'#21718 et d'#21721).
//
// LE DÉFAUT QU'ELLE BORNE, ET POURQUOI LES DEUX CLIQUETS EXISTANTS NE LE VOIENT PAS
//
// `apps/web` est le SEUL projet du dépôt à tester sous `bun test`, qui partage
// **UN** processus entre tous les fichiers : un état posé et jamais rendu
// contamine tout ce qui s'exécute après lui. Deux cliquets ferment déjà deux
// tiers de la classe — `check-test-prototype-restoration.mjs` (#21718) et
// `check-test-global-restoration.mjs` (#21721) — et **aucun des deux ne pouvait
// voir les deux rouges de `dev` de la nuit du 2026-12-11 au 12** :
//
//   · #23475 — `document.documentElement.lang`. Le cliquet des globals ne lit
//     que les racines à profondeur UN (`window.X`, `document.X`) ; `lang` vit à
//     profondeur DEUX, sous `document.documentElement`. Mesuré alors :
//     **≥ 203 témoins dans 70 fichiers** lisent cette valeur.
//   · #23487, puis #23493 — `sessionStore.session.status`. Ce n'est NI un
//     prototype NI un global : c'est un magasin de MODULE, que les deux
//     cliquets ignorent par construction. Et sa fuite ne coûte pas seulement un
//     mauvais verdict de langue : `appQueryClient` s'abonne à `sessionStore` et
//     **vide tout le cache** à chaque changement d'identité
//     (`lib/api/query-client.ts`), donc une session laissée posée est un état
//     permanent pour tous les fichiers suivants.
//
// Les deux fois, le correctif a été d'ÉPINGLER la valeur dans le témoin fautif.
// Les deux fois, c'est juste pour CE témoin et ne garde rien pour les autres —
// ce que la troisième occurrence a prouvé en cassant un voisin.
//
// LA PROPRIÉTÉ GARDÉE, QUI NE NOMME NI LA LANGUE NI LA SESSION
//
//   > Un fichier de témoins qui ÉCRIT un état vivant dans un singleton partagé
//   > par tout le processus `bun test` le REND dans un hook de sortie du même
//   > fichier.
//
// Garder le LEAKER suffit à garder le LECTEUR : si chaque écrivain rend, aucun
// lecteur n'hérite de rien. C'est pourquoi ce cliquet n'a qu'un seul côté.
//
// CE QU'IL COMPTE COMME ÉCRITURE — trois formes, aucune table à périmer
//
//   1. `document.documentElement.lang = …` / `.dir = …` — le DOM profond,
//      singleton de processus sous happy-dom.
//   2. `<ident>Store.setState(…)` où `<ident>Store` est IMPORTÉ. Sous zustand,
//      `setState` est toujours une écriture : pas d'ambiguïté, pas d'oracle.
//      L'exigence d'import est ce qui distingue le magasin de module d'une
//      instance locale — `analytics-consent.test.ts` déclare son propre
//      `const sessionStore = createSessionStore(…)`, qui ne fuit nulle part.
//   3. `<ident>Store.getState().m(…)` **dont la valeur est JETÉE** (l'appel est
//      une instruction à lui seul). Un appel dont on ne lit pas le résultat est
//      là pour son EFFET ; un lecteur, on le lit (`expect(s.getState().n())`).
//      Ce discriminant est syntaxique, donc il n'a pas de liste de mutateurs à
//      tenir à jour — et il attrape `getState().establish()` /
//      `clearSession()` / `put()`, les trois formes les plus fréquentes.
//
// CE QU'IL NE COMPTE PAS, ET POURQUOI C'EST ASSUMÉ
//
// Une écriture passée par une fonction du fichier (`const asGuest = () =>
// sessionStore.setState(…)`) est bien vue — l'appel est dans le fichier. Mais
// une écriture faite par un HARNAIS importé ne l'est pas : le cliquet lit un
// fichier à la fois. Un faux NÉGATIF n'est qu'une dette tolérée de plus ; un
// faux POSITIF coûterait la créance du cliquet entier (#21718), donc le
// tranchage penche toujours du même côté.
//
// LES AUTRES VOIES D'ÉCRITURE ONT ÉTÉ CHERCHÉES, PAS SUPPOSÉES ABSENTES
//
// Une énumération de formes porte deux affirmations, et c'est la seconde — « ce
// sont les formes qui existent » — que personne ne vérifie (leçon 261). Mesuré
// sur la suite du 2026-12-12, aucune des trois voies de contournement
// plausibles n'est employée :
//
//   · `documentElement.setAttribute('lang' | 'dir', …)` — zéro. Le seul
//     `setAttribute('dir')` de la suite est posé sur un élément LOCAL
//     (`call-montage-moods.test.tsx`), qui ne traverse aucun fichier.
//   · `document.querySelector('html')` — zéro.
//   · un `setState` DÉSTRUCTURÉ (`const { setState } = unStore`) — zéro.
//
// Ce compte se REMESURE, il ne se cite pas : la première de ces voies employée
// par un lot neuf sort du cliquet en silence, et c'est elle qu'il faudra
// ajouter.
//
// LES SINGLETONS DÉJÀ RENDUS AU PRÉCHARGEMENT SONT EXEMPTS — ET LA TABLE SE VÉRIFIE
//
// `bunfig.toml` précharge des modules d'isolation qui rendent certains magasins
// dans un `afterEach` GLOBAL : exiger en plus un rendu par fichier serait un
// faux positif. Ces magasins sont donc nommés dans `RESTAURES_AU_PRELOAD`,
// **avec le module qui les rend** — et le cliquet vérifie que ce module est
// toujours préchargé. Si quelqu'un le retire de `bunfig.toml`, l'exemption
// tombe avec lui au lieu de survivre en silence à sa raison d'être.
//
// C'EST UN CLIQUET, PAS UNE INTERDICTION
//
// La population mesurée est de plusieurs centaines de sites : une interdiction
// sèche ferait rougir la moitié de la suite d'un coup. Les manquements encore
// tolérés sont donc NOMMÉS par fichier dans `TOLERES`, avec leur compte —
// l'idiome des autres cliquets du dépôt, plus fort qu'un plafond global : un
// manquement NEUF ne peut pas se cacher derrière la réparation d'un autre.
// `TOLERES` ne fait que DÉCROÎTRE ; `ZERO_ABSOLU` nomme les cibles qui n'y ont
// droit à aucune ligne, quel que soit le fichier.
//
// --self-test : un monde synthétique prouve chaque forme, puis le verdict.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'src';
const TEST_RE = /\.test\.tsx?$/;

const requireFromWeb = createRequire(join(WEB_ROOT, 'package.json'));
const loadTypeScript = () => requireFromWeb('typescript');

// Les propriétés du DOM PROFOND que le cliquet des globals ne peut pas voir :
// leur racine (`document.documentElement`) n'est pas un identifiant.
const DOM_PROFOND = new Set(['lang', 'dir']);

// Les suffixes qui désignent un magasin de module. `Ledger` en est un :
// `endToEndRegimeLedger` est un magasin zustand sous un autre nom.
const SUFFIXES_MAGASIN = /(?:Store|Ledger)$/;

const HOOKS_DE_SORTIE = new Set(['afterEach', 'afterAll']);

// Le module qui IMPLÉMENTE une isolation partagée, et son témoin, qui doit
// pouvoir ÉCRIRE la forme fautive pour prouver qu'il la ferme.
const SANCTIONNES = new Set([
  'src/test-support/presence-isolation.test.ts',
  'src/test-support/global-patch.test.ts',
]);

/**
 * Les magasins rendus par un `afterEach` GLOBAL d'un module préchargé. La
 * valeur est le module qui le rend ; `verifierPreload` exige qu'il figure
 * toujours dans le `preload` de `bunfig.toml`.
 */
const RESTAURES_AU_PRELOAD = new Map([
  ['presenceStore', 'src/test-support/presence-isolation.ts'],
  ['endToEndRegimeLedger', 'src/test-support/end-to-end-regime-isolation.ts'],
]);

/**
 * Les helpers d'isolation qu'un fichier APPELLE pour rendre une cible, et la ou
 * les cibles que chacun rend. `verifierHelpers` exige que le module nommé écrive
 * bien ces cibles dans un hook de sortie : l'exemption ne survit pas à sa raison
 * d'être, comme celle de `RESTAURES_AU_PRELOAD`.
 *
 * Ces modules ne sont PAS préchargés, et c'est voulu — un fichier demande
 * l'isolation, elle ne lui est pas imposée (#23475, #21431).
 */
const HELPERS_DE_RENDU = new Map([
  ['isolateSessionStore', { module: 'src/test-support/session-isolation.ts', cibles: ['sessionStore'] }],
  [
    'isolateInterfaceLanguage',
    {
      module: 'src/test-support/interface-language-isolation.ts',
      cibles: ['documentElement.lang', 'documentElement.dir'],
    },
  ],
]);

/** Les cibles dont la fuite coûte le plus : aucune ligne tolérée, nulle part. */
const ZERO_ABSOLU = new Set(['sessionStore', 'documentElement.lang', 'documentElement.dir']);

/** Déplie ce que TypeScript pose AUTOUR d'une expression sans la changer. */
const deplier = (ts, node) => {
  let courant = node;
  while (
    courant &&
    (ts.isParenthesizedExpression(courant) ||
      ts.isAsExpression(courant) ||
      ts.isTypeAssertionExpression?.(courant) ||
      ts.isNonNullExpression(courant) ||
      ts.isSatisfiesExpression?.(courant))
  ) {
    courant = courant.expression;
  }
  return courant;
};

/** Les identifiants que ce fichier IMPORTE — la preuve qu'un magasin est de MODULE. */
export const collectImportes = (ts, ast) => {
  const importes = new Set();
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const clause = statement.importClause;
    if (clause.name) importes.add(clause.name.text);
    const bindings = clause.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) importes.add(bindings.name.text);
    else for (const element of bindings.elements) importes.add(element.name.text);
  }
  return importes;
};

const AFFECTE = new Set(['EqualsToken', 'QuestionQuestionEqualsToken', 'BarBarEqualsToken']);

const estAffectation = (ts, node) =>
  ts.isBinaryExpression(node) && [...AFFECTE].some((nom) => node.operatorToken.kind === ts.SyntaxKind[nom]);

const PORTEURS_DU_DOCUMENT = new Set(['globalThis', 'window', 'self']);

/** `document`, ou `globalThis.document` / `window.document` / `self.document`. */
const estDocument = (ts, nodeBrut) => {
  const node = deplier(ts, nodeBrut);
  if (!node) return false;
  if (ts.isIdentifier(node)) return node.text === 'document';
  if (!ts.isPropertyAccessExpression(node) || node.name.text !== 'document') return false;
  const porteur = deplier(ts, node.expression);
  return Boolean(porteur) && ts.isIdentifier(porteur) && PORTEURS_DU_DOCUMENT.has(porteur.text);
};

/** `<document>.documentElement`, sous toutes ses formes et avec `?.`. */
const estDocumentElement = (ts, nodeBrut) => {
  const node = deplier(ts, nodeBrut);
  return Boolean(node) && ts.isPropertyAccessExpression(node) && node.name.text === 'documentElement' && estDocument(ts, node.expression);
};

/**
 * Les noms LOCAUX qui portent `documentElement` — `const racine =
 * globalThis.document?.documentElement`.
 *
 * Sans ce relevé, il suffisait d'un alias pour sortir du cliquet, et ce n'était
 * pas une hypothèse : le helper `interface-language-isolation.ts` de ce lot
 * MÊME a dû passer par un alias pour lire le DOM par `globalThis` (une fenêtre
 * happy-dom désenregistrée fait lever un `document` nu), et le cliquet a
 * aussitôt déclaré qu'il ne rendait plus rien. Il avait raison de le refuser, et
 * c'est ce refus qui a montré le trou.
 */
export const collectAliasDocumentElement = (ts, ast) => {
  const alias = new Set();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
      if (estDocumentElement(ts, node.initializer)) alias.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return alias;
};

/** `document.documentElement.lang` → `documentElement.lang`, sinon `null`. */
const cibleDomProfond = (ts, nodeBrut, alias = new Set()) => {
  const node = deplier(ts, nodeBrut);
  if (!node || !ts.isPropertyAccessExpression(node)) return null;
  if (!DOM_PROFOND.has(node.name.text)) return null;
  const base = deplier(ts, node.expression);
  if (!base) return null;
  const porte = estDocumentElement(ts, base) || (ts.isIdentifier(base) && alias.has(base.text));
  return porte ? `documentElement.${node.name.text}` : null;
};

/** Le nom du magasin de module écrit par cet appel, ou `null`. */
const cibleMagasin = (ts, node, importes) => {
  if (!ts.isCallExpression(node)) return null;
  const appele = deplier(ts, node.expression);
  if (!appele || !ts.isPropertyAccessExpression(appele)) return null;

  const porteur = deplier(ts, appele.expression);
  if (!porteur) return null;

  // Forme 2 — `<ident>Store.setState(…)`.
  if (appele.name.text === 'setState' && ts.isIdentifier(porteur)) {
    const nom = porteur.text;
    return SUFFIXES_MAGASIN.test(nom) && importes.has(nom) ? nom : null;
  }

  // Forme 3 — `<ident>Store.getState().m(…)` dont la valeur est JETÉE.
  if (!ts.isCallExpression(porteur)) return null;
  const lecteur = deplier(ts, porteur.expression);
  if (!lecteur || !ts.isPropertyAccessExpression(lecteur) || lecteur.name.text !== 'getState') return null;
  const base = deplier(ts, lecteur.expression);
  if (!base || !ts.isIdentifier(base)) return null;
  const nom = base.text;
  if (!SUFFIXES_MAGASIN.test(nom) || !importes.has(nom)) return null;
  const parent = node.parent;
  // Une instruction à elle seule, ou le corps CONCIS d'une flèche
  // (`afterEach(() => store.getState().clear())`) : dans les deux cas,
  // personne ne lit la valeur — l'appel est là pour son effet.
  const jetee = parent !== undefined && (ts.isExpressionStatement(parent) || ts.isArrowFunction(parent));
  return jetee ? nom : null;
};

/** Le helper d'isolation appelé par ce nœud, s'il est IMPORTÉ par le fichier. */
const nomDuHelperAppele = (ts, node, importes) => {
  if (!ts.isCallExpression(node)) return null;
  const appele = deplier(ts, node.expression);
  if (!appele || !ts.isIdentifier(appele)) return null;
  const nom = appele.text;
  return HELPERS_DE_RENDU.has(nom) && importes.has(nom) ? nom : null;
};

/** Vrai si ce nœud vit dans le corps d'un `afterEach` / `afterAll` du fichier. */
const dansHookDeSortie = (ts, node) => {
  let courant = node.parent;
  while (courant) {
    if (ts.isCallExpression(courant)) {
      const appele = deplier(ts, courant.expression);
      if (appele && ts.isIdentifier(appele) && HOOKS_DE_SORTIE.has(appele.text)) return true;
    }
    courant = courant.parent;
  }
  return false;
};

/**
 * Relève, dans UN fichier, chaque site qui écrit un singleton partagé.
 *
 * `kind` : `pose` (hors hook de sortie) ou `rendu` (dans un hook de sortie).
 */
export const collectSingletonSites = (ts, source, fileName = 'x.test.tsx') => {
  const ast = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const importes = collectImportes(ts, ast);
  const aliasDom = collectAliasDocumentElement(ts, ast);
  const sites = [];

  const noter = (node, cible) => {
    const { line } = ast.getLineAndCharacterOfPosition(node.getStart(ast));
    sites.push({ cible, line: line + 1, kind: dansHookDeSortie(ts, node) ? 'rendu' : 'pose' });
  };

  const visit = (node) => {
    if (estAffectation(ts, node)) {
      const cible = cibleDomProfond(ts, node.left, aliasDom);
      if (cible) noter(node, cible);
    }
    const magasin = cibleMagasin(ts, node, importes);
    if (magasin) noter(node, magasin);
    const helper = nomDuHelperAppele(ts, node, importes);
    if (helper) {
      const { line } = ast.getLineAndCharacterOfPosition(node.getStart(ast));
      for (const cible of HELPERS_DE_RENDU.get(helper).cibles) {
        sites.push({ cible, line: line + 1, kind: 'rendu' });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return sites;
};

/**
 * Une cible écrite et jamais rendue est UN manquement, daté de sa première pose.
 *
 * POURQUOI UNE ÉCRITURE EN HOOK DE SORTIE COMPTE, SANS DEMANDER D'OÙ VIENT SA VALEUR
 *
 * Le cliquet des globals DOIT distinguer la restauration de la pose, les deux
 * s'écrivant `window.X = quelqueChose` : il relève donc les originaux SAUVÉS.
 * Ici, la mesure dit l'inverse — sur les **152** écritures en hook de sortie de
 * la suite du web, **151** rendent un LITTÉRAL de l'état par défaut du magasin
 * (`{ pending: null, … }`, `NO_EFFECTS`, `NO_LIVE_FRAME`, `{ session: { status:
 * 'anonymous' } }`) et **une seule** cite une capture. C'est l'idiome du dépôt,
 * et il est JUSTE : rendre le défaut du module remet le singleton dans l'état
 * où le fichier l'a trouvé. Exiger une capture accuserait 151 sites corrects —
 * et un faux positif coûte la créance du cliquet entier (#21718).
 *
 * Le faux négatif que cela laisse — un hook de sortie qui poserait une valeur
 * NON par défaut — est mesuré nul sur la cible la plus coûteuse : les 20 hooks
 * de sortie qui écrivent `sessionStore` rendent tous `anonymous`, `clearSession()`
 * ou une capture. La forme se vérifie donc à la relecture, pas au cliquet.
 */
export const verdict = (sites) => {
  const parCible = new Map();
  for (const site of sites) {
    const courant = parCible.get(site.cible) ?? { poses: [], rendus: 0 };
    if (site.kind === 'rendu') courant.rendus += 1;
    else courant.poses.push(site.line);
    parCible.set(site.cible, courant);
  }
  const manquements = [];
  for (const [cible, { poses, rendus }] of parCible) {
    if (poses.length === 0 || rendus > 0) continue;
    if (RESTAURES_AU_PRELOAD.has(cible)) continue;
    manquements.push({
      cible,
      line: Math.min(...poses),
      poses: poses.length,
      quoi: `${cible} écrit ${poses.length} fois, rendu dans aucun hook de sortie`,
      pourquoi:
        'Sous `bun test`, les fichiers partagent UN processus : cette valeur reste posée pour tous les fichiers suivants.',
    });
  }
  return manquements.sort((a, b) => a.line - b.line);
};

const listerFichiers = (absDir, relDir) =>
  readdirSync(absDir).flatMap((nom) => {
    const abs = join(absDir, nom);
    const rel = `${relDir}/${nom}`;
    if (statSync(abs).isDirectory()) return listerFichiers(abs, rel);
    return TEST_RE.test(nom) ? [rel] : [];
  });

export const measure = (ts, root = WEB_ROOT) =>
  listerFichiers(join(root, SRC), SRC).flatMap((rel) => {
    if (SANCTIONNES.has(rel)) return [];
    let source;
    try {
      source = readFileSync(join(root, rel), 'utf8');
    } catch {
      return [];
    }
    return verdict(collectSingletonSites(ts, source, rel)).map((m) => ({ ...m, file: rel }));
  });

/**
 * L'exemption de `RESTAURES_AU_PRELOAD` ne survit pas à sa raison d'être : le
 * module qui rend le magasin doit être PRÉCHARGÉ. Sans cette vérification, un
 * retrait de `bunfig.toml` laisserait une famille entière non gardée alors que
 * le cliquet continuerait d'afficher son vert.
 */
export const verifierPreload = (root = WEB_ROOT) => {
  let bunfig;
  try {
    bunfig = readFileSync(join(root, 'bunfig.toml'), 'utf8');
  } catch {
    return [...RESTAURES_AU_PRELOAD.values()].map((module) => `${module} — \`bunfig.toml\` illisible`);
  }
  return [...RESTAURES_AU_PRELOAD.entries()]
    .filter(([, module]) => !bunfig.includes(module.replace(/^src\//, './src/')) && !bunfig.includes(module))
    .map(([magasin, module]) => `${magasin} est exempté par ${module}, qui n'est PLUS préchargé`);
};

/**
 * Un helper de `HELPERS_DE_RENDU` doit ÉCRIRE ses cibles dans un hook de sortie.
 * Sans cette vérification, vider le corps du helper laisserait une famille
 * entière non gardée alors que le cliquet continuerait d'afficher son vert —
 * le symétrique exact de la panne qu'il ferme.
 */
export const verifierHelpers = (ts, root = WEB_ROOT) =>
  [...HELPERS_DE_RENDU.entries()].flatMap(([nom, { module, cibles }]) => {
    let source;
    try {
      source = readFileSync(join(root, module), 'utf8');
    } catch {
      return [`${nom} — ${module} est illisible`];
    }
    const rendus = new Set(
      collectSingletonSites(ts, source, module)
        .filter((site) => site.kind === 'rendu')
        .map((site) => site.cible),
    );
    return cibles.filter((cible) => !rendus.has(cible)).map((cible) => `${nom} ne rend plus ${cible} dans ${module}`);
  });

const REMEDE = [
  '',
  '  L’écriture d’un singleton de module par un fichier de témoins se rend dans un hook de',
  '  sortie du MÊME fichier — au BORD du fichier, jamais dans le corps d’un témoin :',
  '',
  '    const avant = sessionStore.getState().session;',
  '    beforeAll(() => sessionStore.setState({ session: MIEN }));',
  '    afterAll(() => sessionStore.setState({ session: avant }));',
  '',
  '    const langueAvant = document.documentElement.lang;',
  '    afterAll(() => { document.documentElement.lang = langueAvant; });',
  '',
  '  Un `afterEach` GLOBAL dans un module préchargé est l’autre forme — elle rend la',
  '  famille entière, mais elle RETIRE la valeur aux fichiers qui la posent dans un hook',
  '  d’installation et la relisent dans leurs corps (#21431, #23475). Ne l’ajouter qu’après',
  '  avoir mesuré ce chevauchement, et l’inscrire dans `RESTAURES_AU_PRELOAD`.',
  '',
].join('\n');

/**
 * LE CLIQUET. Les manquements encore tolérés, par fichier, mesurés sur la tête
 * de `dev` du 2026-12-12 : **47 dans 41 fichiers**, après que les trois cibles de `ZERO_ABSOLU`
 * (`sessionStore`, `documentElement.lang`, `documentElement.dir`) ont été portées
 * à zéro par les 36 fichiers que ce lot a équipés d'un helper d'isolation. Le
 * solde de cette table est **#23497** — quatre de ces magasins portent de
 * l'état de messagerie temps réel (`typingStore`, `outboxStore`,
 * `conversationStore`, `reactionStore`), la famille même dont la fuite a coûté
 * 1 367 rouges en cascade pour `presenceStore` (#21424). Cette table ne fait que DÉCROÎTRE —
 * un fichier qui en répare descend son nombre ou quitte la liste, et le cliquet
 * refuse les deux sens de l'écart, pour que la réparation d'un fichier ne puisse
 * jamais couvrir le manquement neuf d'un autre.
 *
 * Les cibles de `ZERO_ABSOLU` n'y ont AUCUNE ligne, quel que soit le fichier.
 */
const TOLERES = new Map([
  ['src/components/bubble.test.tsx', 1],
  ['src/components/call-back-prompt-layer.test.tsx', 1],
  ['src/components/call-camera-actions.test.tsx', 1],
  ['src/components/call-camera-off.test.tsx', 1],
  ['src/components/call-captions-panel.test.tsx', 1],
  ['src/components/call-effects-bar-compact.test.tsx', 1],
  ['src/components/call-effects-bar-conformite.test.tsx', 1],
  ['src/components/call-effects-mode.test.tsx', 1],
  ['src/components/call-recording-layer.test.tsx', 2],
  ['src/components/call-screen-top-of-screen.test.tsx', 2],
  ['src/components/call-screen.test.tsx', 2],
  ['src/components/call-self-camera.test.tsx', 1],
  ['src/components/call-share-banner.test.tsx', 1],
  ['src/components/call-stage-duo.test.tsx', 1],
  ['src/components/conversation-details-sheet.test.tsx', 1],
  ['src/components/focal-row-elected.test.tsx', 1],
  ['src/components/focal-row.test.tsx', 1],
  ['src/components/lens-row-menu-more.test.tsx', 1],
  ['src/components/send-progress-pastille.test.tsx', 1],
  ['src/components/thread-write-lock.test.tsx', 1],
  ['src/components/top-band-hold.test.tsx', 3],
  ['src/lib/api/identity-scoped-stores.test.ts', 1],
  ['src/lib/api/live-cache-journal.test.ts', 1],
  ['src/lib/api/reactions.test.ts', 1],
  ['src/lib/api/realtime-apply.test.ts', 1],
  ['src/lib/api/realtime-message-hidden.test.ts', 1],
  ['src/lib/api/realtime-message-reactions.test.ts', 1],
  ['src/lib/api/socket-message-mutations-realtime.test.ts', 1],
  ['src/lib/api/story-viewed-store.test.ts', 1],
  ['src/lib/api/use-typists.test.tsx', 1],
  ['src/lib/calls/call-self-tile.test.ts', 1],
  ['src/lib/calls/shell-call-runtime.test.ts', 1],
  ['src/lib/calls/video-effects.test.ts', 1],
  ['src/lib/calls/voicemail-offer.test.ts', 1],
  ['src/lib/conversation-store.test.ts', 1],
  ['src/lib/notifications/in-app-banner.test.ts', 2],
  ['src/lib/view/row-actions-roles.test.ts', 1],
  ['src/lib/view/sync-pill-announcements.test.ts', 1],
  ['src/lib/view/use-message-menu-followups.test.tsx', 1],
  ['src/lib/view/use-send-discard.test.tsx', 1],
  ['src/lib/view/use-thread-typing.test.tsx', 1],
]);

const selfTest = (ts) => {
  const cas = [
    {
      nom: 'une pose de magasin importé, sans hook de sortie, est un manquement',
      source: `import { sessionStore } from '@/lib/api/session';\ntest('x', () => { sessionStore.setState({ session: MIEN }); });`,
      attendu: ['sessionStore'],
    },
    {
      nom: 'la même pose, rendue dans un afterAll, ne l’est pas',
      source: `import { sessionStore } from '@/lib/api/session';\nafterAll(() => sessionStore.setState({ session: { status: 'anonymous' } }));\ntest('x', () => { sessionStore.setState({ session: MIEN }); });`,
      attendu: [],
    },
    {
      nom: 'un magasin LOCAL, non importé, ne fuit nulle part',
      source: `const sessionStore = createSessionStore({});\ntest('x', () => { sessionStore.setState({ session: MIEN }); });`,
      attendu: [],
    },
    {
      nom: 'un mutateur sur getState() dont la valeur est JETÉE est une écriture',
      source: `import { typingStore } from '@/lib/api/typing';\ntest('x', () => { typingStore.getState().start('u'); });`,
      attendu: ['typingStore'],
    },
    {
      nom: 'un appel sur getState() dont la valeur est LUE n’en est pas une',
      source: `import { typingStore } from '@/lib/api/typing';\ntest('x', () => { expect(typingStore.getState().peersOf('c')).toEqual([]); });`,
      attendu: [],
    },
    {
      nom: 'documentElement.lang posé et jamais rendu est un manquement',
      source: `test('x', () => { document.documentElement.lang = 'de'; });`,
      attendu: ['documentElement.lang'],
    },
    {
      nom: 'documentElement.lang rendu dans un afterEach ne l’est pas',
      source: `afterEach(() => { document.documentElement.lang = 'fr'; });\ntest('x', () => { document.documentElement.lang = 'de'; });`,
      attendu: [],
    },
    {
      nom: 'documentElement.dir est de la même famille',
      source: `test('x', () => { document.documentElement.dir = 'rtl'; });`,
      attendu: ['documentElement.dir'],
    },
    {
      nom: 'un rendu dans beforeEach ne compte PAS — la dernière valeur fuit au fichier suivant',
      source: `import { callStore } from '@/lib/calls/call-store';\nbeforeEach(() => callStore.setState({ call: null }));\ntest('x', () => { callStore.setState({ call: UN }); });`,
      attendu: ['callStore'],
    },
    {
      nom: 'un magasin rendu par un module PRÉCHARGÉ est exempt',
      source: `import { presenceStore } from '@/lib/api/presence-store';\ntest('x', () => { presenceStore.getState().put('u', true); });`,
      attendu: [],
    },
    {
      nom: 'une écriture via une flèche nommée du fichier est vue',
      source: `import { sessionStore } from '@/lib/api/session';\nconst asGuest = () => sessionStore.setState({ session: INVITE });\ntest('x', () => { asGuest(); });`,
      attendu: ['sessionStore'],
    },
    {
      nom: 'un alias de documentElement ne sort pas du cliquet',
      source: `test('x', () => { const racine = globalThis.document?.documentElement; racine.lang = 'de'; });`,
      attendu: ['documentElement.lang'],
    },
    {
      nom: 'le même alias, rendu dans un afterAll, ne manque de rien',
      source: `afterAll(() => { const racine = globalThis.document?.documentElement; racine.lang = 'fr'; });\ntest('x', () => { document.documentElement.lang = 'de'; });`,
      attendu: [],
    },
    {
      nom: 'un appel à isolateSessionStore rend la session, où qu’il soit dans le fichier',
      source: `import { sessionStore } from '@/lib/api/session';\nimport { isolateSessionStore } from '@/test-support/session-isolation';\nisolateSessionStore();\ntest('x', () => { sessionStore.setState({ session: MIEN }); });`,
      attendu: [],
    },
    {
      nom: 'le même helper NON importé ne rend rien — c’est un homonyme local',
      source: `import { sessionStore } from '@/lib/api/session';\nconst isolateSessionStore = () => {};\nisolateSessionStore();\ntest('x', () => { sessionStore.setState({ session: MIEN }); });`,
      attendu: ['sessionStore'],
    },
    {
      nom: 'isolateInterfaceLanguage rend la langue ET la direction',
      source: `import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';\nisolateInterfaceLanguage();\ntest('x', () => { document.documentElement.lang = 'de'; document.documentElement.dir = 'rtl'; });`,
      attendu: [],
    },
    {
      nom: 'un identifiant qui ne finit ni par Store ni par Ledger n’est pas un magasin',
      source: `import { helper } from '@/lib/x';\ntest('x', () => { helper.setState({ a: 1 }); });`,
      attendu: [],
    },
  ];

  let rouges = 0;
  for (const { nom, source, attendu } of cas) {
    const obtenu = verdict(collectSingletonSites(ts, source, 'synthetique.test.tsx')).map((m) => m.cible);
    const ok = obtenu.length === attendu.length && attendu.every((c) => obtenu.includes(c));
    console.log(`  ${ok ? '✓' : '✗'} ${nom}${ok ? '' : ` — attendu [${attendu}], obtenu [${obtenu}]`}`);
    if (!ok) rouges += 1;
  }

  const preload = verifierPreload();
  const okPreload = preload.length === 0;
  console.log(`  ${okPreload ? '✓' : '✗'} chaque exemption de RESTAURES_AU_PRELOAD est encore préchargée${okPreload ? '' : ` — ${preload.join(' · ')}`}`);
  if (!okPreload) rouges += 1;

  const helpers = verifierHelpers(ts);
  const okHelpers = helpers.length === 0;
  console.log(`  ${okHelpers ? '✓' : '✗'} chaque helper de HELPERS_DE_RENDU rend encore ses cibles${okHelpers ? '' : ` — ${helpers.join(' · ')}`}`);
  if (!okHelpers) rouges += 1;

  console.log(`\n  ${cas.length + 2} invariant(s), ${rouges} rouge(s).`);
  return rouges === 0 ? 0 : 1;
};

const main = (ts) => {
  const ecarts = [...verifierPreload(), ...verifierHelpers(ts)];
  if (ecarts.length > 0) {
    console.error('\n  Une exemption de ce cliquet a perdu sa raison d’être :\n');
    for (const e of ecarts) console.error(`    · ${e}`);
    console.error('\n  Soit le module rend de nouveau la cible — en revenant dans le `preload` de');
    console.error('  `bunfig.toml`, ou en réécrivant le corps de son helper —, soit la cible quitte sa');
    console.error('  table et ses écrivains rendent chez eux.\n');
    return 1;
  }

  const manquements = measure(ts);
  const interdits = manquements.filter((m) => ZERO_ABSOLU.has(m.cible));
  const parFichier = new Map();
  for (const m of manquements) parFichier.set(m.file, [...(parFichier.get(m.file) ?? []), m]);

  const neufs = [];
  const reparations = [];
  for (const [fichier, liste] of parFichier) {
    const tolere = TOLERES.get(fichier) ?? 0;
    if (liste.length > tolere) neufs.push({ fichier, tolere, liste });
  }
  for (const [fichier, tolere] of TOLERES) {
    const compte = parFichier.get(fichier)?.length ?? 0;
    if (compte < tolere) reparations.push({ fichier, tolere, compte });
  }

  if (interdits.length > 0) {
    console.error(
      `\n  ${interdits.length} écriture(s) non rendue(s) dans les cibles à ZÉRO ABSOLU` +
        ` (${[...ZERO_ABSOLU].join(', ')}) — leur fuite est un état PERMANENT pour tous les fichiers suivants :\n`,
    );
    for (const m of interdits) console.error(`    · ${m.file}:${m.line} — ${m.quoi}\n      ${m.pourquoi}`);
    console.error(REMEDE);
    return 1;
  }

  if (neufs.length > 0) {
    const total = neufs.reduce((n, x) => n + x.liste.length - x.tolere, 0);
    console.error(
      `\n  ${total} écriture(s) de singleton non rendue(s) de PLUS que ce que le cliquet tolère, dans ${neufs.length} fichier(s) :\n`,
    );
    for (const { fichier, tolere, liste } of neufs) {
      console.error(`    ${fichier} — ${liste.length} manquement(s), ${tolere} toléré(s)`);
      for (const m of liste) console.error(`      · ligne ${m.line} — ${m.quoi}\n        ${m.pourquoi}`);
    }
    console.error(REMEDE);
    console.error('  Le cliquet ne REMONTE jamais : ces écritures se rendent, elles ne s’ajoutent pas à `TOLERES`.\n');
    return 1;
  }

  if (reparations.length > 0) {
    console.error(`\n  ${reparations.length} fichier(s) ont été RÉPARÉS : le cliquet doit descendre d'autant.\n`);
    console.error('  Remplacer dans `TOLERES` (scripts/check-test-singleton-restoration.mjs) :\n');
    for (const { fichier, tolere, compte } of reparations) {
      console.error(compte === 0 ? `    — retirer  ['${fichier}', ${tolere}],` : `    ['${fichier}', ${compte}],   // était ${tolere}`);
    }
    console.error('\n  C’est ce qui fait de cette table un CLIQUET et non une liste d’exceptions : sans la');
    console.error('  descente, la place libérée accueillerait en silence le manquement d’un autre lot.\n');
    return 1;
  }

  console.log(
    `  ${manquements.length} fuite(s) de singleton de module dans les fichiers de témoins du web — une par cible laissée` +
      ` écrite —, toutes au cliquet (0 dans ${[...ZERO_ABSOLU].join(', ')}).`,
  );
  return 0;
};

// Ce fichier est à la fois un SCRIPT (la CI l'invoque) et un MODULE (son
// self-test et les sondes importent `collectSingletonSites` / `verdict`).
const estPointDEntree = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (estPointDEntree) {
  const ts = loadTypeScript();
  process.exit(process.argv.includes('--self-test') ? selfTest(ts) : main(ts));
}
