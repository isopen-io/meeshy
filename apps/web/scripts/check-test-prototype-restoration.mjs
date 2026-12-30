#!/usr/bin/env node
// Aucun fichier de témoins ne laisse une mutation de prototype derrière lui (#21718).
//
// LE DÉFAUT QU'ELLE FERME
//
// `Tests · web` a rendu **200 rouges** sur `dev` le 2026-12-04, dans 41
// fichiers qui n'avaient rien en commun que « ce fichier monte React dans le
// DOM ». Cinq fichiers polluaient un prototype et ne le rendaient pas ; les
// cinq ont été trouvés par BISSECTION de l'ordre du run, aucune mesure locale
// ne les reproduisant (#21658). Le troisième critère de fin de cette issue —
// « un témoin empêche la réapparition » — n'a pas été tenu : rien n'empêchait
// la sixième. C'est ce cliquet.
//
// Les deux formes mesurées, et pourquoi elles ne se lisent pas :
//
//   1. L'OMBRE. `HTMLElement.prototype.animate = original` ne REND rien :
//      `animate` vit sur `Element.prototype`, donc cette ligne CRÉE une
//      propriété PROPRE sur `HTMLElement.prototype` qui masque l'originale
//      pour tout le reste du processus. Tout fichier suivant qui espionne
//      `Element.prototype.animate` voit son espion jamais appelé. Le code se
//      lit comme une restauration correcte.
//   2. L'ACCESSEUR SANS MUTATEUR. Un `get()` posé sur un prototype sans `set`
//      rend la propriété en LECTURE SEULE pour tout le processus ; les modules
//      étant en mode strict, `el.scrollTop = x` y LÈVE au lieu d'être ignoré,
//      ce qui casse le RENDU des fichiers suivants, pas seulement leurs
//      assertions. Mesuré : 195 rouges à lui seul.
//
// LA LOI
//
// La mutation d'un prototype par un fichier de témoins se rend par
// DESCRIPTEUR : on capture `Object.getOwnPropertyDescriptor(T, p)` avant, on
// rend par `Object.defineProperty` s'il y en avait un, et par
// `Reflect.deleteProperty` s'il n'y en avait PAS. Le pas-de-deux est écrit UNE
// fois, dans `src/test-support/prototype-patch.ts` ; un fichier de témoins
// l'appelle et garde le `restore` qu'il rend.
//
// CE QU'ELLE LIT
//
// Les fichiers `*.test.ts` / `*.test.tsx` de `apps/web/src`, par l'AST de
// TypeScript — pas par expression régulière : la distinction entre
// `X.prototype.p = v` et `obj.prototype.p` dans une chaîne, ou entre un
// descripteur qui porte un `set` et un qui n'en porte pas, ne se décide pas
// sur du texte.
//
// L'APPARTENANCE EST MESURÉE, JAMAIS DÉCLARÉE
//
// Savoir si `animate` est une propriété PROPRE de `HTMLElement.prototype`
// demande de regarder la hiérarchie que le harnais monte. Ce cliquet instancie
// une fenêtre happy-dom — la MÊME version que la suite, résolue depuis
// `@happy-dom/global-registrator` — et interroge les prototypes. Une table
// figée se périmerait EN SILENCE à la prochaine montée de happy-dom, et le
// silence est exactement ce que ce cliquet existe pour retirer.
//
// `new Window()` plutôt que `GlobalRegistrator.register()` : le cliquet ne
// monte rien d'autre, et il n'a pas à polluer son propre processus. Les deux
// oracles ont été COMPARÉS sur douze paires, dont celles qui surprennent
// (`Document.prototype.hidden` et `Element.prototype.clientHeight`, héritées
// toutes les deux ; `HTMLElement.prototype.click`, propre alors que
// `HTMLAnchorElement.prototype.click` ne l'est pas) : **zéro écart**. La
// question se repose à chaque montée de happy-dom, et le discriminant est ce
// script de comparaison, pas une lecture de code.
//
// --self-test : un monde synthétique prouve chaque forme, puis le verdict.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from './lib/entry-point.mjs';

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'src';
const TEST_RE = /\.test\.tsx?$/;

// Le fichier qui IMPLÉMENTE le pas-de-deux : il est le seul autorisé à écrire
// `Object.defineProperty` sur un prototype sans capturer son descripteur,
// puisque c'est lui qui le capture pour les autres.
// Deux fichiers, et deux raisons différentes :
//   · `prototype-patch.ts` IMPLÉMENTE le pas-de-deux — il est le seul à
//     capturer un descripteur pour le compte des autres ;
//   · `prototype-patch.test.ts` DÉMONTRE le défaut sur des classes
//     synthétiques (`class Descendant extends Ancetre`) pour prouver que le
//     helper le ferme. Un témoin qui ne peut pas écrire la forme fautive ne
//     peut pas prouver qu'elle est fautive.
const SANCTIONED = new Set(['src/test-support/prototype-patch.ts', 'src/test-support/prototype-patch.test.ts']);

const requireFromWeb = createRequire(join(WEB_ROOT, 'package.json'));

const loadTypeScript = () => requireFromWeb('typescript');

/**
 * Déplie ce que TypeScript pose AUTOUR d'une expression sans la changer :
 * parenthèses, `as T`, `satisfies T`, `!`, `<T>`.
 *
 * `delete (HTMLElement.prototype as { showPopover?: unknown }).showPopover` est
 * un RETRAIT correct, et la première version du cliquet le lisait comme une
 * absence de retrait : elle accusait `confirm-dialog.test.tsx` d'une fuite
 * qu'il ne commet pas. Un faux positif sur un fichier juste coûte la créance du
 * cliquet entier.
 */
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

/** Déplie `window.X` / `globalThis.X` → `X`, et rend `null` pour tout le reste. */
const constructorName = (ts, node) => {
  if (ts.isIdentifier(node)) return node.text;
  if (!ts.isPropertyAccessExpression(node)) return null;
  const base = node.expression;
  if (!ts.isIdentifier(base)) return null;
  if (base.text !== 'window' && base.text !== 'globalThis' && base.text !== 'self') return null;
  return node.name.text;
};

/** Rend `'HTMLElement'` pour une expression `HTMLElement.prototype` (ou `window.HTMLElement.prototype`). */
export const prototypeTarget = (ts, nodeBrut, alias = new Map()) => {
  const node = deplier(ts, nodeBrut);
  if (!node) return null;
  // `const proto = HTMLElement.prototype; proto.animate = …` — la forme EXACTE
  // de la leçon d'#21658. Sans la résoudre, le cliquet laisserait passer le
  // défaut qu'il cite en exemple.
  if (ts.isIdentifier(node)) return alias.get(node.text) ?? null;
  if (!ts.isPropertyAccessExpression(node)) return null;
  if (node.name.text !== 'prototype') return null;
  return constructorName(ts, node.expression);
};

/**
 * Relève les alias locaux d'un prototype (`const proto = X.prototype`).
 *
 * La portée n'est pas suivie : un nom réutilisé dans deux fonctions du même
 * fichier vaut pour les deux. Un cliquet se trompe du côté qui ROUGIT.
 */
export const collectPrototypeAliases = (ts, ast) => {
  const alias = new Map();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
      const target = prototypeTarget(ts, node.initializer, alias);
      if (target) alias.set(node.name.text, target);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return alias;
};

const literalKey = (ts, node) => {
  if (!node) return null;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNoSubstitutionTemplateLiteral?.(node)) return node.text;
  return null;
};

const calleeName = (ts, node) => {
  if (ts.isIdentifier(node)) return node.text;
  if (!ts.isPropertyAccessExpression(node)) return null;
  const base = ts.isIdentifier(node.expression) ? node.expression.text : null;
  return base ? `${base}.${node.name.text}` : null;
};

const DEFINE = new Set(['Object.defineProperty', 'Reflect.defineProperty']);
const CAPTURE = new Set(['Object.getOwnPropertyDescriptor', 'Reflect.getOwnPropertyDescriptor']);
const REMOVE = new Set(['Reflect.deleteProperty']);
const HELPERS = new Set(['patchPrototype', 'stubPrototype', 'patchPrototypes']);

const descriptorAccessors = (ts, node) => {
  if (!node || !ts.isObjectLiteralExpression(node)) return { getter: false, setter: false, known: false };
  let getter = false;
  let setter = false;
  for (const property of node.properties) {
    const name = property.name && ts.isIdentifier(property.name) ? property.name.text : literalKey(ts, property.name);
    if (name === 'get') getter = true;
    if (name === 'set') setter = true;
    if (ts.isGetAccessorDeclaration(property)) getter = true;
    if (ts.isSetAccessorDeclaration(property)) setter = true;
  }
  return { getter, setter, known: true };
};

/** Chemin en point d'un identifiant ou d'un accès en point (`original`, `original.scroll`), `null` sinon. */
const pathOf = (ts, node) => {
  const courant = deplier(ts, node);
  if (!courant) return null;
  if (ts.isIdentifier(courant)) return courant.text;
  if (ts.isPropertyAccessExpression(courant)) {
    const base = pathOf(ts, courant.expression);
    return base ? `${base}.${courant.name.text}` : null;
  }
  return null;
};

/** La lecture d'une propriété de prototype (`X.prototype.p`, `proto.p`, clé littérale), `null` sinon. */
const prototypePropertyRead = (ts, nodeBrut, alias) => {
  const node = deplier(ts, nodeBrut);
  if (!node) return null;
  if (ts.isPropertyAccessExpression(node)) {
    const target = prototypeTarget(ts, node.expression, alias);
    return target ? { target, property: node.name.text } : null;
  }
  if (ts.isElementAccessExpression(node)) {
    const target = prototypeTarget(ts, node.expression, alias);
    const property = literalKey(ts, node.argumentExpression);
    return target && property ? { target, property } : null;
  }
  return null;
};

/** Vrai si le nœud est dans un rappel `afterEach` / `afterAll` : il s'exécute APRÈS le test, quel que soit son ordre dans le fichier. */
const dansApres = (ts, node) => {
  let parent = node.parent;
  while (parent) {
    if (ts.isCallExpression(parent) && ts.isIdentifier(parent.expression) && (parent.expression.text === 'afterEach' || parent.expression.text === 'afterAll')) {
      return true;
    }
    parent = parent.parent;
  }
  return false;
};

/**
 * Relève, dans UN fichier, chaque site qui touche un prototype.
 *
 * `kind` : `assign` (affectation, avec `rhsChemin`), `define`
 * (defineProperty), `capture` (getOwnPropertyDescriptor), `remove`
 * (delete / deleteProperty), `read` (lecture capturée dans une liaison,
 * avec `chemin`).
 */
export const collectPrototypeSites = (ts, source, fileName = 'x.test.tsx') => {
  const ast = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const alias = collectPrototypeAliases(ts, ast);
  const sites = [];
  const lineOf = (node) => ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;

  const visit = (node) => {
    // const original = X.prototype.p — lecture capturée dans une liaison.
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
      const lecture = prototypePropertyRead(ts, node.initializer, alias);
      if (lecture) {
        sites.push({ kind: 'read', target: lecture.target, property: lecture.property, chemin: node.name.text, line: lineOf(node) });
      }
      // const original = { play: proto.play } — porteur en littéral d'objet.
      if (ts.isObjectLiteralExpression(node.initializer)) {
        for (const prop of node.initializer.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          const cleProp = prop.name && ts.isIdentifier(prop.name) ? prop.name.text : literalKey(ts, prop.name);
          const lectureProp = cleProp ? prototypePropertyRead(ts, prop.initializer, alias) : null;
          if (lectureProp) {
            sites.push({
              kind: 'read',
              target: lectureProp.target,
              property: lectureProp.property,
              chemin: `${node.name.text}.${cleProp}`,
              line: lineOf(node),
            });
          }
        }
      }
    }

    // X.prototype.p = v
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = deplier(ts, node.left);
      let estAssign = false;
      if (ts.isPropertyAccessExpression(left)) {
        const target = prototypeTarget(ts, left.expression, alias);
        if (target) {
          estAssign = true;
          sites.push({ kind: 'assign', target, property: left.name.text, line: lineOf(node), rhsChemin: pathOf(ts, node.right), differe: dansApres(ts, node) });
        }
      } else if (ts.isElementAccessExpression(left)) {
        const target = prototypeTarget(ts, left.expression, alias);
        const property = literalKey(ts, left.argumentExpression);
        if (target && property) {
          estAssign = true;
          sites.push({ kind: 'assign', target, property, line: lineOf(node), rhsChemin: pathOf(ts, node.right), differe: dansApres(ts, node) });
        }
      }
      if (!estAssign) {
        // original = X.prototype.p / original.scroll = X.prototype.p — lecture capturée.
        const chemin = pathOf(ts, left);
        const lecture = chemin ? prototypePropertyRead(ts, node.right, alias) : null;
        if (lecture) {
          sites.push({ kind: 'read', target: lecture.target, property: lecture.property, chemin, line: lineOf(node) });
        }
      }
    }

    // delete X.prototype.p
    if (ts.isDeleteExpression(node)) {
      const operande = deplier(ts, node.expression);
      if (ts.isPropertyAccessExpression(operande)) {
        const target = prototypeTarget(ts, operande.expression, alias);
        if (target) sites.push({ kind: 'remove', target, property: operande.name.text, line: lineOf(node) });
      } else if (ts.isElementAccessExpression(operande)) {
        const target = prototypeTarget(ts, operande.expression, alias);
        const property = literalKey(ts, operande.argumentExpression);
        if (target && property) sites.push({ kind: 'remove', target, property, line: lineOf(node) });
      }
    }

    if (ts.isCallExpression(node)) {
      const callee = calleeName(ts, node.expression);
      const target = prototypeTarget(ts, node.arguments[0], alias);
      const property = literalKey(ts, node.arguments[1]);
      if (callee && target && property) {
        if (DEFINE.has(callee)) {
          const { getter, setter, known } = descriptorAccessors(ts, node.arguments[2]);
          sites.push({ kind: 'define', target, property, line: lineOf(node), getter, setter, descriptorKnown: known });
        }
        if (CAPTURE.has(callee)) sites.push({ kind: 'capture', target, property, line: lineOf(node) });
        if (REMOVE.has(callee)) sites.push({ kind: 'remove', target, property, line: lineOf(node) });
      }
      // Le helper sanctionné : `patchPrototype` / `stubPrototype` / `patchPrototypes`.
      // Un appel dont le `rendre` est JETÉ ne rend rien — il se lit comme un
      // appel correct, et c'est exactement la forme que ce cliquet existe pour
      // refuser.
      if (callee && HELPERS.has(callee)) {
        sites.push({
          kind: 'helper',
          target: callee,
          property: literalKey(ts, node.arguments[1]) ?? '…',
          line: lineOf(node),
          resultUsed: !ts.isExpressionStatement(node.parent),
        });
      }

      // Object.defineProperties(X.prototype, { p: {...} })
      if (callee === 'Object.defineProperties' && target && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
        for (const entry of node.arguments[1].properties) {
          const name = entry.name && ts.isIdentifier(entry.name) ? entry.name.text : literalKey(ts, entry.name);
          if (!name) continue;
          const value = ts.isPropertyAssignment(entry) ? entry.initializer : null;
          const { getter, setter, known } = descriptorAccessors(ts, value);
          sites.push({ kind: 'define', target, property: name, line: lineOf(entry), getter, setter, descriptorKnown: known });
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(ast);
  return sites;
};

/**
 * Rend les manquements d'UN fichier.
 *
 * `appartient(cible, propriete)` rend `true` si la propriété est PROPRE au
 * prototype nommé, `false` si elle n'y est qu'héritée, `null` si la classe est
 * introuvable — et une classe introuvable est un ÉCHEC de mesure, pas une
 * permission : elle se dit, elle ne se tait pas.
 */
export const verdict = (sites, appartient) => {
  const manquements = [];
  const rendus = new Set(sites.filter((s) => s.kind === 'remove').map((s) => `${s.target}.${s.property}`));
  // Une capture ne compte que si elle précède la pose qu'elle exonère : écrite
  // après, elle capture le descripteur de l'espion, pas celui d'origine.
  const captureAvant = (cle, index) =>
    sites.some((s, i) => i < index && s.kind === 'capture' && `${s.target}.${s.property}` === cle);

  // Rendu par lecture : un segment de poses sur une même cle est rendu quand
  // une de ses affectations réaffecte un chemin lu AVANT la première pose du
  // segment. Une lecture prise après la première pose, ou d'une autre cle,
  // ne ferme pas le segment ; une pose après un segment fermé en ouvre un
  // nouveau, qui demande son propre retour.
  const rendusParLecture = new Set();
  {
    const parCle = new Map();
    sites.forEach((site, index) => {
      if (site.kind !== 'assign') return;
      const cle = `${site.target}.${site.property}`;
      if (!parCle.has(cle)) parCle.set(cle, []);
      parCle.get(cle).push({ index, site });
    });
    for (const [cle, assignements] of parCle) {
      let segment = [];
      let cheminsValides = new Set();
      for (const { index, site } of assignements) {
        if (segment.length === 0) {
          cheminsValides = new Set(
            sites
              .filter((s, i) => i < index && s.kind === 'read' && `${s.target}.${s.property}` === cle)
              .map((s) => s.chemin)
              .filter(Boolean),
          );
        }
        segment.push(index);
        if (site.rhsChemin && cheminsValides.has(site.rhsChemin)) {
          for (const i of segment) rendusParLecture.add(i);
          segment = [];
          cheminsValides = new Set();
        }
      }
    }
  }

  // Une restauration dans un `afterEach` / `afterAll` rend la cle, même
  // écrite avant la pose dans le fichier : c'est son exécution qui compte.
  // La lecture réaffectée doit toutefois précéder la PREMIÈRE POSE non
  // différée, pas seulement l'affectation différée : `X.prototype.p = spy`
  // suivi de `const original = X.prototype.p` capture l'espion, et le
  // « rendre » différé le repose pour tout le reste du processus.
  const clesDifferees = new Set();
  sites.forEach((site, index) => {
    if (site.kind !== 'assign' || !site.differe || !site.rhsChemin) return;
    const cle = `${site.target}.${site.property}`;
    const premierePose = sites.findIndex(
      (s) => s.kind === 'assign' && !s.differe && `${s.target}.${s.property}` === cle,
    );
    const borne = premierePose === -1 ? index : premierePose;
    if (
      sites.some(
        (s, i) => i < borne && s.kind === 'read' && `${s.target}.${s.property}` === cle && s.chemin === site.rhsChemin,
      )
    ) {
      clesDifferees.add(cle);
    }
  });

  for (const [index, site] of sites.entries()) {
    if (site.kind === 'helper') {
      if (!site.resultUsed) {
        manquements.push({
          regle: 'rendre-jete',
          line: site.line,
          quoi: `${site.target}(…, '${site.property}')`,
          pourquoi: 'le `rendre` que le helper donne est jeté : rien ne rendra ce prototype.',
        });
      }
      continue;
    }
    if (site.kind !== 'assign' && site.kind !== 'define') continue;

    const cle = `${site.target}.${site.property}`;
    const propre = appartient(site.target, site.property);

    if (propre === null) {
      manquements.push({
        regle: 'appartenance-non-mesurable',
        line: site.line,
        quoi: cle,
        pourquoi: `la classe \`${site.target}\` est introuvable dans la fenêtre happy-dom : l'appartenance de \`${site.property}\` ne peut pas être décidée, donc le cliquet ne peut pas garantir l'absence d'ombre.`,
      });
      continue;
    }

    // Poser l'espion PAR AFFECTATION est sain à une condition : que le fichier
    // le RETIRE par `delete`. C'est ce que `exit-presence.test.tsx` écrit, et
    // c'est la seule forme correcte sans le helper — un `proto.p = original`
    // ne rend rien, puisque `original` venait de l'héritage.
    if (site.kind === 'assign' && !propre && !rendus.has(cle)) {
      manquements.push({
        regle: 'ombre',
        line: site.line,
        quoi: cle,
        pourquoi: `\`${site.property}\` n'est PAS une propriété propre de \`${site.target}.prototype\` : cette affectation crée une propriété PROPRE qui masque l'originale pour tout le reste du processus, et aucun \`Reflect.deleteProperty\` ne la retire.`,
      });
      continue;
    }

    // Une propriété PROPRE posée par affectation brute se rend comme un
    // `define` : descripteur capturé, ou lecture capturée avant la pose puis
    // réaffectée. Un `delete` ne la rend pas : la supprimer n'est pas la rendre.
    if (site.kind === 'assign' && propre && !captureAvant(cle, index) && !rendusParLecture.has(index) && !clesDifferees.has(cle)) {
      manquements.push({
        regle: 'non-rendu',
        line: site.line,
        quoi: cle,
        pourquoi: `le descripteur d'origine de \`${site.property}\` n'est pas capturé avant la pose (\`Object.getOwnPropertyDescriptor\`) et aucune lecture capturée avant la pose n'est réaffectée : l'espion reste posé pour tout le reste du processus.`,
      });
    }

    if (site.kind === 'define') {
      if (site.getter && !site.setter) {
        manquements.push({
          regle: 'accesseur-sans-mutateur',
          line: site.line,
          quoi: cle,
          pourquoi: `accesseur sans mutateur : en mode strict, toute affectation à \`${site.property}\` LÈVE dans les fichiers suivants, ce qui casse leur rendu.`,
        });
      }
      const rendu = propre ? captureAvant(cle, index) : rendus.has(cle);
      if (!rendu) {
        manquements.push({
          regle: 'non-rendu',
          line: site.line,
          quoi: cle,
          pourquoi: propre
            ? `le descripteur d'origine de \`${site.property}\` n'est pas capturé avant la pose (\`Object.getOwnPropertyDescriptor\`), donc jamais rendu.`
            : `\`${site.property}\` n'est qu'héritée ici : la seule façon de la rendre est \`Reflect.deleteProperty\`, qui n'apparaît pas.`,
        });
      }
    }
  }

  return manquements;
};

const listFiles = (absDir, relDir) =>
  readdirSync(absDir).flatMap((name) => {
    const absPath = join(absDir, name);
    const relPath = `${relDir}/${name}`;
    if (statSync(absPath).isDirectory()) return name === 'node_modules' ? [] : listFiles(absPath, relPath);
    return TEST_RE.test(name) ? [relPath] : [];
  });

/** L'appartenance, MESURÉE sur une fenêtre happy-dom neuve de la version de la suite. */
const mesurerAppartenance = async () => {
  const registrator = requireFromWeb.resolve('@happy-dom/global-registrator');
  const happyDom = createRequire(registrator).resolve('happy-dom');
  const { Window } = await import(happyDom);
  const fenetre = new Window();
  return (nomClasse, propriete) => {
    const ctor = fenetre[nomClasse] ?? globalThis[nomClasse];
    if (typeof ctor !== 'function' || !ctor.prototype) return null;
    return Object.getOwnPropertyDescriptor(ctor.prototype, propriete) !== undefined;
  };
};

export const measure = (ts, appartient, root = WEB_ROOT) =>
  listFiles(join(root, SRC), SRC).flatMap((relPath) => {
    if (SANCTIONED.has(relPath)) return [];
    const sites = collectPrototypeSites(ts, readFileSync(join(root, relPath), 'utf8'), relPath);
    return verdict(sites, appartient).map((m) => ({ ...m, file: relPath }));
  });

const REMEDE = [
  '',
  '  La mutation d’un prototype par un fichier de témoins se rend par DESCRIPTEUR, et le',
  '  pas-de-deux est écrit UNE fois :',
  '',
  "    import { patchPrototype, stubPrototype } from '…/test-support/prototype-patch';",
  '',
  "    const rendre = stubPrototype(Element.prototype, 'animate', monEspion);",
  '    afterEach(() => rendre());',
  '',
  '  Il capture le descripteur d’origine, rend par `Object.defineProperty` s’il y en avait',
  '  un et par `Reflect.deleteProperty` s’il n’y en avait PAS, et pose un mutateur par',
  '  défaut quand l’appelant n’en donne pas. Écrire `X.prototype.p = original` à la main ne',
  '  rend rien dès que `p` vient de l’héritage : cela fabrique une ombre (#21658, 200 rouges).',
  '',
].join('\n');

const selfTest = (ts) => {
  const echecs = [];
  const verifier = (condition, message) => {
    if (!condition) echecs.push(message);
  };

  // Une fenêtre synthétique : `animate` est héritée par `HTMLElement`, propre à
  // `Element` ; `offsetHeight` est propre à `HTMLElement`.
  const appartient = (cible, propriete) => {
    const table = {
      Element: new Set(['animate', 'scrollIntoView', 'getBoundingClientRect']),
      HTMLElement: new Set(['offsetHeight']),
      HTMLMediaElement: new Set(['play']),
      HTMLDialogElement: new Set(['show']),
    };
    if (!table[cible]) return null;
    return table[cible].has(propriete);
  };
  const juger = (source) => verdict(collectPrototypeSites(ts, source, 'x.test.tsx'), appartient);
  const regles = (source) => juger(source).map((m) => m.regle).sort().join(',');

  // 1. La forme JUSTE — par le helper — ne rougit pas.
  verifier(
    regles("const rendre = stubPrototype(Element.prototype, 'animate', spy);\nafterEach(rendre);") === '',
    'la forme juste (helper, `rendre` gardé) ne doit rien rendre.',
  );

  // 2. L'OMBRE : affectation d'une propriété seulement héritée.
  verifier(regles('HTMLElement.prototype.animate = original;') === 'ombre', `l'ombre doit être refusée, obtenu « ${regles('HTMLElement.prototype.animate = original;')} ».`);
  verifier(regles('window.HTMLElement.prototype.animate = original;') === 'ombre', 'l’ombre écrite via `window.` doit être refusée.');
  verifier(regles("HTMLElement.prototype['animate'] = original;") === 'ombre', 'l’ombre écrite en accès indexé doit être refusée.');

  // 3. Une affectation sur une propriété PROPRE jamais rendue est refusée (#24561).
  verifier(regles('HTMLMediaElement.prototype.play = spy;') === 'non-rendu', `une affectation propre jamais rendue doit rougir, obtenu « ${regles('HTMLMediaElement.prototype.play = spy;')} ».`);
  verifier(regles('Element.prototype.animate = spy;') === 'non-rendu', `une affectation sur \`Element.prototype.animate\` (propre) jamais rendue doit rougir, obtenu « ${regles('Element.prototype.animate = spy;')} ».`);
  verifier(regles("HTMLMediaElement.prototype['play'] = spy;") === 'non-rendu', 'une affectation propre par accès indexé jamais rendue doit rougir.');
  verifier(regles('Element.prototype.animate = spy;\ndelete Element.prototype.animate;') === 'non-rendu', 'un `delete` ne rend pas une propriété propre.');

  // 3 bis. Le pas-de-deux par lecture d'une propriété propre passe.
  verifier(
    regles('const original = Element.prototype.animate;\nElement.prototype.animate = spy;\nElement.prototype.animate = original;') === '',
    'lecture avant la pose puis réaffectation : rien attendu.',
  );
  verifier(
    regles('let originalAnimate;\noriginalAnimate = Element.prototype.animate;\nElement.prototype.animate = spy;\nif (originalAnimate !== undefined) Element.prototype.animate = originalAnimate;') === '',
    'lecture affectée à un `let` avant la pose puis réaffectation : rien attendu.',
  );
  verifier(
    regles('const original = {};\noriginal.scroll = Element.prototype.scrollIntoView;\nElement.prototype.scrollIntoView = spy;\nElement.prototype.scrollIntoView = original.scroll;') === '',
    'lecture portée par un objet puis réaffectation par le même chemin : rien attendu.',
  );
  verifier(
    regles('const proto = HTMLMediaElement.prototype;\nconst original = proto.play;\nproto.play = spy;\nproto.play = original;') === '',
    'lecture et réaffectation via un alias de prototype : rien attendu.',
  );
  verifier(
    regles('const originalShow = globalThis.HTMLDialogElement?.prototype.show;\nHTMLDialogElement.prototype.show = spy;\nHTMLDialogElement.prototype.show = originalShow;') === '',
    'lecture par chaîne optionnelle puis réaffectation : rien attendu.',
  );
  verifier(
    regles('const avant = Object.getOwnPropertyDescriptor(Element.prototype, \'animate\');\nElement.prototype.animate = spy;') === '',
    'capture du descripteur avant une affectation propre : rien attendu.',
  );
  verifier(
    regles('Element.prototype.animate = spy;\nconst original = Element.prototype.animate;\nElement.prototype.animate = original;').includes('non-rendu'),
    'une lecture capturée APRÈS la pose ne rend rien.',
  );
  verifier(
    regles('Element.prototype.animate = spy;\nconst avant = Object.getOwnPropertyDescriptor(Element.prototype, \'animate\');').includes('non-rendu'),
    'une capture du descripteur APRÈS la pose capture l’espion, pas l’original : rien attendu en vert.',
  );
  verifier(
    regles('Object.defineProperty(HTMLElement.prototype, \'offsetHeight\', { configurable: true, get() { return 10; }, set() {} });\nconst avant = Object.getOwnPropertyDescriptor(HTMLElement.prototype, \'offsetHeight\');') === 'non-rendu',
    'une capture du descripteur APRÈS un `defineProperty` propre ne le rend pas.',
  );
  verifier(
    regles('const original = Element.prototype.animate;\nElement.prototype.animate = spy;\nElement.prototype.animate = original;\nElement.prototype.animate = autreEspion;') === 'non-rendu',
    'une seconde pose après un retour, sans nouveau retour, doit rougir.',
  );
  verifier(
    regles('const proto = HTMLMediaElement.prototype;\nconst original = { play: proto.play };\nproto.play = spy;\nproto.play = original.play;') === '',
    'lecture portée par un littéral d’objet puis réaffectation par le même chemin : rien attendu.',
  );
  verifier(
    regles('const original = Element.prototype.animate;\nafterEach(() => { Element.prototype.animate = original; });\nElement.prototype.animate = spy;') === '',
    'restauration dans un `afterEach` écrit avant la pose : rien attendu (exécution différée).',
  );
  verifier(
    regles('afterEach(() => { Element.prototype.animate = original; });\nconst original = Element.prototype.animate;\nElement.prototype.animate = spy;') === '',
    'restauration différée définie avant la lecture, lecture avant la pose : rien attendu.',
  );
  verifier(
    regles('Element.prototype.animate = spy;\nconst original = Element.prototype.animate;\nafterEach(() => { Element.prototype.animate = original; });').includes('non-rendu'),
    'une lecture différée prise APRÈS la première pose capture l’espion : le `afterEach` ne rend rien.',
  );
  verifier(
    regles('Element.prototype.animate = spy;\nafterEach(() => { Element.prototype.animate = original; });\nconst original = Element.prototype.animate;').includes('non-rendu'),
    'une lecture prise après la pose, même si le `afterEach` est défini avant elle, capture l’espion.',
  );

  // 4. L'ACCESSEUR SANS MUTATEUR, et le non-rendu, sont deux manquements distincts.
  const accesseur = "Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return 10; } });";
  verifier(regles(accesseur) === 'accesseur-sans-mutateur,non-rendu', `accesseur nu : attendu « accesseur-sans-mutateur,non-rendu », obtenu « ${regles(accesseur)} ».`);
  const avecSet = "const avant = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');\nObject.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return 10; }, set() {} });";
  verifier(regles(avecSet) === '', `accesseur capturé et muni d'un mutateur : rien attendu, obtenu « ${regles(avecSet)} ».`);

  // 5. Un `defineProperty` sur une propriété HÉRITÉE ne se rend que par `delete`.
  const heriteCapture = "const avant = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');\nObject.defineProperty(HTMLElement.prototype, 'animate', { value: spy, configurable: true });";
  verifier(regles(heriteCapture) === 'non-rendu', `une propriété héritée capturée mais jamais supprimée doit rougir, obtenu « ${regles(heriteCapture)} ».`);
  const heriteSupprime = `${heriteCapture}\nReflect.deleteProperty(HTMLElement.prototype, 'animate');`;
  verifier(regles(heriteSupprime) === '', `une propriété héritée supprimée ne doit pas rougir, obtenu « ${regles(heriteSupprime)} ».`);
  const heriteDelete = "Object.defineProperty(HTMLElement.prototype, 'animate', { value: spy, configurable: true });\ndelete HTMLElement.prototype.animate;";
  verifier(regles(heriteDelete) === '', `le delete natif doit compter comme une restauration, obtenu « ${regles(heriteDelete)} ».`);

  // 6. `Object.defineProperties` est lu entrée par entrée.
  const plusieurs = "Object.defineProperties(HTMLElement.prototype, { offsetHeight: { get() { return 1; } }, animate: { value: spy } });";
  verifier(regles(plusieurs) === 'accesseur-sans-mutateur,non-rendu,non-rendu', `defineProperties : obtenu « ${regles(plusieurs)} ».`);

  // 7. Le `rendre` du helper, s'il est JETÉ, ne rend rien.
  verifier(regles("stubPrototype(Element.prototype, 'animate', spy);") === 'rendre-jete', `un \`rendre\` jeté doit rougir, obtenu « ${regles("stubPrototype(Element.prototype, 'animate', spy);")} ».`);
  verifier(regles("const r = patchPrototypes([[Element.prototype, 'animate', { value: spy }]]);") === '', '`patchPrototypes` dont le `rendre` est gardé ne doit pas rougir.');

  // 8. Une classe INTROUVABLE est un échec de mesure, jamais un silence.
  verifier(
    regles('ClasseInconnue.prototype.truc = original;') === 'appartenance-non-mesurable',
    `une classe introuvable doit rougir, obtenu « ${regles('ClasseInconnue.prototype.truc = original;')} ».`,
  );

  // 7 bis. Poser par AFFECTATION et retirer par `delete` est la forme correcte
  // sans le helper (`exit-presence.test.tsx`). Sans le `delete`, c'est l'ombre.
  const poseEtRetire = "const proto = HTMLElement.prototype;\nconst own = Object.getOwnPropertyDescriptor(proto, 'animate');\nproto.animate = spy;\nif (own === undefined) Reflect.deleteProperty(proto, 'animate');";
  verifier(regles(poseEtRetire) === '', `pose par affectation + retrait par delete : rien attendu, obtenu « ${regles(poseEtRetire)} ».`);
  const poseEtRend = "const proto = HTMLElement.prototype;\nconst original = proto.animate;\nproto.animate = spy;\nproto.animate = original;";
  verifier(regles(poseEtRend) === 'ombre,ombre', `pose + « restauration » par affectation : deux ombres attendues, obtenu « ${regles(poseEtRend)} ».`);

  // 8 bis. L'ALIAS LOCAL — la forme exacte de la leçon d'#21658.
  const parAlias = "const proto = HTMLElement.prototype;\nconst original = proto.animate;\nproto.animate = spy;\nproto.animate = original;";
  verifier(regles(parAlias) === 'ombre,ombre', `l'ombre posée via un alias local doit être refusée deux fois, obtenu « ${regles(parAlias)} ».`);
  const aliasDefine = "const proto = HTMLElement.prototype;\nObject.defineProperty(proto, 'animate', { value: spy, configurable: true });";
  verifier(regles(aliasDefine) === 'non-rendu', `un defineProperty via alias doit rougir, obtenu « ${regles(aliasDefine)} ».`);
  const aliasSain = "const proto = HTMLMediaElement.prototype;\nproto.play = spy;";
  verifier(regles(aliasSain) === 'non-rendu', 'un alias vers une propriété propre jamais rendue doit rougir.');
  const aliasDeAlias = "const a = HTMLElement.prototype;\nconst b = a;\nb.animate = spy;";
  verifier(regles(aliasDeAlias) === 'ombre', `un alias d'alias doit être suivi, obtenu « ${regles(aliasDeAlias)} ».`);

  // 8 ter. Ce que TypeScript pose AUTOUR de l'expression ne change pas le verdict.
  const retraitAsserte = "Object.defineProperty(HTMLElement.prototype, 'animate', { value: spy, configurable: true });\ndelete (HTMLElement.prototype as { animate?: unknown }).animate;";
  verifier(regles(retraitAsserte) === '', `un retrait écrit derrière un \`as\` doit compter, obtenu « ${regles(retraitAsserte)} ».`);
  const poseAssertee = "(HTMLElement.prototype as { animate?: unknown }).animate = original;";
  verifier(regles(poseAssertee) === 'ombre', `une ombre écrite derrière un \`as\` doit rougir, obtenu « ${regles(poseAssertee)} ».`);
  const retraitIndexe = "Object.defineProperty(HTMLElement.prototype, 'animate', { value: spy, configurable: true });\ndelete HTMLElement.prototype['animate'];";
  verifier(regles(retraitIndexe) === '', `un retrait en accès indexé doit compter, obtenu « ${regles(retraitIndexe)} ».`);

  // 9. Ce qui n'est PAS un prototype ne se lit pas.
  verifier(regles("const s = 'HTMLElement.prototype.animate = x';") === '', 'une chaîne qui contient la forme ne doit pas rougir.');
  verifier(regles('objet.prototypeFantaisie.animate = x;') === '', 'une propriété qui n’est pas `prototype` ne doit pas rougir.');
  verifier(regles('instance.animate = x;') === '', 'une affectation sur une INSTANCE ne doit pas rougir.');

  // 10. Le fichier qui IMPLÉMENTE le pas-de-deux est hors lecture.
  verifier(SANCTIONED.has('src/test-support/prototype-patch.ts'), 'le helper doit être exempté : c’est lui qui capture pour les autres.');
  verifier(SANCTIONED.has('src/test-support/prototype-patch.test.ts'), 'le témoin du helper doit être exempté : il DÉMONTRE la forme fautive.');
  verifier(SANCTIONED.size === 2, `l'exemption porte sur DEUX fichiers et pas un de plus, obtenu ${SANCTIONED.size}.`);

  // 11. Les lignes sont rendues, parce qu'un manquement sans ligne ne se corrige pas.
  const lignes = juger('const a = 1;\nHTMLElement.prototype.animate = original;').map((m) => m.line);
  verifier(JSON.stringify(lignes) === '[2]', `la ligne du manquement doit être 2, obtenu ${JSON.stringify(lignes)}.`);

  if (echecs.length > 0) {
    for (const echec of echecs) console.error(`AVEUGLE : ${echec}`);
    return 1;
  }
  console.log('self-test : 48/48 vérifications passées (ombre, alias local, accesseur nu, non-rendu, propriété propre jamais rendue, pas-de-deux par lecture, capture et lecture différée avant la première pose, `rendre` jeté, classe introuvable, lecture AST).');
  return 0;
};

const main = async () => {
  const ts = loadTypeScript();
  if (process.argv.includes('--self-test')) return selfTest(ts);

  const appartient = await mesurerAppartenance();
  const manquements = measure(ts, appartient);

  if (manquements.length > 0) {
    const parRegle = new Map();
    for (const m of manquements) parRegle.set(m.regle, (parRegle.get(m.regle) ?? 0) + 1);
    const fichiers = new Set(manquements.map((m) => m.file));
    console.error(
      `\n  ${manquements.length} mutation(s) de prototype non rendue(s) dans ${fichiers.size} fichier(s) de témoins :\n`,
    );
    for (const m of manquements) console.error(`    · ${m.file}:${m.line} — ${m.quoi}\n      ${m.pourquoi}`);
    console.error(`\n  Par règle : ${[...parRegle].map(([r, n]) => `${r} ${n}`).join(' · ')}`);
    console.error(REMEDE);
    return 1;
  }

  console.log(
    '  Aucune mutation de prototype non rendue dans les fichiers de témoins du web :' +
      ' chaque pose passe par le pas-de-deux du descripteur.',
  );
  return 0;
};

// Ce fichier est à la fois un SCRIPT (la CI l'invoque) et un MODULE (son
// self-test et les sondes importent `collectPrototypeSites` / `verdict`).
// Sans cette garde, un simple `import` lançait la mesure entière et sortait du
// processus de l'appelant.
const invokedDirectly = isEntryPoint({ moduleUrl: import.meta.url, invokedPath: process.argv[1] });
if (invokedDirectly) process.exit(await main());
