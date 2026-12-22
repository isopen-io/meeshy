import { extname } from 'node:path';

import { parseSync } from 'vite';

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
 */
export type HolderAccess = { readonly importer: string; readonly holder: string; readonly key: string };

type ResolveFn = (specifier: string, importer: string) => Promise<{ readonly id: string } | null>;

const isNode = (value: unknown): value is AstNode =>
  typeof value === 'object' && value !== null && typeof (value as { readonly type?: unknown }).type === 'string';

const kids = (node: AstNode): readonly AstNode[] =>
  Object.values(node).flatMap((value) => (Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : []));

const LANG: Readonly<Record<string, 'js' | 'jsx' | 'ts' | 'tsx'>> = { '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx', '.jsx': 'jsx' };

const name = (node: unknown): string | null => {
  if (!isNode(node)) return null;
  if (node.type === 'Identifier') return String(node['name']);
  return node.type === 'Literal' && typeof node['value'] === 'string' ? node['value'] : null;
};

/** La clé lue par `objet.clé` ou `objet['clé']` ; `null` pour une clé calculée. */
const memberKey = (node: AstNode): string | null => (node['computed'] === true && !(isNode(node['property']) && node['property'].type === 'Literal') ? null : name(node['property']));

type Locals = { readonly holders: ReadonlyMap<string, string>; readonly namespaces: ReadonlySet<string> };

/** Le porteur que désigne une expression : `L` (import nommé) ou `NS.L` (espace de noms). */
const holderOf = (node: unknown, locals: Locals): string | null => {
  if (!isNode(node)) return null;
  if (node.type === 'Identifier') return locals.holders.get(String(node['name'])) ?? null;
  if (node.type !== 'MemberExpression' || !isNode(node['object']) || node['object'].type !== 'Identifier') return null;
  return locals.namespaces.has(String(node['object']['name'])) ? memberKey(node) : null;
};

type Read = { readonly holder: string; readonly key: string; readonly pattern: boolean };

function reads(node: AstNode, parent: AstNode | null, locals: Locals): readonly Read[] {
  const own = ((): readonly Read[] => {
    if (node.type === 'MemberExpression') {
      const holder = holderOf(node['object'], locals);
      const key = memberKey(node);
      if (holder === null || key === null) return [];
      const pattern = parent !== null && parent.type === 'MemberExpression' && parent['object'] === node && memberKey(parent) === 'pattern';
      return [{ holder, key, pattern }];
    }
    if (node.type === 'VariableDeclarator' && isNode(node['id']) && node['id'].type === 'ObjectPattern') {
      const holder = holderOf(node['init'], locals);
      if (holder === null) return [];
      const properties = Array.isArray(node['id']['properties']) ? (node['id']['properties'] as readonly unknown[]) : [];
      return properties.filter(isNode).flatMap((property) => {
        const key = property['computed'] === true ? null : name(property['key']);
        return key === null ? [] : [{ holder, key, pattern: false }];
      });
    }
    return [];
  })();
  return [...own, ...kids(node).flatMap((sub) => reads(sub, node, locals))];
}

/** Les routes qu'un module lit d'un porteur de la table, hors de leur adresse. */
export async function holderAccesses(code: string, id: string, tableId: string, resolveId: ResolveFn): Promise<ReadonlyArray<{ readonly holder: string; readonly key: string }>> {
  const bare = id.split('?')[0] ?? id;
  const tableStem = (tableId.split('/').pop() ?? tableId).replace(/\.[cm]?[jt]sx?$/, '');
  if (bare === tableId || !code.includes(tableStem)) return [];
  const parsed = parseSync(bare, code, { sourceType: 'module', lang: LANG[extname(bare)] ?? 'js' });
  if (parsed.errors.length > 0) return [];
  const program = parsed.program as unknown as AstNode;
  const imports = (Array.isArray(program['body']) ? (program['body'] as readonly unknown[]) : []).filter(isNode).filter((s) => s.type === 'ImportDeclaration');
  const fromTable = await Promise.all(
    imports.map(async (statement) => {
      const source = name(statement['source']);
      const resolved = source === null ? null : ((await resolveId(source, id))?.id ?? null);
      return (resolved?.split('?')[0] ?? null) === tableId ? statement : null;
    }),
  );
  const specifiers = fromTable.filter(isNode).flatMap((statement) => (Array.isArray(statement['specifiers']) ? (statement['specifiers'] as readonly unknown[]).filter(isNode) : []));
  const locals: Locals = {
    holders: new Map(specifiers.filter((s) => s.type === 'ImportSpecifier').map((s) => [name(s['local']) ?? '', name(s['imported']) ?? ''] as const)),
    namespaces: new Set(specifiers.filter((s) => s.type === 'ImportNamespaceSpecifier').map((s) => name(s['local']) ?? '')),
  };
  if (locals.holders.size === 0 && locals.namespaces.size === 0) return [];
  return reads(program, null, locals)
    .filter(({ pattern }) => !pattern)
    .map(({ holder, key }) => ({ holder, key }));
}
