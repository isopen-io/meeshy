#!/usr/bin/env node
// Un témoin qui pose l'horloge simulée la rend (#25833).
//
// LE DÉFAUT QU'ELLE BORNE
//
// Sous bun (1.3.14 de la CI comme 1.4.4), `jest.useFakeTimers()` fige
// `Date.now`, `performance.now`, `process.hrtime`, `Bun.nanoseconds` ET le délai
// par témoin de `bun test`. `apps/web` joue tous ses fichiers dans UN processus :
// une horloge laissée posée n'y fait pas tomber le témoin suivant en délai
// dépassé, elle arrête le run pour toujours au premier témoin qui attend une
// minuterie. Le préchargement `src/test-support/fake-clock-isolation.ts` rend
// l'horloge après chaque témoin ; cette garde exige que chaque fichier la rende
// AUSSI chez lui, pour qu'il reste juste joué seul et que le filet ne serve
// qu'au chemin d'échec.
//
// LES TROIS FORMES REFUSÉES
//
//   1. NON-RENDU — un appel `useFakeTimers()` qu'aucune restauration ne couvre :
//      ni un `afterEach`/`afterAll` qui appelle `useRealTimers()` dans un bloc
//      qui l'englobe (le module, un `describe`), ni un `try … finally` du même
//      bloc dont le `finally` l'appelle. Un `useRealTimers()` en dernière ligne
//      du témoin ne compte pas : une assertion qui lève avant le saute.
//   2. HORS-TÉMOIN — l'horloge posée au niveau du module ou dans un `beforeAll` :
//      le préchargement la rend après le premier témoin, les suivants tournent
//      donc sur une horloge que le fichier croit simulée.
//   3. FILET-RETIRÉ — `bunfig.toml` ne précharge plus
//      `fake-clock-isolation.ts`.
//
// Lit les sources par l'AST : un `useFakeTimers` écrit dans une chaîne (les
// fixtures de son propre témoin) n'est pas un appel.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntryPoint } from './lib/entry-point.mjs';

const WEB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCANNED = ['src', 'scripts'];
const TEST_RE = /\.test\.tsx?$/;
const PRELOAD = './src/test-support/fake-clock-isolation.ts';
const EXIT_HOOKS = new Set(['afterEach', 'afterAll']);

// Le témoin du filet doit LAISSER l'horloge posée pour prouver qu'il la rend.
const SANCTIONED = new Set(['src/test-support/fake-clock-isolation.test.ts']);

const requireFromWeb = createRequire(join(WEB_ROOT, 'package.json'));
const loadTypeScript = () => requireFromWeb('typescript');

const calledName = (ts, call) => {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
};

const containsCall = (ts, node, name) => {
  if (ts.isCallExpression(node) && calledName(ts, node) === name) return true;
  return ts.forEachChild(node, (child) => (containsCall(ts, child, name) ? true : undefined)) === true;
};

const restoresInExitHook = (ts, statement) =>
  ts.isExpressionStatement(statement) &&
  ts.isCallExpression(statement.expression) &&
  EXIT_HOOKS.has(calledName(ts, statement.expression)) &&
  statement.expression.arguments.some((argument) => containsCall(ts, argument, 'useRealTimers'));

const restoresInFinally = (ts, statement) =>
  ts.isTryStatement(statement) &&
  statement.finallyBlock !== undefined &&
  containsCall(ts, statement.finallyBlock, 'useRealTimers');

const ancestors = (node) => (node.parent === undefined ? [] : [node.parent, ...ancestors(node.parent)]);

const isCovered = (ts, call) =>
  ancestors(call).some((scope) => {
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) return false;
    return scope.statements.some((statement) => restoresInExitHook(ts, statement) || restoresInFinally(ts, statement));
  });

const placement = (ts, call) => {
  const chain = ancestors(call);
  const insideFunction = chain.some((node) => ts.isFunctionLike(node));
  if (!insideFunction) return 'module';
  const inBeforeAll = chain.some((node) => ts.isCallExpression(node) && calledName(ts, node) === 'beforeAll');
  return inBeforeAll ? 'beforeAll' : 'test';
};

const fakeClockCalls = (ts, node) => [
  ...(ts.isCallExpression(node) && calledName(ts, node) === 'useFakeTimers' ? [node] : []),
  ...node.getChildren().flatMap((child) => fakeClockCalls(ts, child)),
];

export const fakeClockViolations = (ts, source, fileName = 'witness.test.ts') => {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  return fakeClockCalls(ts, file).flatMap((call) => {
    const line = file.getLineAndCharacterOfPosition(call.getStart(file)).line + 1;
    const where = placement(ts, call);
    if (where !== 'test') return [{ line, form: 'hors-témoin', where }];
    return isCovered(ts, call) ? [] : [{ line, form: 'non-rendu', where }];
  });
};

export const preloadRegistered = (bunfig) => {
  const preload = bunfig.split('\n').find((line) => line.trimStart().startsWith('preload'));
  return preload !== undefined && preload.includes(`"${PRELOAD}"`);
};

const listTests = (absDir, relDir) =>
  readdirSync(absDir).flatMap((name) => {
    if (name === 'node_modules') return [];
    const abs = join(absDir, name);
    const rel = `${relDir}/${name}`;
    if (statSync(abs).isDirectory()) return listTests(abs, rel);
    return TEST_RE.test(name) ? [rel] : [];
  });

export const measure = (ts, root = WEB_ROOT) =>
  SCANNED.filter((dir) => existsSync(join(root, dir)))
    .flatMap((dir) => listTests(join(root, dir), dir))
    .filter((rel) => !SANCTIONED.has(rel))
    .flatMap((rel) => {
      const source = readFileSync(join(root, rel), 'utf8');
      if (!source.includes('useFakeTimers')) return [];
      return fakeClockViolations(ts, source, rel).map((violation) => ({ file: rel, ...violation }));
    });

const WHY = {
  'non-rendu': 'aucun afterEach/afterAll ni finally qui appelle useRealTimers() ne couvre cet appel',
  'hors-témoin': 'posée hors d’un témoin, l’horloge est rendue par le préchargement après le premier témoin',
};

export const main = (ts, root = WEB_ROOT) => {
  const bunfig = readFileSync(join(root, 'bunfig.toml'), 'utf8');
  if (!preloadRegistered(bunfig)) {
    console.error(`\n  bunfig.toml ne précharge plus ${PRELOAD} : une horloge simulée laissée posée arrêterait le run.\n`);
    return 1;
  }
  const violations = measure(ts, root);
  if (violations.length > 0) {
    console.error(`\n  ${violations.length} horloge(s) simulée(s) non rendue(s) :\n`);
    for (const v of violations) console.error(`    · ${v.file}:${v.line} — ${v.form} (${v.where}) : ${WHY[v.form]}`);
    console.error('\n  Rendre l’horloge : afterEach(() => jest.useRealTimers()) dans le describe, ou');
    console.error('  jest.useFakeTimers(); try { … } finally { jest.useRealTimers(); }.\n');
    return 1;
  }
  console.log('  Chaque horloge simulée des témoins web est rendue, et le filet est préchargé.');
  return 0;
};

const invokedDirectly = isEntryPoint({ moduleUrl: import.meta.url, invokedPath: process.argv[1] });
if (invokedDirectly) process.exit(main(loadTypeScript()));
