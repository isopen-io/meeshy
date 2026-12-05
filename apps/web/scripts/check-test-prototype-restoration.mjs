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
// --self-test : un monde synthétique prouve chaque forme, puis le verdict.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'src';
const TEST_RE = /\.test\.tsx?$/;

// Le fichier qui IMPLÉMENTE le pas-de-deux : il est le seul autorisé à écrire
// `Object.defineProperty` sur un prototype sans capturer son descripteur,
// puisque c'est lui qui le capture pour les autres.
const SANCTIONED = new Set(['src/test-support/prototype-patch.ts']);

const requireFromWeb = createRequire(join(WEB_ROOT, 'package.json'));

const loadTypeScript = () => requireFromWeb('typescript');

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
export const prototypeTarget = (ts, node) => {
  if (!node || !ts.isPropertyAccessExpression(node)) return null;
  if (node.name.text !== 'prototype') return null;
  return constructorName(ts, node.expression);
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

/**
 * Relève, dans UN fichier, chaque site qui touche un prototype.
 *
 * `kind` : `assign` (affectation), `define` (defineProperty), `capture`
 * (getOwnPropertyDescriptor), `remove` (delete / deleteProperty).
 */
export const collectPrototypeSites = (ts, source, fileName = 'x.test.tsx') => {
  const ast = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const sites = [];
  const lineOf = (node) => ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1;

  const visit = (node) => {
    // X.prototype.p = v
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const left = node.left;
      if (ts.isPropertyAccessExpression(left)) {
        const target = prototypeTarget(ts, left.expression);
        if (target) sites.push({ kind: 'assign', target, property: left.name.text, line: lineOf(node) });
      } else if (ts.isElementAccessExpression(left)) {
        const target = prototypeTarget(ts, left.expression);
        const property = literalKey(ts, left.argumentExpression);
        if (target && property) sites.push({ kind: 'assign', target, property, line: lineOf(node) });
      }
    }

    // delete X.prototype.p
    if (ts.isDeleteExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const target = prototypeTarget(ts, node.expression.expression);
      if (target) sites.push({ kind: 'remove', target, property: node.expression.name.text, line: lineOf(node) });
    }

    if (ts.isCallExpression(node)) {
      const callee = calleeName(ts, node.expression);
      const target = prototypeTarget(ts, node.arguments[0]);
      const property = literalKey(ts, node.arguments[1]);
      if (callee && target && property) {
        if (DEFINE.has(callee)) {
          const { getter, setter, known } = descriptorAccessors(ts, node.arguments[2]);
          sites.push({ kind: 'define', target, property, line: lineOf(node), getter, setter, descriptorKnown: known });
        }
        if (CAPTURE.has(callee)) sites.push({ kind: 'capture', target, property, line: lineOf(node) });
        if (REMOVE.has(callee)) sites.push({ kind: 'remove', target, property, line: lineOf(node) });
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
