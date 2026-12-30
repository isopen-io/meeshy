#!/usr/bin/env node
// Un fichier de témoins qui pose un GLOBAL le rend (#21721, suite d'#21718).
//
// LE DÉFAUT QU'ELLE BORNE
//
// `apps/web` est le SEUL projet du dépôt à tester sous `bun test`, qui partage
// **UN** processus entre tous les fichiers : un global posé et jamais rendu
// contamine tout ce qui s'exécute après lui. C'est le mécanisme EXACT des 200
// rouges du 2026-12-04 (#21658) — dont 199 dans la famille
// `requestAnimationFrame` — à ceci près qu'#21718 n'a fermé que sa moitié
// PROTOTYPE. Mesuré sur la tête de `dev` du 2026-12-05 : 375 poses de globals
// dans 150 fichiers, soit 128 FUITES — une par clé qu'un fichier laisse posée.
//
// POURQUOI CE CLIQUET NE RESSEMBLE PAS À CELUI DES PROTOTYPES
//
// Celui des prototypes doit MESURER l'appartenance, parce qu'un
// `HTMLElement.prototype.animate = original` fabrique une ombre INVISIBLE : il
// y a plusieurs objets dans la chaîne, et l'un masque l'autre. **Un global n'a
// pas de chaîne qui compte** — il y a UN `window`, UN `globalThis`. Mesuré sur
// une fenêtre happy-dom de la version de la suite, et c'est ce qui autorise la
// simplification :
//
//   · `matchMedia`, `fetch`, `requestAnimationFrame`, `cancelAnimationFrame` —
//     les quatre familles dont la fuite coûte le plus — sont toutes PROPRES et
//     configurables, donc la forme « ombre » ne s'y pose pas ;
//   · `navigator` et `localStorage` sont des accesseurs SANS mutateur : une
//     affectation y LÈVE, donc elle est bruyante, jamais silencieuse ;
//   · ce qui reste, et qui est silencieux, c'est de ne PAS RENDRE.
//
// Ce cliquet est donc sans oracle : il ne demande pas « cette propriété
// existe-t-elle ? » mais « cette pose est-elle défaite ? ». Une table figée ne
// peut pas s'y périmer, puisqu'il n'y en a aucune.
//
// LES QUATRE FORMES REFUSÉES
//
//   1. NON-RENDU — la pose n'a aucune contrepartie dans le fichier : ni
//      `delete`, ni `Reflect.deleteProperty`, ni capture de descripteur, ni
//      réaffectation, ni helper. Le faux reste posé pour tout le run.
//   2. ABSENCE-IGNORÉE — la restauration est gardée par `if (avant !==
//      undefined)` sans `else` qui retire. **La branche « il n'y en avait pas »
//      est un `delete`, jamais un saut** : l'auteur a écrit la garde parce qu'il
//      croyait l'absence possible, et c'est précisément dans ce cas que son
//      code ne rend RIEN. La forme se juge sur ce que l'auteur a écrit, pas sur
//      ce que la propriété vaut aujourd'hui.
//   3. ACCESSEUR-SANS-MUTATEUR — un `get()` sans `set` rend la propriété en
//      LECTURE SEULE pour tout le processus ; les modules étant en mode strict,
//      une affectation y LÈVE chez les fichiers suivants (195 rouges à elle
//      seule en #21658).
//   4. RENDRE-JETÉ — le `rendre` que le helper donne est jeté : rien ne rendra
//      ce global, et l'appel se lit comme un appel correct.
//
// C'EST UN CLIQUET, PAS UNE INTERDICTION
//
// La population est six fois celle d'#21718 : une interdiction sèche ferait
// rougir une centaine de fichiers d'un coup. Les manquements encore tolérés
// sont donc NOMMÉS par fichier dans `TOLERES`, avec leur compte — l'idiome des
// autres cliquets du dépôt, et il est plus fort qu'un plafond global : un
// manquement NEUF ne peut pas se cacher derrière la réparation d'un autre.
// `TOLERES` ne fait que DÉCROÎTRE ; `ZERO_ABSOLU` nomme les familles qui n'y
// ont droit à aucune ligne, quel que soit le fichier.
//
// --self-test : un monde synthétique prouve chaque forme, puis le verdict.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from './lib/entry-point.mjs';

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'src';
const TEST_RE = /\.test\.tsx?$/;

const requireFromWeb = createRequire(join(WEB_ROOT, 'package.json'));
const loadTypeScript = () => requireFromWeb('typescript');

// Les objets PARTAGÉS par tout le processus `bun test`. `window.location.href`
// n'en est pas : sa racine est `window.location`, pas un identifiant.
const RACINES = new Set(['window', 'globalThis', 'self', 'document', 'navigator', 'URL']);

// `window`, `globalThis` et `self` sont LE MÊME OBJET — mesuré sous
// `GlobalRegistrator.register()`, la seule façon dont un témoin du web obtient
// un `window` : les trois identités sont vraies et une pose sur l'un se lit sur
// les autres. Sans cette normalisation, `scene-player-stall.test.tsx` était
// accusé de ne pas rendre `globalThis.requestAnimationFrame` alors qu'il le rend
// — par `window.requestAnimationFrame`. Un faux positif sur un fichier juste
// coûte la créance du cliquet entier (#21718).
const canonique = (nom) => (nom === 'window' || nom === 'self' ? 'globalThis' : nom);

// Le module qui IMPLÉMENTE le pas-de-deux, et son témoin, qui doit pouvoir
// ÉCRIRE la forme fautive pour prouver qu'il la ferme.
const SANCTIONNES = new Set(['src/test-support/global-patch.ts', 'src/test-support/global-patch.test.ts']);

// Les familles dont la fuite coûte le plus (#21721, critère de fin) : aucune
// ligne tolérée, dans aucun fichier.
const ZERO_ABSOLU = new Set(['matchMedia', 'fetch', 'requestAnimationFrame', 'cancelAnimationFrame']);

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

/**
 * Rend le nom de la racine globale d'une expression, ou `null`.
 *
 * `window` → `window` · `globalThis.window` → `window` · un alias local relevé
 * → sa racine · tout le reste → `null`.
 */
export const racineGlobale = (ts, nodeBrut, alias = new Map()) => {
  const node = deplier(ts, nodeBrut);
  if (!node) return null;
  if (ts.isIdentifier(node)) {
    if (RACINES.has(node.text)) return canonique(node.text);
    return alias.get(node.text) ?? null;
  }
  if (!ts.isPropertyAccessExpression(node)) return null;
  const base = deplier(ts, node.expression);
  if (!base || !ts.isIdentifier(base)) return null;
  const parent = RACINES.has(base.text) ? base.text : (alias.get(base.text) ?? null);
  if (parent === null) return null;
  return RACINES.has(node.name.text) ? canonique(node.name.text) : null;
};

/** `const w = window;` / `const w = globalThis;` — la forme de la leçon d'#21718. */
export const collectAliasGlobaux = (ts, ast) => {
  const alias = new Map();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
      const racine = racineGlobale(ts, node.initializer, alias);
      if (racine) alias.set(node.name.text, racine);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return alias;
};

/**
 * Les noms qui portent un original SAUVÉ depuis un global — `const avant =
 * window.matchMedia`, ou `avant = globalThis.fetch` dans un `beforeEach`.
 *
 * C'est ce relevé qui distingue une RESTAURATION d'une POSE, les deux s'écrivant
 * `window.X = quelqueChose`. Sans lui, `const faux = () => {}; window.matchMedia
 * = faux` se lisait comme une restauration : un faux négatif, et sur la famille
 * même que le critère de fin veut à zéro.
 *
 * Le réceptacle n'est pas forcément un NOM. `ephemeral-combustion.test.tsx`
 * garde l'original dans un champ (`held.matchMedia ??= window.matchMedia`) ; ne
 * lire que les noms l'accusait de deux `non-rendu` au lieu du seul manquement
 * qu'il commet. Les trois opérateurs qui écrivent un réceptacle sont donc lus :
 * `=`, `??=` et `||=`.
 */
const AFFECTE = new Set(['EqualsToken', 'QuestionQuestionEqualsToken', 'BarBarEqualsToken']);

const estAffectation = (ts, node) =>
  ts.isBinaryExpression(node) &&
  [...AFFECTE].some((nom) => node.operatorToken.kind === ts.SyntaxKind[nom]);

export const collectOriginauxSauves = (ts, ast, alias = new Map()) => {
  const sauves = new Map();
  const noter = (receptacle, expression) => {
    const lu = deplier(ts, expression);
    if (!lu || !ts.isPropertyAccessExpression(lu)) return;
    const racine = racineGlobale(ts, lu.expression, alias);
    if (racine) sauves.set(receptacle, `${racine}.${lu.name.text}`);
  };
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
      noter(node.name.text, node.initializer);
    }
    if (estAffectation(ts, node)) {
      const gauche = deplier(ts, node.left);
      // Un réceptacle GLOBAL n'en est pas un : `window.X = window.Y` est une
      // pose, pas une mise de côté.
      if (gauche && !racineGlobale(ts, gauche.expression ?? gauche, alias)) {
        if (ts.isIdentifier(gauche) || ts.isPropertyAccessExpression(gauche)) noter(gauche.getText(), node.right);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return sauves;
};

const cleLitterale = (ts, node) => {
  if (!node) return null;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNoSubstitutionTemplateLiteral?.(node)) return node.text;
  return null;
};

const nomAppele = (ts, node) => {
  if (ts.isIdentifier(node)) return node.text;
  if (!ts.isPropertyAccessExpression(node)) return null;
  const base = ts.isIdentifier(node.expression) ? node.expression.text : null;
  return base ? `${base}.${node.name.text}` : null;
};

const DEFINE = new Set(['Object.defineProperty', 'Reflect.defineProperty']);
const CAPTURE = new Set(['Object.getOwnPropertyDescriptor', 'Reflect.getOwnPropertyDescriptor']);
const RETRAIT = new Set(['Reflect.deleteProperty']);
const HELPERS = new Set(['patchGlobal', 'stubGlobal', 'patchGlobals', 'stubGlobalOn', 'patchPrototype', 'stubPrototype']);

const accesseursDuDescripteur = (ts, node) => {
  if (!node || !ts.isObjectLiteralExpression(node)) return { lecteur: false, mutateur: false };
  let lecteur = false;
  let mutateur = false;
  for (const propriete of node.properties) {
    const nom =
      propriete.name && ts.isIdentifier(propriete.name) ? propriete.name.text : cleLitterale(ts, propriete.name);
    if (nom === 'get' || ts.isGetAccessorDeclaration(propriete)) lecteur = true;
    if (nom === 'set' || ts.isSetAccessorDeclaration(propriete)) mutateur = true;
  }
  return { lecteur, mutateur };
};

/**
 * Le `if` qui ENTOURE une restauration, et ce que sa branche `else` retire.
 *
 * Une restauration gardée par `if (avant !== undefined)` ne rend rien quand
 * `avant` EST `undefined` — et c'est le seul cas pour lequel la garde a été
 * écrite. On ne la compte donc comme rendue que si un `else` retire la
 * propriété.
 */
const gardeDAbsence = (ts, node, cle) => {
  let courant = node.parent;
  let branche = node;
  while (courant) {
    if (ts.isIfStatement(courant) && courant.elseStatement !== branche) {
      const texteElse = courant.elseStatement?.getText() ?? '';
      const retireDansElse = texteElse.includes('delete') || texteElse.includes('deleteProperty');
      return { gardee: true, retireDansElse: retireDansElse && texteElse.includes(cle) };
    }
    if (ts.isFunctionLike(courant)) return { gardee: false, retireDansElse: false };
    branche = courant;
    courant = courant.parent;
  }
  return { gardee: false, retireDansElse: false };
};

/**
 * Relève, dans UN fichier, chaque site qui touche un global partagé.
 *
 * `kind` : `pose` (affectation ou defineProperty), `rendu` (delete,
 * deleteProperty, capture de descripteur, réaffectation), `helper`.
 */
export const collectGlobalSites = (ts, source, fileName = 'x.test.tsx') => {
  const ast = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const alias = collectAliasGlobaux(ts, ast);
  const sauves = collectOriginauxSauves(ts, ast, alias);
  const sites = [];
  const ligneDe = (node) => ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;

  const cibleEtCle = (expression) => {
    const gauche = deplier(ts, expression);
    if (!gauche) return null;
    if (ts.isPropertyAccessExpression(gauche)) {
      const racine = racineGlobale(ts, gauche.expression, alias);
      return racine ? { racine, cle: gauche.name.text } : null;
    }
    if (ts.isElementAccessExpression(gauche)) {
      const racine = racineGlobale(ts, gauche.expression, alias);
      const cle = cleLitterale(ts, gauche.argumentExpression);
      return racine && cle ? { racine, cle } : null;
    }
    return null;
  };

  const visit = (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const trouve = cibleEtCle(node.left);
      if (trouve) {
        // RESTAURATION ou POSE ? Les deux s'écrivent `window.X = unNom`. Seule
        // la première écrit un nom qui a été SAUVÉ depuis cette MÊME clé.
        const droite = deplier(ts, node.right);
        const ecritUnNomSauve =
          droite !== null &&
          (ts.isIdentifier(droite) || ts.isPropertyAccessExpression(droite)) &&
          sauves.get(droite.getText()) === `${trouve.racine}.${trouve.cle}`;
        const garde = ecritUnNomSauve ? gardeDAbsence(ts, node, trouve.cle) : { gardee: false, retireDansElse: false };
        sites.push({
          kind: ecritUnNomSauve ? 'rendu' : 'pose',
          ...trouve,
          line: ligneDe(node),
          parAffectation: true,
          gardee: garde.gardee,
          retireDansElse: garde.retireDansElse,
        });
      }
    }

    if (ts.isDeleteExpression(node)) {
      const trouve = cibleEtCle(node.expression);
      if (trouve) sites.push({ kind: 'rendu', ...trouve, line: ligneDe(node) });
    }

    if (ts.isCallExpression(node)) {
      const appele = nomAppele(ts, node.expression);
      const racine = racineGlobale(ts, node.arguments[0], alias);
      const cle = cleLitterale(ts, node.arguments[1]);
      if (appele && racine && cle) {
        if (DEFINE.has(appele)) {
          const { lecteur, mutateur } = accesseursDuDescripteur(ts, node.arguments[2]);
          sites.push({ kind: 'pose', racine, cle, line: ligneDe(node), lecteur, mutateur });
        }
        if (CAPTURE.has(appele) || RETRAIT.has(appele)) sites.push({ kind: 'rendu', racine, cle, line: ligneDe(node) });
      }
      if (appele && HELPERS.has(appele)) {
        sites.push({
          kind: 'helper',
          racine: racine ?? appele,
          cle: cle ?? '…',
          line: ligneDe(node),
          resultatGarde: !ts.isExpressionStatement(node.parent),
          surUnGlobal: racine !== null,
        });
      }
      if (appele === 'Object.defineProperties' && racine && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
        for (const entree of node.arguments[1].properties) {
          const nom = entree.name && ts.isIdentifier(entree.name) ? entree.name.text : cleLitterale(ts, entree.name);
          if (!nom) continue;
          const valeur = ts.isPropertyAssignment(entree) ? entree.initializer : null;
          const { lecteur, mutateur } = accesseursDuDescripteur(ts, valeur);
          sites.push({ kind: 'pose', racine, cle: nom, line: ligneDe(entree), lecteur, mutateur });
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(ast);
  return sites;
};

/** Rend les manquements d'UN fichier. */
export const verdict = (sites) => {
  const manquements = [];
  const dejaDit = new Set();
  const rendus = new Map();
  for (const site of sites) {
    if (site.kind !== 'rendu') continue;
    const cle = `${site.racine}.${site.cle}`;
    const dejaFranc = rendus.get(cle)?.franc === true;
    rendus.set(cle, { franc: dejaFranc || !site.gardee || site.retireDansElse, site });
  }
  for (const site of sites) {
    if (site.kind === 'helper' && site.surUnGlobal) {
      const cle = `${site.racine}.${site.cle}`;
      if (!rendus.has(cle)) rendus.set(cle, { franc: true, site });
    }
  }

  for (const site of sites) {
    if (site.kind === 'helper') {
      if (!site.resultatGarde && site.surUnGlobal) {
        manquements.push({
          regle: 'rendre-jete',
          line: site.line,
          cle: site.cle,
          quoi: `${site.racine}.${site.cle}`,
          pourquoi: 'le `rendre` que le helper donne est jeté : rien ne rendra ce global.',
        });
      }
      continue;
    }
    if (site.kind !== 'pose') continue;

    const cle = `${site.racine}.${site.cle}`;
    const rendu = rendus.get(cle);

    if (site.lecteur && !site.mutateur && !dejaDit.has(`accesseur/${cle}`)) {
      dejaDit.add(`accesseur/${cle}`);
      manquements.push({
        regle: 'accesseur-sans-mutateur',
        line: site.line,
        cle: site.cle,
        quoi: cle,
        pourquoi: `accesseur sans mutateur : en mode strict, toute affectation à \`${site.cle}\` LÈVE dans les fichiers suivants, ce qui casse leur rendu.`,
      });
    }

    if (rendu === undefined) {
      if (dejaDit.has(`non-rendu/${cle}`)) continue;
      dejaDit.add(`non-rendu/${cle}`);
      manquements.push({
        regle: 'non-rendu',
        line: site.line,
        cle: site.cle,
        quoi: cle,
        pourquoi: `rien ne défait cette pose dans le fichier : \`${site.cle}\` reste posée pour tout le reste du processus \`bun test\`.`,
      });
      continue;
    }

    // Une restauration gardée est UN manquement, même si trois poses en
    // dépendent : le défaut est à la ligne de la garde, et le compter par pose
    // gonflerait le cliquet sans nommer un site de plus à corriger. La même
    // raison vaut pour `non-rendu` (voir `dejaDit` ci-dessus) : ce cliquet compte
    // des FUITES — une par clé qui reste posée —, pas des lignes d'affectation.
    // Trois poses de `globalThis.fetch` dans un fichier qui n'en rend aucune ne
    // fuient qu'une fois, et se réparent d'un seul `rendre`.
    if (!rendu.franc && !dejaDit.has(`garde/${cle}`)) {
      dejaDit.add(`garde/${cle}`);
      manquements.push({
        regle: 'absence-ignoree',
        line: rendu.site.line,
        cle: site.cle,
        quoi: cle,
        pourquoi:
          `la restauration de \`${site.cle}\` est gardée par une condition sans \`else\` qui retire : quand il n'y avait RIEN` +
          " avant, la garde saute et le faux reste posé. La branche « il n'y en avait pas » est un `delete`, jamais un saut.",
      });
    }
  }

  return manquements;
};

const listerFichiers = (absDir, relDir) =>
  readdirSync(absDir).flatMap((nom) => {
    const abs = join(absDir, nom);
    const rel = `${relDir}/${nom}`;
    if (statSync(abs).isDirectory()) return nom === 'node_modules' ? [] : listerFichiers(abs, rel);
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
    return verdict(collectGlobalSites(ts, source, rel)).map((m) => ({ ...m, file: rel }));
  });

const REMEDE = [
  '',
  '  La pose d’un global par un fichier de témoins se rend par DESCRIPTEUR, et le pas-de-deux',
  '  est écrit UNE fois :',
  '',
  "    import { stubGlobal, stubGlobalOn } from '…/test-support/global-patch';",
  '',
  "    const rendre = stubGlobal(globalThis, 'fetch', fauxFetch);",
  "    const rendreImages = stubGlobalOn([window, globalThis], 'requestAnimationFrame', faux);",
  '    afterEach(() => { rendreImages(); rendre(); });',
  '',
  '  Il capture le descripteur d’origine, rend par `Object.defineProperty` s’il y en avait un',
  '  et par `Reflect.deleteProperty` s’il n’y en avait PAS. Écrire',
  '  `if (avant !== undefined) window.X = avant` ne rend RIEN quand `avant` était `undefined` :',
  '  c’est exactement le cas pour lequel la garde a été écrite (#21658, 199 rouges d’images).',
  '',
].join('\n');

/**
 * LE CLIQUET. Les manquements encore tolérés, par fichier, mesurés sur la tête
 * de `dev` du 2026-12-05 : **212 dans 89 fichiers**. Cette table ne fait que
 * DÉCROÎTRE — un fichier qui en répare descend son nombre ou quitte la liste, et
 * le cliquet refuse les deux sens de l'écart, pour que la réparation d'un
 * fichier ne puisse jamais couvrir le manquement neuf d'un autre.
 *
 * Les familles de `ZERO_ABSOLU` n'y ont AUCUNE ligne, quel que soit le fichier.
 */
const TOLERES = new Map([
  ['src/components/admin/form.test.tsx', 1],
  ['src/components/admin/kit-basics.test.tsx', 3],
  ['src/components/after-read-seen-probe.test.tsx', 2],
  ['src/components/app-update-banner.test.tsx', 2],
  ['src/components/call-rails.test.tsx', 2],
  ['src/components/call-screen-group-stage.test.tsx', 3],
  ['src/components/call-screen-top-of-screen.test.tsx', 2],
  ['src/components/call-screen.test.tsx', 4],
  ['src/components/call-self-camera.test.tsx', 1],
  ['src/components/call-self-zoom-step.test.tsx', 1],
  ['src/components/call-stage-duo.test.tsx', 2],
  ['src/components/comment-thread-menu.test.tsx', 1],
  ['src/components/comment-thread-unsent.test.tsx', 2],
  ['src/components/composer-sources-wiring.test.tsx', 1],
  ['src/components/composer-sticker-sheet.test.tsx', 1],
  ['src/components/conversation-appearance-sheet.test.tsx', 1],
  ['src/components/conversation-backdrop.test.tsx', 1],
  ['src/components/conversation-group-challenge-section.test.tsx', 2],
  ['src/components/conversation-media-hub.test.tsx', 2],
  ['src/components/conversation-stats-section.test.tsx', 2],
  ['src/components/frame-art.test.tsx', 3],
  ['src/components/game-missions.test.tsx', 2],
  ['src/components/game-photo-glory-canvas.test.tsx', 1],
  ['src/components/kit/meeshy-glass-pill.test.tsx', 2],
  ['src/components/kit/meeshy-stepper.test.tsx', 1],
  ['src/components/lottie-layer.test.tsx', 2],
  ['src/components/media-viewer-fullframe.test.tsx', 1],
  ['src/components/mood-page.test.tsx', 1],
  ['src/components/mood-peek-sheet.test.tsx', 1],
  ['src/components/reset-password-flow.test.tsx', 1],
  ['src/components/thread-guest-focus.test.tsx', 1],
  ['src/components/verify-email-flow.test.tsx', 1],
  ['src/components/video-tile.test.tsx', 2],
  ['src/components/viewer-video-fullscreen.test.tsx', 1],
  ['src/lib/api/client-message-id.test.ts', 1],
  ['src/lib/api/notifications-live.test.ts', 2],
  ['src/lib/api/notifications-read-on-arrival.test.ts', 2],
  ['src/lib/api/runtime-config.test.ts', 1],
  ['src/lib/calls/camera-effects.test.ts', 1],
  ['src/lib/calls/video-effects-frames.test.ts', 1],
  ['src/lib/calls/video-effects-host.test.ts', 2],
  ['src/lib/calls/video-effects-pipeline.test.ts', 2],
  ['src/lib/capture/screen-capture-reports.test.ts', 1],
  ['src/lib/feed/use-feed-autoplay.test.tsx', 1],
  ['src/lib/lens/scene.test.ts', 1],
  ['src/lib/notifications/blood-proximity.test.ts', 2],
  ['src/lib/shell-locale.test.ts', 1],
  ['src/lib/theme-preference.test.ts', 3],
  ['src/lib/view/haptics.test.ts', 1],
  ['src/lib/view/reading-telemetry.test.tsx', 2],
  ['src/lib/view/top-modal-host.test.tsx', 1],
  ['src/lib/view/use-after-read-consumption.test.tsx', 2],
  ['src/lib/view/use-app-badge-wiring.test.tsx', 3],
  ['src/lib/view/use-draft.test.tsx', 1],
  ['src/lib/view/use-load-more-sentinel.test.tsx', 1],
  ['src/lib/view/use-newer-messages.test.tsx', 1],
  ['src/lib/view/use-older-messages.test.tsx', 1],
  ['src/lib/view/use-out-of-view.test.tsx', 1],
  ['src/lib/view/use-read-tracking.test.tsx', 2],
  ['src/lib/view/use-story-hidden-tab-pause.test.tsx', 1],
  ['src/routes/admin-analytics.test.tsx', 1],
  ['src/routes/admin-broadcast.test.tsx', 1],
  ['src/routes/admin-community.test.tsx', 1],
  ['src/routes/admin-conversation-reading.test.tsx', 1],
  ['src/routes/admin-conversation.test.tsx', 1],
  ['src/routes/admin-dashboard-block.test.tsx', 1],
  ['src/routes/admin-invitation.test.tsx', 1],
  ['src/routes/admin-monitoring.test.tsx', 1],
  ['src/routes/admin-post.test.tsx', 1],
  ['src/routes/admin-report-gestures.test.tsx', 1],
  ['src/routes/admin-settings.test.tsx', 1],
  ['src/routes/admin-share-link.test.tsx', 1],
  ['src/routes/admin-tracking-link.test.tsx', 2],
  ['src/routes/admin-user-ban-sheet.test.tsx', 1],
  ['src/routes/chat-join.test.tsx', 1],
  ['src/routes/home.test.tsx', 1],
  ['src/routes/links-face-copy.test.tsx', 1],
  ['src/routes/magic-link.test.tsx', 1],
  ['src/routes/progression-game-actions.test.tsx', 1],
  ['src/routes/progression-guide.test.tsx', 1],
  ['src/routes/publication-opening.test.tsx', 1],
  ['src/routes/sounds-mine.test.tsx', 2],
  ['src/routes/split-frame-resize.test.tsx', 3],
  ['src/routes/stories-mine-screen.test.tsx', 2],
  ['src/routes/story-compose-camera-settings.test.tsx', 1],
  ['src/routes/story-compose-outbox.test.tsx', 1],
  ['src/routes/story-compose-pending.test.tsx', 1],
  ['src/routes/story-compose.test.tsx', 1],
  ['src/routes/user-profile.test.tsx', 1],
]);

const selfTest = (ts) => {
  const echecs = [];
  const verifier = (condition, message) => {
    if (!condition) echecs.push(message);
  };
  const regles = (source) =>
    verdict(collectGlobalSites(ts, source, 'x.test.tsx'))
      .map((m) => m.regle)
      .sort()
      .join(',');

  // 1. La forme JUSTE — par le helper, `rendre` gardé — ne rougit pas.
  verifier(regles("const rendre = stubGlobal(globalThis, 'fetch', faux);\nafterEach(rendre);") === '', 'la forme juste (helper, `rendre` gardé) ne doit rien rendre.');

  // 2. NON-RENDU : une pose sans aucune contrepartie.
  verifier(regles('window.matchMedia = faux;') === 'non-rendu', `une pose sans contrepartie doit rougir, obtenu « ${regles('window.matchMedia = faux;')} ».`);
  verifier(regles('globalThis.fetch = async () => new Response();') === 'non-rendu', 'une pose sur `globalThis` doit rougir.');
  verifier(regles("document.dir = 'rtl';") === 'non-rendu', 'une pose sur `document` doit rougir.');
  verifier(regles("window['matchMedia'] = faux;") === 'non-rendu', 'une pose en accès indexé doit rougir.');
  verifier(regles("Object.defineProperty(navigator, 'clipboard', { value: faux, configurable: true });") === 'non-rendu', 'un defineProperty sans capture doit rougir.');

  // 3. Une pose RENDUE, dans chacune des quatre formes de restauration.
  const parDelete = "window.matchMedia = faux;\ndelete window.matchMedia;";
  verifier(regles(parDelete) === '', `la restauration par delete doit suffire, obtenu « ${regles(parDelete)} ».`);
  const parReflect = "window.matchMedia = faux;\nReflect.deleteProperty(window, 'matchMedia');";
  verifier(regles(parReflect) === '', 'la restauration par `Reflect.deleteProperty` doit suffire.');
  const parCapture = "const avant = Object.getOwnPropertyDescriptor(globalThis, 'fetch');\nglobalThis.fetch = faux;";
  verifier(regles(parCapture) === '', 'la capture du descripteur doit compter comme une restauration.');
  const parNomSauve = "const avant = window.matchMedia;\nwindow.matchMedia = faux;\nwindow.matchMedia = avant;";
  verifier(regles(parNomSauve) === '', `la réaffectation d'un original sauvé doit compter, obtenu « ${regles(parNomSauve)} ».`);

  // 4. LE FAUX NÉGATIF QUI A FAIT RÉÉCRIRE LA RÈGLE : une affectation dont la
  //    droite est un nom NON sauvé est une POSE, pas une restauration.
  const nomNonSauve = "const faux = () => {};\nwindow.matchMedia = faux;";
  verifier(regles(nomNonSauve) === 'non-rendu', `un nom non sauvé est une pose, obtenu « ${regles(nomNonSauve)} ».`);

  // 5. ABSENCE-IGNORÉE : la garde sans `else` qui retire.
  const gardee = "const avant = window.matchMedia;\nwindow.matchMedia = faux;\nif (avant !== undefined) window.matchMedia = avant;";
  verifier(regles(gardee) === 'absence-ignoree', `la garde sans else doit rougir, obtenu « ${regles(gardee)} ».`);
  const gardeeAvecElse = "const avant = window.matchMedia;\nwindow.matchMedia = faux;\nif (avant !== undefined) window.matchMedia = avant;\nelse delete window.matchMedia;";
  verifier(regles(gardeeAvecElse) === '', `une garde dont l'else retire est correcte, obtenu « ${regles(gardeeAvecElse)} ».`);
  const gardeeDansBloc = "const avant = window.matchMedia;\nwindow.matchMedia = faux;\nif (avant !== undefined) { window.matchMedia = avant; }";
  verifier(regles(gardeeDansBloc) === 'absence-ignoree', 'la garde avec un bloc doit rougir aussi.');

  // 5 bis. Le réceptacle n'est pas forcément un NOM (`held.matchMedia ??= …`).
  const dansUnChamp = "held.matchMedia ??= window.matchMedia;\nwindow.matchMedia = faux;\nif (held.matchMedia !== undefined) window.matchMedia = held.matchMedia;";
  verifier(regles(dansUnChamp) === 'absence-ignoree', `un original gardé dans un champ doit donner UN absence-ignoree, obtenu « ${regles(dansUnChamp)} ».`);

  // 5 ter. Une garde est UN manquement, même si trois poses en dépendent.
  const troisPoses = "const avant = window.matchMedia;\nwindow.matchMedia = a;\nwindow.matchMedia = b;\nwindow.matchMedia = c;\nif (avant !== undefined) window.matchMedia = avant;";
  verifier(regles(troisPoses) === 'absence-ignoree', `trois poses sous une garde ne font qu'un manquement, obtenu « ${regles(troisPoses)} ».`);

  // 5 quater. Le cliquet compte des FUITES, pas des lignes : trois poses de la
  //            MÊME clé jamais rendue ne fuient qu'une fois.
  const troisPosesJamaisRendues = 'globalThis.fetch = a;\nglobalThis.fetch = b;\nglobalThis.fetch = c;';
  verifier(regles(troisPosesJamaisRendues) === 'non-rendu', `trois poses d'une clé jamais rendue = UNE fuite, obtenu « ${regles(troisPosesJamaisRendues)} ».`);
  const deuxClesDistinctes = 'globalThis.fetch = a;\nwindow.scrollTo = b;';
  verifier(regles(deuxClesDistinctes) === 'non-rendu,non-rendu', `deux clés distinctes = deux fuites, obtenu « ${regles(deuxClesDistinctes)} ».`);

  // 6. ACCESSEUR-SANS-MUTATEUR, distinct du non-rendu.
  const accesseur = "Object.defineProperty(document, 'hidden', { configurable: true, get() { return true; } });";
  verifier(regles(accesseur) === 'accesseur-sans-mutateur,non-rendu', `accesseur nu : obtenu « ${regles(accesseur)} ».`);
  const accesseurRendu = "const avant = Object.getOwnPropertyDescriptor(document, 'hidden');\nObject.defineProperty(document, 'hidden', { configurable: true, get() { return true; }, set() {} });";
  verifier(regles(accesseurRendu) === '', `accesseur capturé et muni d'un mutateur : rien attendu, obtenu « ${regles(accesseurRendu)} ».`);

  // 7. RENDRE-JETÉ.
  verifier(regles("stubGlobal(globalThis, 'fetch', faux);") === 'rendre-jete', `un \`rendre\` jeté doit rougir, obtenu « ${regles("stubGlobal(globalThis, 'fetch', faux);")} ».`);

  // 8. `window`, `globalThis` et `self` sont LE MÊME objet (mesuré) : une pose
  //    sur l'un se rend par l'autre. Sans cela, `scene-player-stall.test.tsx`
  //    était accusé à tort.
  const croise = "const avant = window.requestAnimationFrame;\nglobalThis.requestAnimationFrame = faux;\nwindow.requestAnimationFrame = avant;";
  verifier(regles(croise) === '', `une pose sur globalThis rendue par window ne doit pas rougir, obtenu « ${regles(croise)} ».`);
  const parSelf = "const avant = self.matchMedia;\nwindow.matchMedia = faux;\nself.matchMedia = avant;";
  verifier(regles(parSelf) === '', '`self` doit compter comme `window`.');

  // 9. L'ALIAS LOCAL.
  const parAlias = "const g = globalThis;\ng.fetch = faux;";
  verifier(regles(parAlias) === 'non-rendu', `un alias local doit être suivi, obtenu « ${regles(parAlias)} ».`);
  const aliasDAlias = "const a = window;\nconst b = a;\nb.matchMedia = faux;";
  verifier(regles(aliasDAlias) === 'non-rendu', "un alias d'alias doit être suivi.");

  // 10. Ce que TypeScript pose AUTOUR ne change pas le verdict.
  const asserte = "(globalThis as { fetch?: unknown }).fetch = faux;";
  verifier(regles(asserte) === 'non-rendu', `une pose derrière un \`as\` doit rougir, obtenu « ${regles(asserte)} ».`);
  const retraitAsserte = "globalThis.fetch = faux;\ndelete (globalThis as { fetch?: unknown }).fetch;";
  verifier(regles(retraitAsserte) === '', `un retrait derrière un \`as\` doit compter, obtenu « ${regles(retraitAsserte)} ».`);

  // 11. Ce qui n'est PAS un global partagé ne se lit pas.
  verifier(regles("const s = 'window.matchMedia = x';") === '', 'une chaîne qui contient la forme ne doit pas rougir.');
  verifier(regles("window.location.href = 'https://x';") === '', 'une pose sur `window.location` (pas une racine) ne doit pas rougir.');
  verifier(regles('objet.fetch = faux;') === '', 'une pose sur un objet quelconque ne doit pas rougir.');
  verifier(regles('const local = { fetch: faux };') === '', 'un littéral ne doit pas rougir.');

  // 12. Les familles à zéro absolu, et la table du cliquet.
  verifier(ZERO_ABSOLU.size === 4, `quatre familles à zéro absolu attendues, obtenu ${ZERO_ABSOLU.size}.`);
  verifier(SANCTIONNES.size === 2, `l'exemption porte sur DEUX fichiers, obtenu ${SANCTIONNES.size}.`);
  verifier(TOLERES.size > 0 && [...TOLERES.values()].every((n) => Number.isInteger(n) && n > 0), 'la table du cliquet doit porter des comptes entiers positifs.');

  // 13. La ligne est rendue, parce qu'un manquement sans ligne ne se corrige pas.
  const lignes = verdict(collectGlobalSites(ts, 'const a = 1;\nwindow.matchMedia = faux;', 'x.test.tsx')).map((m) => m.line);
  verifier(JSON.stringify(lignes) === '[2]', `la ligne du manquement doit être 2, obtenu ${JSON.stringify(lignes)}.`);

  if (echecs.length > 0) {
    for (const echec of echecs) console.error(`AVEUGLE : ${echec}`);
    return 1;
  }
  console.log('self-test : 32/32 vérifications passées (non-rendu, absence ignorée, accesseur nu, `rendre` jeté, alias, identité window/globalThis, lecture AST).');
  return 0;
};

const main = (ts) => {
  const manquements = measure(ts);
  const interdits = manquements.filter((m) => ZERO_ABSOLU.has(m.cle));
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
      `\n  ${interdits.length} pose(s) non rendue(s) dans les familles à ZÉRO ABSOLU` +
        ` (${[...ZERO_ABSOLU].join(', ')}) — leur fuite coûte des dizaines de rouges attribués au mauvais lot :\n`,
    );
    for (const m of interdits) console.error(`    · ${m.file}:${m.line} — ${m.quoi} [${m.regle}]\n      ${m.pourquoi}`);
    console.error(REMEDE);
    return 1;
  }

  if (neufs.length > 0) {
    const total = neufs.reduce((n, x) => n + x.liste.length - x.tolere, 0);
    console.error(`\n  ${total} pose(s) de global non rendue(s) de PLUS que ce que le cliquet tolère, dans ${neufs.length} fichier(s) :\n`);
    for (const { fichier, tolere, liste } of neufs) {
      console.error(`    ${fichier} — ${liste.length} manquement(s), ${tolere} toléré(s)`);
      for (const m of liste) console.error(`      · ligne ${m.line} — ${m.quoi} [${m.regle}]\n        ${m.pourquoi}`);
    }
    console.error(REMEDE);
    console.error('  Le cliquet ne REMONTE jamais : ces poses se rendent, elles ne s’ajoutent pas à `TOLERES`.\n');
    return 1;
  }

  if (reparations.length > 0) {
    console.error(`\n  ${reparations.length} fichier(s) ont été RÉPARÉS : le cliquet doit descendre d'autant.\n`);
    console.error('  Remplacer dans `TOLERES` (scripts/check-test-global-restoration.mjs) :\n');
    for (const { fichier, tolere, compte } of reparations) {
      console.error(compte === 0 ? `    — retirer  ['${fichier}', ${tolere}],` : `    ['${fichier}', ${compte}],   // était ${tolere}`);
    }
    console.error('\n  C’est ce qui fait de cette table un CLIQUET et non une liste d’exceptions : sans la');
    console.error('  descente, la place libérée accueillerait en silence le manquement d’un autre lot.\n');
    return 1;
  }

  console.log(
    `  ${manquements.length} fuite(s) de global dans les fichiers de témoins du web — une par clé laissée posée —, toutes au cliquet` +
      ` (0 dans ${[...ZERO_ABSOLU].join(', ')}).`,
  );
  return 0;
};

// Ce fichier est à la fois un SCRIPT (la CI l'invoque) et un MODULE (son
// self-test et les sondes importent `collectGlobalSites` / `verdict`).
const invokedDirectly = isEntryPoint({ moduleUrl: import.meta.url, invokedPath: process.argv[1] });
if (invokedDirectly) {
  const ts = loadTypeScript();
  process.exit(process.argv.includes('--self-test') ? selfTest(ts) : main(ts));
}
