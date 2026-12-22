import type { AstNode } from './route-table-reach.js';

/**
 * CE QUI NE LIT QUE L'ADRESSE D'UNE ROUTE (#25732, audit de #25731) — jugé sur l'USAGE, jamais sur une forme.
 *
 * `ROUTES.x.pattern` n'est qu'une écriture parmi d'autres : `ROUTES.x!.pattern`, `(ROUTES.x as R).pattern`,
 * `const { pattern } = ROUTES.x`, `const u = ROUTES.x; u.pattern`, ou le porteur parcouru pour ses seules
 * adresses (`Object.values(ROUTES).map((r) => r.pattern)`). Chacune ne prend que l'adresse ; toute autre lecture
 * (un chargeur, la route rendue, le porteur passé à une fonction) prend la route entière.
 *
 * Le jugement est conservateur : ce qu'il ne reconnaît pas est une lecture de la route entière.
 */
export type Located = { readonly node: AstNode; readonly ancestors: readonly AstNode[] };

export const isNode = (value: unknown): value is AstNode =>
  typeof value === 'object' && value !== null && typeof (value as { readonly type?: unknown }).type === 'string';

const kids = (node: AstNode): readonly AstNode[] =>
  Object.values(node).flatMap((value) => (Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : []));

const WRAPPERS = new Set(['ParenthesizedExpression', 'TSNonNullExpression', 'TSAsExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'ChainExpression']);

/** Un nœud de TYPE ne lit aucune valeur ; les enveloppes d'expression (`as`, `!`, `satisfies`) en lisent une. */
const isTypeNode = (node: AstNode): boolean => node.type.startsWith('TS') && !WRAPPERS.has(node.type) && node.type !== 'TSInstantiationExpression';

/** Chaque nœud de valeur du sous-arbre, avec ses ancêtres (le plus proche en dernier), types et importations exclus. */
export function locate(root: AstNode): readonly Located[] {
  const out: Located[] = [];
  const walk = (node: AstNode, ancestors: readonly AstNode[]): void => {
    if (isTypeNode(node) || node.type === 'ImportDeclaration') return;
    out.push({ node, ancestors });
    const inner = [...ancestors, node];
    kids(node).forEach((sub) => walk(sub, inner));
  };
  walk(root, []);
  return out;
}

const keyName = (node: unknown): string | null => {
  if (!isNode(node)) return null;
  if (node.type === 'Identifier') return String(node['name']);
  return node.type === 'Literal' && typeof node['value'] === 'string' ? node['value'] : null;
};

/** La clé lue par `objet.clé` ou `objet['clé']` ; `null` pour une clé calculée. */
export const staticKey = (member: AstNode): string | null =>
  member['computed'] === true && !(isNode(member['property']) && member['property'].type === 'Literal') ? null : keyName(member['property']);

/** Une Identifier qui désigne une liaison (et non une clé de propriété, un libellé, un spécificateur). */
export const isReference = (node: AstNode, parent: AstNode | undefined): boolean => {
  if (node.type !== 'Identifier' || parent === undefined) return node.type === 'Identifier';
  if (parent.type === 'MemberExpression') return parent['property'] !== node || parent['computed'] === true;
  if (parent.type === 'Property') return parent['key'] !== node || parent['computed'] === true || parent['value'] === node;
  if (['MethodDefinition', 'PropertyDefinition', 'AccessorProperty'].includes(parent.type)) return parent['key'] !== node || parent['computed'] === true;
  return !['ImportSpecifier', 'ImportDefaultSpecifier', 'ImportNamespaceSpecifier', 'ExportSpecifier', 'LabeledStatement', 'BreakStatement', 'ContinueStatement'].includes(parent.type);
};

/** Une Identifier qui DÉCLARE un nom : paramètre, cible d'une déclaration ou d'une déstructuration. */
export const isDeclaration = (node: AstNode, ancestors: readonly AstNode[]): boolean => {
  const parent = ancestors[ancestors.length - 1];
  if (parent === undefined) return false;
  if (['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(parent.type)) return parent['id'] === node || (Array.isArray(parent['params']) && parent['params'].includes(node));
  if (parent.type === 'VariableDeclarator') return parent['id'] === node;
  if (parent.type === 'AssignmentPattern') return parent['left'] === node;
  if (parent.type === 'ArrayPattern' || parent.type === 'RestElement') return true;
  const grandparent = ancestors[ancestors.length - 2];
  return parent.type === 'Property' && parent['value'] === node && grandparent?.type === 'ObjectPattern';
};

/** L'expression vue par son parent : on remonte les parenthèses, `!`, `as`, `satisfies` et `?.`. */
export function climb(node: AstNode, ancestors: readonly AstNode[]): { readonly node: AstNode; readonly parent: AstNode | null; readonly above: readonly AstNode[] } {
  const step = (current: AstNode, index: number): { readonly node: AstNode; readonly parent: AstNode | null; readonly above: readonly AstNode[] } => {
    const parent = ancestors[index];
    if (parent !== undefined && WRAPPERS.has(parent.type) && parent['expression'] === current) return step(parent, index - 1);
    return { node: current, parent: parent ?? null, above: ancestors.slice(0, Math.max(index, 0)) };
  };
  return step(node, ancestors.length - 1);
}

/** `{ pattern }`, `{ pattern: p }`, `{ pattern = '/' }` : une déstructuration qui ne prend que l'adresse. */
export const takesOnlyPattern = (pattern: unknown): boolean => {
  if (!isNode(pattern) || pattern.type !== 'ObjectPattern') return false;
  const properties = Array.isArray(pattern['properties']) ? (pattern['properties'] as readonly unknown[]).filter(isNode) : [];
  return properties.length > 0 && properties.every((p) => p.type === 'Property' && p['computed'] !== true && keyName(p['key']) === 'pattern');
};

export type References = (name: string) => readonly Located[];

/** Les références d'un nom dans un sous-arbre, sa déclaration exclue. */
export const referencesIn = (located: readonly Located[], name: string, declaration: AstNode | null): readonly Located[] =>
  located.filter(({ node, ancestors }) => node !== declaration && node.type === 'Identifier' && node['name'] === name && isReference(node, ancestors[ancestors.length - 1]) && !isDeclaration(node, ancestors));

const DEPTH = 4;

/** Un nom lié à une route (`const u = ROUTES.x`, `(r) => …`) dont chaque usage ne lit que l'adresse. */
const nameReadsOnlyPattern = (references: readonly Located[], depth: number, all: References): boolean =>
  references.every(({ node, ancestors }) => routeReadsOnlyPattern(node, ancestors, all, depth + 1));

/**
 * Une ROUTE (`ROUTES.x`, le paramètre d'un parcours) dont l'usage ne lit que l'adresse : `.pattern` derrière toute
 * enveloppe, une déstructuration de `pattern` seul, ou un nom dont chaque usage n'en lit que l'adresse.
 */
export function routeReadsOnlyPattern(node: AstNode, ancestors: readonly AstNode[], all: References, depth = 0): boolean {
  if (depth > DEPTH) return false;
  const { node: seen, parent } = climb(node, ancestors);
  if (parent === null) return false;
  if (parent.type === 'MemberExpression') return parent['object'] === seen && staticKey(parent) === 'pattern';
  if (parent.type === 'VariableDeclarator' && parent['init'] === seen) {
    const id = parent['id'];
    if (takesOnlyPattern(id)) return true;
    return isNode(id) && id.type === 'Identifier' && nameReadsOnlyPattern(all(String(id['name'])).filter((r) => r.node !== id), depth, all);
  }
  if (parent.type === 'AssignmentExpression' && parent['right'] === seen) return takesOnlyPattern(parent['left']);
  return false;
}

const VISITS = new Set(['map', 'flatMap', 'forEach', 'some', 'every']);

/** Un rappel `(r) => …` dont le premier paramètre ne lit que l'adresse de chaque route. */
const callbackReadsOnlyPattern = (callback: unknown, all: References, depth: number): boolean => {
  if (!isNode(callback) || !['ArrowFunctionExpression', 'FunctionExpression'].includes(callback.type)) return false;
  const params = Array.isArray(callback['params']) ? (callback['params'] as readonly unknown[]).filter(isNode) : [];
  const first = params[0];
  if (first === undefined) return true;
  if (takesOnlyPattern(first)) return true;
  if (first.type !== 'Identifier') return false;
  const body = callback['body'];
  const inside = isNode(body) ? locate(body) : [];
  return nameReadsOnlyPattern(referencesIn(inside, String(first['name']), null), depth, all);
};

const isObjectCall = (call: AstNode, method: string): boolean => {
  const callee = call['callee'];
  return isNode(callee) && callee.type === 'MemberExpression' && keyName(callee['object']) === 'Object' && staticKey(callee) === method;
};

/**
 * Un PORTEUR de routes (`ROUTES`) dont l'usage ne lit que les adresses : `Object.keys(ROUTES)`, ou
 * `Object.values(ROUTES)` parcouru par `map`, `flatMap`, `forEach`, `some` ou `every` avec un rappel qui ne lit
 * que l'adresse. `find` et `filter` rendent la route elle-même : ils la prennent entière.
 */
export function holderReadsOnlyPatterns(node: AstNode, ancestors: readonly AstNode[], all: References): boolean {
  const { node: seen, parent, above } = climb(node, ancestors);
  if (parent === null || parent.type !== 'CallExpression' || (parent['arguments'] as readonly unknown[] | undefined)?.[0] !== seen) return false;
  if (isObjectCall(parent, 'keys')) return true;
  if (!isObjectCall(parent, 'values')) return false;
  const { node: values, parent: member, above: upper } = climb(parent, above);
  if (member === null || member.type !== 'MemberExpression' || member['object'] !== values || !VISITS.has(staticKey(member) ?? '')) return false;
  const call = upper[upper.length - 1];
  return call !== undefined && call.type === 'CallExpression' && call['callee'] === member && callbackReadsOnlyPattern((call['arguments'] as readonly unknown[] | undefined)?.[0], all, 0);
}

/** L'index des références d'un module, nom par nom, pour suivre une route nommée. */
export function referenceIndex(located: readonly Located[]): References {
  const index = new Map<string, Located[]>();
  located.forEach((entry) => {
    const { node, ancestors } = entry;
    if (node.type !== 'Identifier' || !isReference(node, ancestors[ancestors.length - 1]) || isDeclaration(node, ancestors)) return;
    const name = String(node['name']);
    index.set(name, [...(index.get(name) ?? []), entry]);
  });
  return (name) => index.get(name) ?? [];
}
