import { dirname, extname, resolve } from 'node:path';

import { parseSync } from 'vite';

import type { AstNode } from './route-table-reach.js';

/**
 * CE QU'UN MODULE PUBLIE PAR `new URL('…', import.meta.url)` (#25657, audit de #25662).
 *
 * Vite copie le fichier désigné tel quel — en actif émis, ou en `data:` inliné
 * sous `build.assetsInlineLimit` — sans qu'il devienne un module du graphe :
 * la fermeture des routes ne le voit donc pas. Le fichier se lit ici, sur
 * l'arbre syntaxique du module tel qu'il est écrit, avec la même règle que
 * Vite : un littéral (ou un gabarit sans expression) relatif au module, ou un
 * alias que le bundler résout. Un gabarit à expressions devient chez Vite un
 * `import.meta.glob` : ses fichiers sont des modules, et le graphe les tient.
 */
export type UrlReference = { readonly importer: string; readonly specifier: string };

const isNode = (value: unknown): value is AstNode =>
  typeof value === 'object' && value !== null && typeof (value as { readonly type?: unknown }).type === 'string';

const nodes = (node: AstNode): readonly AstNode[] => [
  node,
  ...Object.values(node).flatMap((value) => (Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : [])).flatMap(nodes),
];

const isImportMetaUrl = (node: unknown): boolean => {
  if (!isNode(node) || node.type !== 'MemberExpression') return false;
  const object = node['object'];
  const property = node['property'];
  return isNode(object) && object.type === 'MetaProperty' && isNode(property) && property['name'] === 'url';
};

const literal = (node: unknown): string | null => {
  if (!isNode(node)) return null;
  if (node.type === 'Literal' && typeof node['value'] === 'string') return node['value'];
  const expressions = node['expressions'];
  const quasis = node['quasis'];
  if (node.type !== 'TemplateLiteral' || !Array.isArray(expressions) || expressions.length > 0 || !Array.isArray(quasis)) return null;
  const cooked = (quasis[0] as { readonly value?: { readonly cooked?: unknown } } | undefined)?.value?.cooked;
  return typeof cooked === 'string' ? cooked : null;
};

const LANG: Readonly<Record<string, 'js' | 'jsx' | 'ts' | 'tsx'>> = { '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx', '.jsx': 'jsx' };

/** Les spécificateurs littéraux de `new URL(…, import.meta.url)` dans un module. */
export function urlSpecifiers(code: string, id: string): readonly string[] {
  if (!code.includes('import.meta.url') || !/\bnew\s+URL\b/.test(code)) return [];
  const bare = id.split('?')[0] ?? id;
  const parsed = parseSync(bare, code, { sourceType: 'module', lang: LANG[extname(bare)] ?? 'js' });
  if (parsed.errors.length > 0) throw new Error(`${bare} ne se lit pas pour y chercher new URL(…, import.meta.url) : ${parsed.errors.map((e) => e.message).join(' ; ')}`);
  return nodes(parsed.program as unknown as AstNode).flatMap((node) => {
    if (node.type !== 'NewExpression') return [];
    const callee = node['callee'];
    const args = Array.isArray(node['arguments']) ? (node['arguments'] as readonly unknown[]) : [];
    if (!isNode(callee) || callee.type !== 'Identifier' || callee['name'] !== 'URL' || !isImportMetaUrl(args[1])) return [];
    const specifier = literal(args[0]);
    return specifier === null || specifier.startsWith('data:') ? [] : [specifier];
  });
}

type ResolveFn = (specifier: string, importer: string) => Promise<{ readonly id: string } | null>;

/** Le fichier qu'un spécificateur désigne : ce que le bundler en résout (extensions comprises), sinon le chemin relatif au module. */
export async function urlTarget(reference: UrlReference, resolveId: ResolveFn): Promise<string | null> {
  const resolved = (await resolveId(reference.specifier, reference.importer))?.id ?? null;
  if (resolved !== null || !reference.specifier.startsWith('.')) return resolved;
  return resolve(dirname(reference.importer.split('?')[0] ?? reference.importer), reference.specifier);
}

const CSS_FILE = /\.(?:css|pcss|postcss)$/;
const CSS_REFERENCE = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1|url\(\s*(['"]?)([^'")]+?)\3\s*\)/g;
const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const IMAGE_SET = /(?:-webkit-)?image-set\(((?:[^()]|\([^()]*\))*)\)/g;
const QUOTED = /(['"])([^'"]+)\1/g;

/** Les chaînes nues d'un `image-set(…)` (#25732) : Vite les traite comme `url(…)`. `type("image/avif")` n'en désigne aucune. */
const imageSetSpecifiers = (css: string): readonly string[] =>
  [...css.matchAll(IMAGE_SET)].flatMap((match) => [...(match[1] ?? '').replace(/\b(?:type|url)\([^()]*\)/g, '').matchAll(QUOTED)].map((quoted) => quoted[2] ?? ''));

/**
 * Ce qu'une FEUILLE désigne par `@import`, `url(…)` ou `image-set("…")` (#25664, troisième et quatrième audits de #25662) : Vite
 * en inline le contenu (`@import`, actif sous `assetsInlineLimit`) ou en émet l'actif, sans arête dans le graphe
 * des modules. Un chemin nu (`url(shot.png)`) est relatif à la feuille, comme pour le navigateur ; une adresse
 * externe, une ancre ou un `data:` ne désignent aucun fichier du dépôt.
 */
export function cssSpecifiers(code: string, id: string): readonly string[] {
  if (!CSS_FILE.test(id.split('?')[0] ?? id)) return [];
  const withoutComments = code.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...[...withoutComments.matchAll(CSS_REFERENCE)].map((match) => match[2] ?? match[4] ?? ''), ...imageSetSpecifiers(withoutComments)]
    .map((specifier) => specifier.trim())
    .filter((specifier) => specifier.length > 0 && !EXTERNAL.test(specifier))
    .map((specifier) => (/^[./@~]/.test(specifier) ? specifier : `./${specifier}`));
}
