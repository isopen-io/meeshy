import { extname } from 'node:path';

import { parseSync } from 'vite';

import { boundAt, isNode, locate, VISITS, type Located } from './route-pattern-reads.js';
import type { AstNode } from './route-table-reach.js';

/**
 * LE LANGAGE QUE LE JUGE DE L'ADRESSE SUPPOSE (#25746, audits de #25754 et #25793).
 *
 * `route-pattern-reads.ts` exempte `Object.keys(ROUTES)` et `Object.values(ROUTES).map((r) => r.pattern)` parce que
 * ces fonctions sont celles du langage : elles ne lisent du porteur que ce que le rappel en lit. Le juge ne fait
 * confiance qu'à CELA : `Object` et `Array` eux-mêmes, `Object.keys`, `Object.values`, `Array.prototype` et les
 * parcours qu'il exempte (`VISITS`). Un module de l'application qui écrit l'un de ces noms les remplace pour toute
 * l'application, et l'exemption devient un faux vert dans un autre module : ce relevé rend chacune de ces écritures,
 * directe ou par `globalThis`, `window`, `self` ou `global` — affectation, motif d'affectation, `++`, `delete`,
 * `for…of`, et les définisseurs (`Object.defineProperty`, `defineProperties`, `assign`, `setPrototypeOf`,
 * `Reflect.set`, `defineProperty`, `deleteProperty`, `setPrototypeOf`), dont il lit la CLÉ quand la cible est
 * l'objet global ou `Object`, `Array`, `Array.prototype`. Une clé qu'il ne peut pas lire (calculée, source opaque)
 * est tenue pour l'un de ces noms. Un polyfill qui pose un AUTRE nom (`Array.prototype.at`, `Object.hasOwn`,
 * `findLast`, `toSorted`) ne touche rien de ce que le juge suppose : il n'est pas relevé. Une dépendance est tenue
 * pour le langage.
 *
 * Ce qu'il ne voit pas, écrit dans D-268 : une écriture par un alias (`const O = Object; O.values = …`), par un
 * prototype obtenu (`Object.getPrototypeOf([]).map = …`, `[].__proto__.map = …`), par un définisseur appelé
 * indirectement (`Object.assign.call`, `(0, Object.assign)`, `Reflect.apply`), par une chaîne évaluée (`eval`,
 * `new Function`), ou dans un script classique inliné dans `index.html`, qui ne passe pas par `transform`.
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

const UNKNOWN = '[…]';
const GLOBALS = new Set(['globalThis', 'window', 'self', 'global']);
const WRAPPERS = new Set(['ParenthesizedExpression', 'TSNonNullExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'TSInstantiationExpression', 'ChainExpression']);
const DEFINERS: Readonly<Record<string, Readonly<Record<string, 'key' | 'sources' | 'descriptors' | 'itself'>>>> = {
  Object: { defineProperty: 'key', defineProperties: 'descriptors', assign: 'sources', setPrototypeOf: 'itself' },
  Reflect: { set: 'key', defineProperty: 'key', deleteProperty: 'key', setPrototypeOf: 'itself' },
};
const OBJECT_READS = new Set(['keys', 'values', UNKNOWN]);

const unwrap = (node: unknown): unknown => (isNode(node) && WRAPPERS.has(node.type) ? unwrap(node['expression']) : node);

const literalKey = (node: unknown): string => {
  const bare = unwrap(node);
  return isNode(bare) && bare.type === 'Literal' && (typeof bare['value'] === 'string' || typeof bare['value'] === 'number') ? String(bare['value']) : UNKNOWN;
};

const memberKey = (member: AstNode): string => {
  const property = member['property'];
  if (!isNode(property)) return UNKNOWN;
  return member['computed'] === true ? literalKey(property) : String(property['name']);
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

/** Les clés qu'un littéral d'objet pose ; une source qui n'en est pas un, ou une clé qui ne se lit pas, en pose une inconnue. */
const objectKeys = (node: unknown): readonly string[] => {
  const bare = unwrap(node);
  if (!isNode(bare) || bare.type !== 'ObjectExpression') return [UNKNOWN];
  return (bare['properties'] as readonly unknown[]).filter(isNode).map((property) => {
    if (property.type !== 'Property') return UNKNOWN;
    if (property['computed'] === true) return literalKey(property['key']);
    const key = property['key'];
    return isNode(key) && key.type === 'Identifier' ? String(key['name']) : literalKey(key);
  });
};

/**
 * Le chemin d'une cible dans le langage, depuis l'objet global : `window.Object.values` → `Object`, `values` ;
 * `globalThis` seul → `[]` ; `null` si la cible ne part pas d'un nom global à cette position.
 */
const languagePath = (target: unknown, isGlobalAt: (name: string) => boolean): readonly string[] | null => {
  const names = chain(target);
  const [root = ''] = names;
  if (names.length === 0 || !isGlobalAt(root)) return null;
  if (root === 'Object' || root === 'Array') return names;
  if (!GLOBALS.has(root)) return null;
  const firstOwn = names.findIndex((name) => !GLOBALS.has(name));
  return firstOwn === -1 ? [] : names.slice(firstOwn);
};

/** Un chemin que le juge de l'adresse tient pour le langage : `Object`, `Array`, `Object.keys`, `Object.values`, `Array.prototype` et ses parcours. */
const trusted = (path: readonly string[]): boolean => {
  const [head, key = '', method = ''] = path;
  if (head === UNKNOWN) return true;
  if (head === 'Object') return path.length === 1 || (path.length === 2 && OBJECT_READS.has(key));
  if (head !== 'Array') return false;
  const prototype = key === 'prototype' || key === UNKNOWN;
  return path.length === 1 || (path.length === 2 && prototype) || (path.length === 3 && prototype && (VISITS.has(method) || method === UNKNOWN));
};

/** Ce qu'un nœud écrit : une cible entière (`keys` nul), ou les clés qu'un définisseur pose sur sa cible. */
type Write = { readonly target: unknown; readonly keys: readonly string[] | null };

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

const whole = (targets: readonly unknown[]): readonly Write[] => targets.map((target) => ({ target, keys: null }));

const definerWrites = (call: AstNode): readonly Write[] => {
  const [owner = '', method = '', ...rest] = chain(call['callee']);
  const kind = rest.length === 0 ? DEFINERS[owner]?.[method] : undefined;
  const [target, ...others] = call['arguments'] as readonly unknown[];
  if (kind === undefined || target === undefined) return [];
  switch (kind) {
    case 'itself':
      return [{ target, keys: null }];
    case 'key':
      return [{ target, keys: [literalKey(others[0])] }];
    case 'descriptors':
      return [{ target, keys: objectKeys(others[0]) }];
    case 'sources':
      return [{ target, keys: others.flatMap(objectKeys) }];
  }
};

const writes = (node: AstNode): readonly Write[] => {
  switch (node.type) {
    case 'AssignmentExpression':
      return whole(assigned(node['left']));
    case 'ForInStatement':
    case 'ForOfStatement':
      return isNode(node['left']) && node['left'].type !== 'VariableDeclaration' ? whole(assigned(node['left'])) : [];
    case 'UpdateExpression':
      return whole([node['argument']]);
    case 'UnaryExpression':
      return node['operator'] === 'delete' ? whole([node['argument']]) : [];
    case 'CallExpression':
      return definerWrites(node);
    default:
      return [];
  }
};

const rewritesAt = (code: string, { node, ancestors }: Located, bound: (name: string, ancestors: readonly AstNode[]) => boolean): readonly string[] => {
  const isGlobalAt = (name: string): boolean => !bound(name, ancestors);
  return writes(node).flatMap(({ target, keys }) => {
    const path = languagePath(target, isGlobalAt);
    if (path === null || !isNode(target)) return [];
    const text = code.slice(target.start, target.end);
    if (keys === null) return trusted(path) ? [text] : [];
    return keys.filter((key) => trusted([...path, key])).map((key) => `${text}.${key}`);
  });
};

/** Les écritures d'un module de l'application sur ce que le juge de l'adresse tient pour le langage, telles qu'écrites. */
export function builtinRewrites(code: string, id: string): readonly string[] {
  const bare = id.split('?')[0] ?? id;
  const lang = LANG[extname(bare)];
  if (lang === undefined || bare.startsWith('\0') || bare.includes('/node_modules/') || !/\b(?:Object|Array|globalThis|window|self|global)\b/.test(code)) return [];
  const parsed = parseSync(bare, code, { sourceType: 'module', lang });
  if (parsed.errors.length > 0) return [];
  const located = locate(parsed.program as unknown as AstNode);
  const bound = boundAt(located);
  return located.flatMap((entry) => rewritesAt(code, entry, bound));
}
