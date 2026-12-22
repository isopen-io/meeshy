import { extname } from 'node:path';

import { parseSync } from 'vite';

import {
  climb,
  holderReadsOnlyPatterns,
  isDeclaration,
  isNode,
  isReference,
  locate,
  nameReadsOnlyPattern,
  referenceIndex,
  routeReadsOnlyPattern,
  staticKey,
  takesOnlyPattern,
  type Located,
  type References,
} from './route-pattern-reads.js';
import type { AstNode } from './route-table-reach.js';

/**
 * CE QU'UN MODULE LIT D'UN PORTEUR DE ROUTES DE LA TABLE (#25664, second audit de #25662).
 *
 * La table exporte `ROUTES` pour qu'on y lise des ADRESSES (`ROUTES.x.pattern`, `Object.values(ROUTES)` pour
 * les compiler). Un module qui y prend la ROUTE elle-même — `ROUTES.adminUsers.screen()`, `const { adminUsers }
 * = ROUTES`, `table.ROUTES['adminUsers']` — en appelle le chargeur sans qu'aucune arête du graphe ne le dise :
 * la table ne se suit que par ses arêtes statiques. Ces lectures se relèvent ici, sur le texte ÉCRIT de chaque
 * module, et le verdict (`admin-reach.ts`) refuse celles d'une route d'administration par un module public.
 * Une clé CALCULÉE (`ROUTES[k]`) est une donnée d'exécution, comme `preload(k)` : elle n'est pas relevée (D-268).
 *
 * L'adresse se juge sur l'USAGE (#25732) : `ROUTES.x!.pattern`, `(ROUTES.x as R).pattern`, `const { pattern } =
 * ROUTES.x` ou `Object.values(ROUTES).map((r) => r.pattern)` ne prennent que l'adresse (`route-pattern-reads.ts`).
 * Un alias (`const r = ROUTES`), la table chargée par `import()` littéral et le porteur pris EN ENTIER (parcouru,
 * passé à une fonction) sont relevés comme le reste.
 *
 * Ce qui SORT du module se prend en entier (#25746) : un porteur ou l'espace de noms dont une liaison est exportée
 * (`export const R = ROUTES`, `export { ROUTES }`, `export default ROUTES`, `export const T = t`) ou lisible sans
 * être nommée (`eval` direct), et la table réexportée (`export { ROUTES } from …`, `export * from …`). Ses usages
 * dans les autres modules ne se lisent pas ici : comme `export default ROUTES`, l'export est une lecture entière.
 */
export type HolderAccess = { readonly importer: string; readonly holder: string; readonly key: string | null };

type ResolveFn = (specifier: string, importer: string) => Promise<{ readonly id: string } | null>;

const name = (node: unknown): string | null => {
  if (!isNode(node)) return null;
  if (node.type === 'Identifier') return String(node['name']);
  return node.type === 'Literal' && typeof node['value'] === 'string' ? node['value'] : null;
};

const LANG: Readonly<Record<string, 'js' | 'jsx' | 'ts' | 'tsx'>> = { '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx', '.jsx': 'jsx' };

/** Tout porteur de la table : un espace de noms parcouru en entier peut en rendre n'importe lequel. */
export const ANY_HOLDER = '*';

/**
 * Un nom qui désigne un porteur (`ROUTES`, son alias, le porteur déstructuré d'un `import()`) ou l'espace de noms
 * de la table (`import * as t`, `import(…).then((t) => …)`, `await import(…)`). `scope` borne un nom lié dans une
 * fonction ; `null`, tout le module.
 */
type Local = { readonly name: string; readonly holder: string | null; readonly scope: AstNode | null };

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

const enclosingScope = (ancestors: readonly AstNode[]): AstNode | null => [...ancestors].reverse().find((node) => FUNCTIONS.has(node.type)) ?? null;

const lookup = (locals: readonly Local[], name: string, ancestors: readonly AstNode[]): Local | null =>
  locals.find((local) => local.name === name && (local.scope === null || ancestors.includes(local.scope))) ?? null;

/** L'expression nue sous ses enveloppes (`(…)`, `!`, `as`, `satisfies`). */
const unwrap = (node: unknown): unknown =>
  isNode(node) && ['ParenthesizedExpression', 'TSNonNullExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion'].includes(node.type) ? unwrap(node['expression']) : node;

/** Le porteur ou l'espace de noms que désigne une expression : `L`, `NS`, `NS.L`. */
const designates = (node: unknown, ancestors: readonly AstNode[], locals: readonly Local[]): { readonly holder: string | null } | null => {
  const bare = unwrap(node);
  if (!isNode(bare)) return null;
  if (bare.type === 'Identifier') return lookup(locals, String(bare['name']), ancestors);
  if (bare.type !== 'MemberExpression') return null;
  const object = unwrap(bare['object']);
  const namespace = isNode(object) && object.type === 'Identifier' ? lookup(locals, String(object['name']), ancestors) : null;
  const key = staticKey(bare);
  return namespace !== null && namespace.holder === null && key !== null ? { holder: key } : null;
};

/** Ce qu'une déstructuration lie : `{ ROUTES }` d'un espace de noms, `{ ROUTES: R }`. */
const destructured = (pattern: AstNode, scope: AstNode | null): readonly Local[] =>
  (Array.isArray(pattern['properties']) ? (pattern['properties'] as readonly unknown[]).filter(isNode) : []).flatMap((property) => {
    const key = property['computed'] === true ? null : name(property['key']);
    const value = unwrap(property['value']);
    return key !== null && isNode(value) && value.type === 'Identifier' ? [{ name: String(value['name']), holder: key, scope }] : [];
  });

/** Ce qu'un `import()` littéral de la table lie : `const t = await import(…)`, `.then((t) => …)`, `.then(({ ROUTES }) => …)`. */
function dynamicLocals(located: Located): readonly Local[] | null {
  const { node: seen, parent, above } = climb(located.node, located.ancestors);
  const awaited = parent !== null && parent.type === 'AwaitExpression' ? climb(parent, above) : null;
  if (awaited !== null && awaited.parent !== null && awaited.parent.type === 'VariableDeclarator' && awaited.parent['init'] === awaited.node) {
    const id = awaited.parent['id'];
    const scope = enclosingScope(awaited.above);
    if (isNode(id) && id.type === 'Identifier') return [{ name: String(id['name']), holder: null, scope }];
    return isNode(id) && id.type === 'ObjectPattern' ? destructured(id, scope) : null;
  }
  if (parent === null || parent.type !== 'MemberExpression' || parent['object'] !== seen || staticKey(parent) !== 'then') return null;
  const call = above[above.length - 1];
  const callback = call !== undefined && call.type === 'CallExpression' && call['callee'] === parent ? (call['arguments'] as readonly unknown[])[0] : null;
  if (!isNode(callback) || !FUNCTIONS.has(callback.type)) return null;
  const first = (Array.isArray(callback['params']) ? (callback['params'] as readonly unknown[]) : [])[0];
  if (isNode(first) && first.type === 'Identifier') return [{ name: String(first['name']), holder: null, scope: callback }];
  return isNode(first) && first.type === 'ObjectPattern' ? destructured(first, callback) : null;
}

/** Les alias d'un porteur ou de l'espace de noms (`const r = ROUTES`, `const s = r`, `const { ROUTES: R } = t`), jusqu'au point fixe. */
function withAliases(locals: readonly Local[], located: readonly Located[]): readonly Local[] {
  const found = located.flatMap(({ node, ancestors }): readonly Local[] => {
    if (node.type !== 'VariableDeclarator') return [];
    const target = designates(node['init'], ancestors, locals);
    const id = node['id'];
    if (target === null || !isNode(id)) return [];
    const scope = enclosingScope(ancestors);
    if (id.type === 'Identifier') return [{ name: String(id['name']), holder: target.holder, scope }];
    return target.holder === null && id.type === 'ObjectPattern' ? destructured(id, scope) : [];
  });
  const fresh = found.filter((alias) => !locals.some((local) => local.name === alias.name && local.scope === alias.scope));
  return fresh.length === 0 ? locals : withAliases([...locals, ...fresh], located);
}

type Read = { readonly holder: string; readonly key: string | null; readonly pattern: boolean };

/** Ce qu'une déstructuration du porteur prend : chaque route, adresse seule ou non ; un reste prend tout. */
const destructuredReads = (pattern: AstNode, holder: string, all: References): readonly Read[] =>
  (Array.isArray(pattern['properties']) ? (pattern['properties'] as readonly unknown[]).filter(isNode) : []).flatMap((property): readonly Read[] => {
    if (property.type === 'RestElement') return [{ holder, key: null, pattern: false }];
    const key = property['computed'] === true ? null : name(property['key']);
    if (key === null) return [];
    const value = isNode(property['value']) && property['value'].type === 'AssignmentPattern' ? property['value']['left'] : property['value'];
    if (takesOnlyPattern(value)) return [{ holder, key, pattern: true }];
    return [{ holder, key, pattern: isNode(value) && value.type === 'Identifier' && nameReadsOnlyPattern(String(value['name']), value, all) }];
  });

/** Ce que lit un usage du porteur `holder` : une route (`.x`), une déstructuration, ses seules adresses, ou tout. */
function holderUse(located: Located, holder: string, all: References): readonly Read[] {
  const { node: seen, parent, above } = climb(located.node, located.ancestors);
  if (parent !== null && parent.type === 'MemberExpression' && parent['object'] === seen) {
    const key = staticKey(parent);
    return key === null ? [] : [{ holder, key, pattern: routeReadsOnlyPattern(parent, above, all) }];
  }
  if (parent !== null && parent.type === 'VariableDeclarator' && parent['init'] === seen) {
    const id = parent['id'];
    if (isNode(id) && id.type === 'Identifier') return [];
    if (isNode(id) && id.type === 'ObjectPattern') return destructuredReads(id, holder, all);
  }
  return holderReadsOnlyPatterns(located.node, located.ancestors, all) ? [] : [{ holder, key: null, pattern: false }];
}

/** L'usage de l'espace de noms lui-même : `t.L` est un porteur, `t[k]` une donnée d'exécution, le reste le prend entier. */
function namespaceUse(located: Located): readonly Read[] {
  const { node: seen, parent } = climb(located.node, located.ancestors);
  if (parent !== null && parent.type === 'MemberExpression' && parent['object'] === seen) return [];
  if (parent !== null && parent.type === 'VariableDeclarator' && parent['init'] === seen) return [];
  return [{ holder: ANY_HOLDER, key: null, pattern: false }];
}

/** Un porteur ou l'espace de noms dont une liaison sort du module (exportée, ou lisible par `eval`) : pris en entier. */
const escapingLocals = (locals: readonly Local[], all: References): readonly Read[] =>
  locals.filter(({ name }) => all.of(name) === null).map(({ holder }) => ({ holder: holder ?? ANY_HOLDER, key: null, pattern: false }));

/** La table réexportée : `export { ROUTES as R } from …` rend ce porteur, `export * from …` et `export * as T from …` tous. */
const reexportReads = (statement: AstNode): readonly Read[] => {
  if (statement.type === 'ExportAllDeclaration') return [{ holder: ANY_HOLDER, key: null, pattern: false }];
  const specifiers = Array.isArray(statement['specifiers']) ? (statement['specifiers'] as readonly unknown[]).filter(isNode) : [];
  return specifiers.flatMap((specifier): readonly Read[] => {
    const holder = name(specifier['local']);
    return holder === null ? [] : [{ holder, key: null, pattern: false }];
  });
};

function reads(located: readonly Located[], locals: readonly Local[], all: References): readonly Read[] {
  return located.flatMap((entry): readonly Read[] => {
    const { node, ancestors } = entry;
    const parent = ancestors[ancestors.length - 1];
    if ((node.type === 'Identifier' || node.type === 'JSXIdentifier') && isReference(node, parent)) {
      const local = isDeclaration(node, ancestors) ? null : lookup(locals, String(node['name']), ancestors);
      if (local === null) return [];
      return local.holder === null ? namespaceUse(entry) : holderUse(entry, local.holder, all);
    }
    if (node.type !== 'MemberExpression') return [];
    const target = designates(node, ancestors, locals);
    return target === null || target.holder === null || unwrap(node) !== node ? [] : holderUse(entry, target.holder, all);
  });
}

/**
 * Les routes qu'un module lit d'un porteur de la table, hors de leur adresse. `key: null` : le porteur pris en
 * entier (parcouru, passé à une fonction, déstructuré avec un reste) ; `holder: '*'`, l'espace de noms entier.
 */
export async function holderAccesses(code: string, id: string, tableId: string, resolveId: ResolveFn): Promise<ReadonlyArray<{ readonly holder: string; readonly key: string | null }>> {
  const bare = id.split('?')[0] ?? id;
  const tableStem = (tableId.split('/').pop() ?? tableId).replace(/\.[cm]?[jt]sx?$/, '');
  if (bare === tableId || !code.includes(tableStem)) return [];
  const parsed = parseSync(bare, code, { sourceType: 'module', lang: LANG[extname(bare)] ?? 'js' });
  if (parsed.errors.length > 0) return [];
  const program = parsed.program as unknown as AstNode;
  const fromTable = async (source: unknown): Promise<boolean> => {
    const specifier = name(source);
    const resolved = specifier === null ? null : ((await resolveId(specifier, id))?.id ?? null);
    return (resolved?.split('?')[0] ?? null) === tableId;
  };
  const statements = (Array.isArray(program['body']) ? (program['body'] as readonly unknown[]) : []).filter(isNode);
  const imports = await Promise.all(statements.filter((s) => s.type === 'ImportDeclaration').map(async (s) => ((await fromTable(s['source'])) ? s : null)));
  const reexported = await Promise.all(
    statements
      .filter((s) => s.type === 'ExportAllDeclaration' || (s.type === 'ExportNamedDeclaration' && isNode(s['source'])))
      .map(async (s) => ((await fromTable(s['source'])) ? reexportReads(s) : [])),
  );
  const specifiers = imports.filter(isNode).flatMap((statement) => (Array.isArray(statement['specifiers']) ? (statement['specifiers'] as readonly unknown[]).filter(isNode) : []));
  const located = locate(program);
  const dynamic = await Promise.all(located.filter(({ node }) => node.type === 'ImportExpression').map(async (entry) => ((await fromTable(entry.node['source'])) ? entry : null)));
  const dynamicBindings = dynamic.flatMap((entry) => (entry === null ? [] : [{ entry, locals: dynamicLocals(entry) }]));
  const statics: readonly Local[] = specifiers.flatMap((s): readonly Local[] => {
    if (s.type === 'ImportSpecifier') return [{ name: name(s['local']) ?? '', holder: name(s['imported']) ?? '', scope: null }];
    return s.type === 'ImportNamespaceSpecifier' ? [{ name: name(s['local']) ?? '', holder: null, scope: null }] : [];
  });
  const opaque: readonly Read[] = [
    ...(dynamicBindings.some(({ locals }) => locals === null) ? [{ holder: ANY_HOLDER, key: null, pattern: false }] : []),
    ...reexported.flat(),
  ];
  const bound = [...statics, ...dynamicBindings.flatMap(({ locals }) => locals ?? [])];
  const locals = bound.length === 0 ? [] : withAliases(bound, located);
  const all = referenceIndex(located);
  const found = bound.length === 0 ? opaque : [...opaque, ...escapingLocals(locals, all), ...reads(located, locals, all)];
  const taken = found.filter(({ pattern }) => !pattern).map(({ holder, key }) => ({ holder, key }));
  return [...new Map(taken.map((read) => [JSON.stringify([read.holder, read.key]), read])).values()];
}
