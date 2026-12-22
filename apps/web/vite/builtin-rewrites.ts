import { extname } from 'node:path';

import { parseSync } from 'vite';

import { boundAt, isBinding, isNode, locate, VISITS, type Located } from './route-pattern-reads.js';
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
 * l'objet global ou `Object`, `Array`, `Array.prototype` — un littéral, un gabarit sans expression, un symbole, ou un
 * `const` du niveau module lié une seule fois, sous toutes les formes de clé (`keyReaderOf`). Une clé qu'il ne peut pas
 * lire (calculée, importée, source opaque) est tenue pour l'un de ces noms ; un symbole ne nomme rien de l'objet global,
 * et comme il le croit, il relève aussi l'écriture de `Symbol` et `Symbol.for` (audit de #25839). Un polyfill
 * qui pose un AUTRE nom (`Array.prototype.at`, `Object.hasOwn`, `findLast`, `toSorted`) ne touche rien de ce que
 * le juge suppose : il n'est pas relevé. Une dépendance est tenue pour le langage.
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
const SYMBOL = '[symbole]';
const GLOBALS = new Set(['globalThis', 'window', 'self', 'global']);
const WRAPPERS = new Set(['ParenthesizedExpression', 'TSNonNullExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'TSInstantiationExpression', 'ChainExpression']);
const DEFINERS: Readonly<Record<string, Readonly<Record<string, 'key' | 'sources' | 'descriptors' | 'itself'>>>> = {
  Object: { defineProperty: 'key', defineProperties: 'descriptors', assign: 'sources', setPrototypeOf: 'itself' },
  Reflect: { set: 'key', defineProperty: 'key', deleteProperty: 'key', setPrototypeOf: 'itself' },
};
const OBJECT_READS = new Set(['keys', 'values', UNKNOWN]);
const SYMBOL_READS = new Set(['for', UNKNOWN]);
const LANGUAGE = new Set(['Object', 'Array', 'Symbol']);
/**
 * Un module qui ne nomme aucune racine du relevé (le langage ou l'objet global) n'en écrit aucune : il n'est pas lu
 * (#25853). Un identifiant peut s'écrire par échappement Unicode (`\u0053ymbol`, `\u{53}ymbol`) : l'arbre le décode,
 * pas le texte. Tout module qui contient `\u` est donc lu (#25868).
 */
const NAMES_A_ROOT = new RegExp(`\\b(?:${[...LANGUAGE, ...GLOBALS].join('|')})\\b|\\\\u`);

const unwrap = (node: unknown): unknown => (isNode(node) && WRAPPERS.has(node.type) ? unwrap(node['expression']) : node);

/** La valeur d'un littéral de clé : une chaîne, un nombre, ou un gabarit sans expression (`\`__meeshy\``). */
const literalValue = (node: unknown): string | null => {
  const bare = unwrap(node);
  if (!isNode(bare)) return null;
  if (bare.type === 'Literal') return typeof bare['value'] === 'string' || typeof bare['value'] === 'number' ? String(bare['value']) : null;
  if (bare.type !== 'TemplateLiteral' || (bare['expressions'] as readonly unknown[]).length > 0) return null;
  const [quasi] = bare['quasis'] as readonly unknown[];
  const cooked: unknown = isNode(quasi) ? (quasi['value'] as { readonly cooked?: unknown } | undefined)?.cooked : null;
  return typeof cooked === 'string' ? cooked : null;
};

/** `Symbol(…)` ou `Symbol.for(…)` du langage : une clé qui ne nomme aucune propriété de l'objet global. */
const isSymbolCall = (node: unknown): boolean => {
  const bare = unwrap(node);
  if (!isNode(bare) || bare.type !== 'CallExpression') return false;
  const callee = unwrap(bare['callee']);
  if (!isNode(callee)) return false;
  if (callee.type === 'Identifier') return callee['name'] === 'Symbol';
  const object = unwrap(callee['object']);
  const property = callee['property'];
  return callee.type === 'MemberExpression' && callee['computed'] !== true && isNode(object) && object['name'] === 'Symbol' && isNode(property) && property['name'] === 'for';
};

/** Ce qu'une clé nomme, tel que le relevé sait le lire ; `UNKNOWN` pour une clé illisible, `SYMBOL` pour un symbole. */
type KeyReader = (node: unknown) => string;

/** Les noms que les importations d'un module lient, `import type` compris : `locate` ne parcourt pas les importations. */
const importedNames = (located: readonly Located[]): readonly string[] => {
  const root = located[0]?.node;
  const statements = root !== undefined && Array.isArray(root['body']) ? (root['body'] as readonly unknown[]).filter(isNode) : [];
  return statements
    .filter((statement) => statement.type === 'ImportDeclaration')
    .flatMap((statement) => (Array.isArray(statement['specifiers']) ? (statement['specifiers'] as readonly unknown[]).filter(isNode) : []))
    .flatMap((specifier) => (isNode(specifier['local']) ? [String(specifier['local']['name'])] : []));
};

/** Un `const` posé au NIVEAU MODULE, exporté ou non : sa portée englobe toute référence du module. */
const isModuleConst = (ancestors: readonly AstNode[]): boolean => {
  const [holder, declaration, ...outer] = [...ancestors].reverse();
  const [parent, grand] = outer;
  if (holder?.type !== 'VariableDeclarator' || declaration?.['kind'] !== 'const') return false;
  return parent?.type === 'Program' || (parent?.type === 'ExportNamedDeclaration' && grand?.type === 'Program');
};

/**
 * Le lecteur de clés d'un module, SITE UNIQUE de toutes les formes de clé (`Reflect.set`, `defineProperty`,
 * `globalThis[K]`, `{ [K]: … }`) : un littéral, un gabarit sans expression, un symbole (`Symbol(…)`, `Symbol.for(…)`)
 * ou une constante qui vaut l'un d'eux. Une constante ne se lit que si toute référence de son nom la désigne : un
 * `const` du NIVEAU MODULE, son nom lié UNE seule fois dans tout le module, importations (`import type` compris)
 * comprises (audit de #25839). Une constante d'un bloc ou d'une fonction, un nom lié deux fois, par `let`, importé ou
 * calculé reste une clé illisible. Un `Symbol` déclaré ou importé par le module n'est pas celui du langage : ses appels
 * restent illisibles ; la réécriture de celui du langage est relevée (`trusted`).
 */
const keyReaderOf = (located: readonly Located[]): KeyReader => {
  const bindings = located.filter(({ node, ancestors }) => node.type === 'Identifier' && isBinding(node, ancestors));
  const names = [...bindings.map(({ node }) => String(node['name'])), ...importedNames(located)];
  const counts = names.reduce((map, name) => map.set(name, (map.get(name) ?? 0) + 1), new Map<string, number>());
  const symbolIsLanguage = !counts.has('Symbol');
  const valueOf = (node: unknown): string | null => literalValue(node) ?? (symbolIsLanguage && isSymbolCall(node) ? SYMBOL : null);
  const constants = new Map(
    bindings.flatMap(({ node, ancestors }): ReadonlyArray<readonly [string, string]> => {
      const declarator = ancestors[ancestors.length - 1];
      const value = isModuleConst(ancestors) && declarator?.['id'] === node ? valueOf(declarator['init']) : null;
      return value === null || counts.get(String(node['name'])) !== 1 ? [] : [[String(node['name']), value] as const];
    }),
  );
  return (node) => {
    const bare = unwrap(node);
    return isNode(bare) && bare.type === 'Identifier' ? (constants.get(String(bare['name'])) ?? UNKNOWN) : (valueOf(bare) ?? UNKNOWN);
  };
};

const memberKey = (member: AstNode, keyOf: KeyReader): string => {
  const property = member['property'];
  if (!isNode(property)) return UNKNOWN;
  return member['computed'] === true ? keyOf(property) : String(property['name']);
};

/** Les noms d'une chaîne de membres depuis sa racine : `globalThis.Object.keys` → `globalThis`, `Object`, `keys`. */
const chain = (node: unknown, keyOf: KeyReader): readonly string[] => {
  const bare = unwrap(node);
  if (!isNode(bare)) return [];
  if (bare.type === 'Identifier') return [String(bare['name'])];
  if (bare.type !== 'MemberExpression') return [];
  const head = chain(bare['object'], keyOf);
  return head.length === 0 ? [] : [...head, memberKey(bare, keyOf)];
};

/** Les clés qu'un littéral d'objet pose ; une source qui n'en est pas un, ou une clé qui ne se lit pas, en pose une inconnue. */
const objectKeys = (node: unknown, keyOf: KeyReader): readonly string[] => {
  const bare = unwrap(node);
  if (!isNode(bare) || bare.type !== 'ObjectExpression') return [UNKNOWN];
  return (bare['properties'] as readonly unknown[]).filter(isNode).map((property) => {
    if (property.type !== 'Property') return UNKNOWN;
    const key = property['key'];
    return property['computed'] !== true && isNode(key) && key.type === 'Identifier' ? String(key['name']) : keyOf(key);
  });
};

/**
 * Le chemin d'une cible dans le langage, depuis l'objet global : `window.Object.values` → `Object`, `values` ;
 * `globalThis` seul → `[]` ; `null` si la cible ne part pas d'un nom global à cette position.
 */
const languagePath = (target: unknown, isGlobalAt: (name: string) => boolean, keyOf: KeyReader): readonly string[] | null => {
  const names = chain(target, keyOf);
  const [root = ''] = names;
  if (names.length === 0 || !isGlobalAt(root)) return null;
  if (LANGUAGE.has(root)) return names;
  if (!GLOBALS.has(root)) return null;
  const firstOwn = names.findIndex((name) => !GLOBALS.has(name));
  return firstOwn === -1 ? [] : names.slice(firstOwn);
};

/**
 * Un chemin que le juge de l'adresse tient pour le langage : `Object`, `Array`, `Object.keys`, `Object.values`,
 * `Array.prototype` et ses parcours — et `Symbol`, `Symbol.for`, que le lecteur de clés croit (audit de #25839). Un symbole posé sur l'objet global ne nomme ni `Object` ni `Array` ; posé
 * sous l'un d'eux (`Array.prototype[Symbol.iterator]`), il reste une clé que le relevé ne sait pas exclure.
 */
const trusted = (path: readonly string[]): boolean => {
  const [head, key = '', method = ''] = path.map((name, at) => (at > 0 && name === SYMBOL ? UNKNOWN : name));
  if (head === UNKNOWN) return true;
  if (head === 'Object') return path.length === 1 || (path.length === 2 && OBJECT_READS.has(key));
  if (head === 'Symbol') return path.length === 1 || (path.length === 2 && SYMBOL_READS.has(key));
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

const definerWrites = (call: AstNode, keyOf: KeyReader): readonly Write[] => {
  const [owner = '', method = '', ...rest] = chain(call['callee'], keyOf);
  const kind = rest.length === 0 ? DEFINERS[owner]?.[method] : undefined;
  const [target, ...others] = call['arguments'] as readonly unknown[];
  if (kind === undefined || target === undefined) return [];
  switch (kind) {
    case 'itself':
      return [{ target, keys: null }];
    case 'key':
      return [{ target, keys: [keyOf(others[0])] }];
    case 'descriptors':
      return [{ target, keys: objectKeys(others[0], keyOf) }];
    case 'sources':
      return [{ target, keys: others.flatMap((source) => objectKeys(source, keyOf)) }];
  }
};

const writes = (node: AstNode, keyOf: KeyReader): readonly Write[] => {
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
      return definerWrites(node, keyOf);
    default:
      return [];
  }
};

type Module = { readonly code: string; readonly bound: (name: string, ancestors: readonly AstNode[]) => boolean; readonly keyOf: KeyReader };

const rewritesAt = ({ code, bound, keyOf }: Module, { node, ancestors }: Located): readonly string[] => {
  const isGlobalAt = (name: string): boolean => !bound(name, ancestors);
  return writes(node, keyOf).flatMap(({ target, keys }) => {
    const path = languagePath(target, isGlobalAt, keyOf);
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
  if (lang === undefined || bare.startsWith('\0') || bare.includes('/node_modules/') || !NAMES_A_ROOT.test(code)) return [];
  const parsed = parseSync(bare, code, { sourceType: 'module', lang });
  if (parsed.errors.length > 0) return [];
  const located = locate(parsed.program as unknown as AstNode);
  const module: Module = { code, bound: boundAt(located), keyOf: keyReaderOf(located) };
  return located.flatMap((entry) => rewritesAt(module, entry));
}
