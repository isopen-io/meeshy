import { extname } from 'node:path';

import { parseSync } from 'vite';

import { declaredNames, isNode, locate } from './route-pattern-reads.js';
import type { AstNode } from './route-table-reach.js';

/**
 * LE LANGAGE QUE LE JUGE DE L'ADRESSE SUPPOSE (#25746, audit de #25754).
 *
 * `route-pattern-reads.ts` exempte `Object.keys(ROUTES)` et `Object.values(ROUTES).map((r) => r.pattern)` parce que
 * ces fonctions sont celles du langage : elles ne lisent du porteur que ce que le rappel en lit. Un module qui les
 * RÉÉCRIT (`Object.values = …`, `Array.prototype.map = …`, `Object.defineProperty(Object, 'values', …)`) les
 * remplace pour toute l'application, et l'exemption devient un faux vert dans un autre module. Ce relevé lit chaque
 * module de l'application (une dépendance est tenue pour le langage) et rend chaque écriture dont la cible part
 * d'`Object` ou d'`Array` du langage, directement ou par `globalThis`, `window`, `self` ou `global`.
 *
 * Ce qu'il ne voit pas, écrit dans D-268 : une écriture par un alias (`const O = Object; O.values = …`), par un
 * prototype obtenu (`Object.getPrototypeOf([]).map = …`) ou par une clé calculée.
 */
const LANG: Readonly<Record<string, 'js' | 'jsx' | 'ts' | 'tsx'>> = {
  '.ts': 'ts',
  '.mts': 'ts',
  '.cts': 'ts',
  '.tsx': 'tsx',
  '.jsx': 'jsx',
  '.js': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
};

const BUILTINS = new Set(['Object', 'Array']);
const GLOBALS = new Set(['globalThis', 'window', 'self', 'global']);
const WRAPPERS = new Set(['ParenthesizedExpression', 'TSNonNullExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'TSInstantiationExpression']);
const DEFINERS: Readonly<Record<string, ReadonlySet<string>>> = {
  Object: new Set(['defineProperty', 'defineProperties', 'assign', 'setPrototypeOf']),
  Reflect: new Set(['set', 'defineProperty', 'deleteProperty', 'setPrototypeOf']),
};

const unwrap = (node: unknown): unknown => (isNode(node) && WRAPPERS.has(node.type) ? unwrap(node['expression']) : node);

const memberKey = (member: AstNode): string => {
  const property = member['property'];
  if (!isNode(property)) return '[…]';
  if (member['computed'] !== true) return String(property['name']);
  return property.type === 'Literal' ? String(property['value']) : '[…]';
};

/** Les noms d'une chaîne de membres depuis sa racine : `globalThis.Object.keys` → `globalThis`, `Object`, `keys`. */
const chain = (node: unknown): readonly string[] => {
  const bare = unwrap(node);
  if (!isNode(bare)) return [];
  if (bare.type === 'Identifier') return [String(bare['name'])];
  if (bare.type !== 'MemberExpression') return [];
  const head = chain(bare['object']);
  return head.length === 0 ? [] : [...head, memberKey(bare)];
};

/** Une cible qui part d'`Object` ou d'`Array` du langage. */
const touchesLanguage = (node: unknown, isGlobal: (name: string) => boolean): boolean => {
  const [root = '', next = ''] = chain(node);
  if (!isGlobal(root)) return false;
  return BUILTINS.has(root) || (GLOBALS.has(root) && BUILTINS.has(next));
};

/** Les cibles d'une affectation, motifs de déstructuration compris. */
const assigned = (target: unknown): readonly unknown[] => {
  const bare = unwrap(target);
  if (!isNode(bare)) return [];
  switch (bare.type) {
    case 'ObjectPattern':
      return (bare['properties'] as readonly unknown[]).filter(isNode).flatMap((p) => assigned(p.type === 'RestElement' ? p['argument'] : p['value']));
    case 'ArrayPattern':
      return (bare['elements'] as readonly unknown[]).flatMap(assigned);
    case 'AssignmentPattern':
      return assigned(bare['left']);
    case 'RestElement':
      return assigned(bare['argument']);
    default:
      return [target];
  }
};

/** Ce qu'un nœud écrit : la cible d'une affectation, d'un `++`, d'un `delete`, ou le premier argument d'un définisseur. */
const writes = (node: AstNode): readonly unknown[] => {
  switch (node.type) {
    case 'AssignmentExpression':
      return assigned(node['left']);
    case 'ForInStatement':
    case 'ForOfStatement':
      return isNode(node['left']) && node['left'].type !== 'VariableDeclaration' ? assigned(node['left']) : [];
    case 'UpdateExpression':
      return [node['argument']];
    case 'UnaryExpression':
      return node['operator'] === 'delete' ? [node['argument']] : [];
    case 'CallExpression': {
      const [owner = '', method = '', ...rest] = chain(node['callee']);
      return rest.length === 0 && DEFINERS[owner]?.has(method) === true ? [(node['arguments'] as readonly unknown[])[0]] : [];
    }
    default:
      return [];
  }
};

/** Les écritures d'un module de l'application sur `Object` ou `Array` du langage, telles qu'écrites. */
export function builtinRewrites(code: string, id: string): readonly string[] {
  const bare = id.split('?')[0] ?? id;
  const lang = LANG[extname(bare)];
  if (lang === undefined || bare.startsWith('\0') || bare.includes('/node_modules/') || !/\b(?:Object|Array)\b/.test(code)) return [];
  const parsed = parseSync(bare, code, { sourceType: 'module', lang });
  if (parsed.errors.length > 0) return [];
  const located = locate(parsed.program as unknown as AstNode);
  const declared = declaredNames(located);
  const isGlobal = (name: string): boolean => !declared.has(name);
  return located.flatMap(({ node }) =>
    writes(node).flatMap((target) => (isNode(target) && touchesLanguage(target, isGlobal) ? [code.slice(target.start, target.end)] : [])),
  );
}
