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

const PURE_TYPES = new Set([
  'TSTypeAnnotation',
  'TSTypeAliasDeclaration',
  'TSInterfaceDeclaration',
  'TSInterfaceBody',
  'TSInterfaceHeritage',
  'TSTypeParameter',
  'TSTypeParameterDeclaration',
  'TSTypeParameterInstantiation',
  'TSTypePredicate',
  'TSTypeReference',
  'TSTypeLiteral',
  'TSTypeQuery',
  'TSIndexSignature',
  'TSPropertySignature',
  'TSMethodSignature',
  'TSCallSignatureDeclaration',
  'TSConstructSignatureDeclaration',
  'TSDeclareFunction',
  'TSClassImplements',
  'TSNamespaceExportDeclaration',
  'TSNamedTupleMember',
]);

/**
 * Un nœud de TYPE pur ne lit aucune valeur : annotation, alias, interface, paramètre de type, tout `…Type` et
 * `…Keyword`, et ce qui est déclaré `declare`. Le reste est parcouru, y compris les nœuds TypeScript qui portent du
 * code exécuté : `namespace`, initialiseur d'`enum`, propriété de paramètre, `export =` (audit de #25745).
 */
const isTypeNode = (node: AstNode): boolean =>
  node['declare'] === true || PURE_TYPES.has(node.type) || (node.type.startsWith('TS') && /(?:Type|Keyword)$/.test(node.type));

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

/** Un nom JSX qui désigne une liaison : l'objet de `<u.screen />`, ou toute balise qui n'est pas intrinsèque (le critère d'oxc : ni initiale minuscule ASCII, ni tiret — `<É />` est une liaison). */
const isJsxReference = (node: AstNode, parent: AstNode | undefined): boolean =>
  parent !== undefined &&
  ((parent.type === 'JSXMemberExpression' && parent['object'] === node) ||
    (['JSXOpeningElement', 'JSXClosingElement'].includes(parent.type) && parent['name'] === node && !/^[a-z]|-/.test(String(node['name']))));

/** Une Identifier qui désigne une liaison (et non une clé de propriété, un libellé, un spécificateur). */
export const isReference = (node: AstNode, parent: AstNode | undefined): boolean => {
  if (node.type === 'JSXIdentifier') return isJsxReference(node, parent);
  if (node.type !== 'Identifier' || parent === undefined) return node.type === 'Identifier';
  if (parent.type === 'MemberExpression') return parent['property'] !== node || parent['computed'] === true;
  if (parent.type === 'Property') return parent['key'] !== node || parent['computed'] === true || parent['value'] === node;
  if (['MethodDefinition', 'PropertyDefinition', 'AccessorProperty'].includes(parent.type)) return parent['key'] !== node || parent['computed'] === true;
  return !['ImportSpecifier', 'ImportDefaultSpecifier', 'ImportNamespaceSpecifier', 'ExportSpecifier', 'LabeledStatement', 'BreakStatement', 'ContinueStatement'].includes(parent.type);
};

const FUNCTIONS = ['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'];
const PATTERNS = new Set(['ArrayPattern', 'ObjectPattern', 'RestElement']);

/** Le nœud qui porte un motif de déstructuration, et l'enfant par lequel on y arrive : on remonte les motifs. */
const patternHolder = (node: AstNode, ancestors: readonly AstNode[]): { readonly holder: AstNode | null; readonly child: AstNode; readonly index: number } => {
  const step = (child: AstNode, index: number): { readonly holder: AstNode | null; readonly child: AstNode; readonly index: number } => {
    const parent = ancestors[index];
    if (parent === undefined) return { holder: null, child, index };
    const inPattern =
      PATTERNS.has(parent.type) ||
      (parent.type === 'AssignmentPattern' && parent['left'] === child) ||
      (parent.type === 'Property' && parent['value'] === child && ancestors[index - 1]?.type === 'ObjectPattern');
    return inPattern ? step(parent, index - 1) : { holder: parent, child, index };
  };
  return step(node, ancestors.length - 1);
};

/**
 * Une Identifier qui DÉCLARE un nom : nom ou paramètre d'une fonction, cible d'une déclaration, capture d'un `catch`,
 * à travers les motifs de déstructuration. Un motif d'AFFECTATION (`[Object] = …`, `({ a } = …)`, la gauche d'un
 * `for…of` sans déclaration) ÉCRIT un nom qui existe déjà : il ne déclare rien (audit de #25793).
 */
export const isDeclaration = (node: AstNode, ancestors: readonly AstNode[]): boolean => {
  const { holder, child } = patternHolder(node, ancestors);
  if (holder === null) return false;
  if (FUNCTIONS.includes(holder.type)) return holder['id'] === child || (Array.isArray(holder['params']) && holder['params'].includes(child));
  if (holder.type === 'VariableDeclarator') return holder['id'] === child;
  return holder.type === 'CatchClause' && holder['param'] === child;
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

/**
 * `of` : les références d'un nom dans le module, sa déclaration comprise ; `null` quand le nom est VISIBLE HORS du
 * module (exporté) ou que le module peut le lire sans le nommer (`eval` direct) : ses usages ne se dénombrent pas, et
 * aucune liste vide ne doit valoir « adresse seule » (audit de #25745). `isGlobal` : le module ne déclare ce nom
 * nulle part, à aucune profondeur — `Object` y est celui du langage (#25746).
 */
export type References = { readonly of: (name: string) => readonly Located[] | null; readonly isGlobal: (name: string) => boolean };

const isNameNode = (node: AstNode): boolean => node.type === 'Identifier' || node.type === 'JSXIdentifier';

/** Les références d'un nom dans un sous-arbre, sa déclaration exclue. */
export const referencesIn = (located: readonly Located[], name: string, declaration: AstNode | null): readonly Located[] =>
  located.filter(({ node, ancestors }) => node !== declaration && isNameNode(node) && node['name'] === name && isReference(node, ancestors[ancestors.length - 1]) && !isDeclaration(node, ancestors));

const DEPTH = 4;

/** Un nom lié à une route (`const u = ROUTES.x`, `(r) => …`) dont chaque usage ne lit que l'adresse ; jamais un nom exporté. */
export const nameReadsOnlyPattern = (name: string, declaration: AstNode | null, all: References, depth = 0): boolean => {
  const references = all.of(name);
  return references !== null && references.filter((r) => r.node !== declaration).every(({ node, ancestors }) => routeReadsOnlyPattern(node, ancestors, all, depth + 1));
};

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
    return isNode(id) && id.type === 'Identifier' && nameReadsOnlyPattern(String(id['name']), id, all, depth);
  }
  if (parent.type === 'AssignmentExpression' && parent['right'] === seen) return takesOnlyPattern(parent['left']);
  return false;
}

/** Les parcours de tableau que le juge exempte : ceux du langage, qui ne lisent du porteur que ce que le rappel en lit. */
export const VISITS: ReadonlySet<string> = new Set(['map', 'flatMap', 'forEach', 'some', 'every']);

/** `{ pattern }` ou `{ pattern: p }`, sans valeur par défaut : le seul paramètre déstructuré qu'un rappel exempté admet. */
const takesOnlyBarePattern = (pattern: AstNode): boolean =>
  takesOnlyPattern(pattern) &&
  (pattern['properties'] as readonly unknown[]).every((p) => isNode(p) && isNode(p['value']) && p['value'].type === 'Identifier');

/**
 * Un rappel qui ne lit que l'adresse de chaque route : une fonction FLÉCHÉE (ni `arguments` ni `this` propres) à
 * UN SEUL paramètre — un identifiant simple sans défaut, ou `{ pattern }` —, jugée sur tout son corps. Un deuxième
 * paramètre (l'index, puis le tableau des routes), un défaut, une `function` : lecture entière (audit de #25745).
 * Le paramètre est la liaison la plus proche dans le corps : seul un `eval` ou un `with` DU CORPS peut le lire sans
 * le nommer, et une liaison exportée du même nom ne l'atteint pas (#25746).
 */
const callbackReadsOnlyPattern = (callback: unknown, all: References, depth: number): boolean => {
  if (!isNode(callback) || callback.type !== 'ArrowFunctionExpression') return false;
  const params = Array.isArray(callback['params']) ? (callback['params'] as readonly unknown[]) : [];
  const only = params[0];
  if (params.length !== 1 || !isNode(only)) return false;
  if (only.type === 'ObjectPattern') return takesOnlyBarePattern(only);
  if (only.type !== 'Identifier') return false;
  const body = callback['body'];
  const inside = isNode(body) ? locate(body) : [];
  if (readsUnnamed(inside)) return false;
  return referencesIn(inside, String(only['name']), null).every(({ node, ancestors }) => routeReadsOnlyPattern(node, ancestors, all, depth + 1));
};

/** `Object.keys(…)` ou `Object.values(…)` du LANGAGE : un `Object` que le module déclare n'en est pas un (#25746). */
const isObjectCall = (call: AstNode, method: string, all: References): boolean => {
  const callee = call['callee'];
  if (!isNode(callee) || callee.type !== 'MemberExpression' || staticKey(callee) !== method) return false;
  const object = callee['object'];
  return isNode(object) && object.type === 'Identifier' && object['name'] === 'Object' && all.isGlobal('Object');
};

/**
 * Un PORTEUR de routes (`ROUTES`) dont l'usage ne lit que les adresses : `Object.keys(ROUTES)`, ou
 * `Object.values(ROUTES)` parcouru par `map`, `flatMap`, `forEach`, `some` ou `every` avec un rappel qui ne lit
 * que l'adresse. `find` et `filter` rendent la route elle-même : ils la prennent entière.
 */
export function holderReadsOnlyPatterns(node: AstNode, ancestors: readonly AstNode[], all: References): boolean {
  const { node: seen, parent, above } = climb(node, ancestors);
  if (parent === null || parent.type !== 'CallExpression' || (parent['arguments'] as readonly unknown[] | undefined)?.[0] !== seen) return false;
  if (isObjectCall(parent, 'keys', all)) return true;
  if (!isObjectCall(parent, 'values', all)) return false;
  const { node: values, parent: member, above: upper } = climb(parent, above);
  if (member === null || member.type !== 'MemberExpression' || member['object'] !== values || !VISITS.has(staticKey(member) ?? '')) return false;
  const call = upper[upper.length - 1];
  return call !== undefined && call.type === 'CallExpression' && call['callee'] === member && callbackReadsOnlyPattern((call['arguments'] as readonly unknown[] | undefined)?.[0], all, 0);
}

/** Les noms qu'une déclaration ou un motif lie. */
const boundNames = (node: unknown): readonly string[] => {
  if (!isNode(node)) return [];
  switch (node.type) {
    case 'Identifier':
      return [String(node['name'])];
    case 'ObjectPattern':
      return (node['properties'] as readonly unknown[]).filter(isNode).flatMap((p) => boundNames(p.type === 'RestElement' ? p['argument'] : p['value']));
    case 'ArrayPattern':
      return (node['elements'] as readonly unknown[]).flatMap(boundNames);
    case 'AssignmentPattern':
      return boundNames(node['left']);
    case 'RestElement':
      return boundNames(node['argument']);
    case 'VariableDeclaration':
      return (node['declarations'] as readonly unknown[]).filter(isNode).flatMap((d) => boundNames(d['id']));
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
    case 'TSEnumDeclaration':
    case 'TSModuleDeclaration':
      return boundNames(node['id']);
    default:
      return [];
  }
};

/** Ce qu'un module rend visible au dehors : `export const|function|class`, `export { u as v }`, `export default u`, `export = u`. */
const exportedNames = (located: readonly Located[]): ReadonlySet<string> =>
  new Set(
    located.flatMap(({ node }): readonly string[] => {
      if (node.type === 'ExportNamedDeclaration') {
        if (node['source'] !== null && node['source'] !== undefined) return [];
        const specifiers = Array.isArray(node['specifiers']) ? (node['specifiers'] as readonly unknown[]).filter(isNode) : [];
        return [...boundNames(node['declaration']), ...specifiers.flatMap((s) => (isNode(s['local']) ? [String(s['local']['name'] ?? s['local']['value'])] : []))];
      }
      if (node.type === 'ExportDefaultDeclaration' || node.type === 'TSExportAssignment') {
        const value = node.type === 'ExportDefaultDeclaration' ? node['declaration'] : node['expression'];
        return isNode(value) && value.type === 'Identifier' ? [String(value['name'])] : boundNames(value);
      }
      return [];
    }),
  );

/**
 * L'appelé sous ses enveloppes : `(eval)`, `(eval as F)`, `eval!`, `(eval satisfies F)` et `(eval<T>)` restent
 * l'`eval` direct une fois le TypeScript effacé. L'instanciation de type n'est déballée qu'ici : ailleurs, elle
 * n'enveloppe jamais une route (#25746).
 */
const bareCallee = (node: unknown): unknown =>
  isNode(node) && (WRAPPERS.has(node.type) || node.type === 'TSInstantiationExpression') ? bareCallee(node['expression']) : node;

/** Un module qui peut lire un nom sans l'écrire : `eval(…)` direct, enveloppé ou non, `with`. */
const readsUnnamed = (located: readonly Located[]): boolean =>
  located.some(({ node }) => {
    if (node.type === 'WithStatement') return true;
    const callee = node.type === 'CallExpression' ? bareCallee(node['callee']) : null;
    return isNode(callee) && callee.type === 'Identifier' && callee['name'] === 'eval';
  });

const BINDERS: ReadonlyArray<readonly [string, string]> = [
  ['ClassDeclaration', 'id'],
  ['ClassExpression', 'id'],
  ['CatchClause', 'param'],
  ['TSEnumDeclaration', 'id'],
  ['TSModuleDeclaration', 'id'],
  ['TSImportEqualsDeclaration', 'id'],
];

/** Une Identifier qui lie un nom : déclaration, paramètre, motif, classe, capture, `enum`, `namespace`. */
export const isBinding = (node: AstNode, ancestors: readonly AstNode[]): boolean => {
  const parent = ancestors[ancestors.length - 1];
  return isDeclaration(node, ancestors) || (parent !== undefined && BINDERS.some(([type, key]) => parent.type === type && parent[key] === node));
};

/**
 * Les noms qu'un module déclare, à toute profondeur : déclarations, paramètres, motifs, classes, captures, `enum`,
 * `namespace`, et les liaisons de ses importations. `locate` commence par la racine du module, dont le corps porte
 * les importations qu'il ne parcourt pas.
 */
export function declaredNames(located: readonly Located[]): ReadonlySet<string> {
  const root = located[0]?.node;
  const statements = root !== undefined && Array.isArray(root['body']) ? (root['body'] as readonly unknown[]).filter(isNode) : [];
  const imported = statements
    .filter((statement) => statement.type === 'ImportDeclaration')
    .flatMap((statement) => (Array.isArray(statement['specifiers']) ? (statement['specifiers'] as readonly unknown[]).filter(isNode) : []))
    .flatMap((specifier) => (isNode(specifier['local']) ? [String(specifier['local']['name'])] : []));
  const declared = located.flatMap(({ node, ancestors }): readonly string[] => {
    if (node.type !== 'Identifier') return [];
    return isBinding(node, ancestors) ? [String(node['name'])] : [];
  });
  return new Set([...imported, ...declared]);
}

const BLOCKS = new Set(['Program', 'BlockStatement', 'StaticBlock', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'SwitchStatement', 'TSModuleBlock', ...FUNCTIONS]);
const VAR_SCOPES = new Set(['Program', ...FUNCTIONS]);

/** Le plus proche ancêtre, sous `below`, dont le type est dans `types`. */
const nearest = (ancestors: readonly AstNode[], below: number, types: ReadonlySet<string>): AstNode | null =>
  ancestors.slice(0, Math.max(below, 0)).filter((ancestor) => types.has(ancestor.type)).at(-1) ?? null;

/** La portée où une Identifier déclarante lie son nom ; `null` si elle n'en déclare aucun (`locate` ne parcourt ni `declare` ni les types). */
const bindingScope = (node: AstNode, ancestors: readonly AstNode[]): AstNode | null => {
  const { holder, child, index } = patternHolder(node, ancestors);
  if (holder === null) return null;
  if (FUNCTIONS.includes(holder.type)) {
    if (Array.isArray(holder['params']) && holder['params'].includes(child)) return holder;
    if (holder['id'] !== child) return null;
    return holder.type === 'FunctionDeclaration' ? nearest(ancestors, index, BLOCKS) : holder;
  }
  if (holder.type === 'VariableDeclarator' && holder['id'] === child) {
    const declaration = ancestors[index - 1];
    return nearest(ancestors, index - 1, declaration?.['kind'] === 'var' ? VAR_SCOPES : BLOCKS);
  }
  if (holder.type === 'CatchClause' && holder['param'] === child) return holder;
  if (holder.type === 'ClassExpression' && holder['id'] === child) return holder;
  const bound = BINDERS.some(([type, key]) => holder.type === type && holder[key] === child);
  return bound ? nearest(ancestors, index, BLOCKS) : null;
};

/**
 * Un nom lié, à une position donnée, par une portée qui l'ENGLOBE (audit de #25793). `declaredNames` répond pour tout
 * le module, ce qui ne fait qu'ajouter des refus au juge de l'adresse ; pour un juge de RÉÉCRITURE, la même
 * approximation masquerait `Object.values = …` au niveau module derrière un `const Object` d'une autre fonction.
 * Les importations lient au niveau module.
 */
export function boundAt(located: readonly Located[]): (name: string, ancestors: readonly AstNode[]) => boolean {
  const root = located[0]?.node;
  const statements = root !== undefined && Array.isArray(root['body']) ? (root['body'] as readonly unknown[]).filter(isNode) : [];
  const imported = statements
    .filter((statement) => statement.type === 'ImportDeclaration' && statement['importKind'] !== 'type')
    .flatMap((statement) => (Array.isArray(statement['specifiers']) ? (statement['specifiers'] as readonly unknown[]).filter(isNode) : []))
    .filter((specifier) => specifier['importKind'] !== 'type')
    .flatMap((specifier) => (isNode(specifier['local']) && root !== undefined ? [[String(specifier['local']['name']), root] as const] : []));
  const declared = located.flatMap(({ node, ancestors }): ReadonlyArray<readonly [string, AstNode]> => {
    if (node.type !== 'Identifier') return [];
    const scope = bindingScope(node, ancestors);
    return scope === null ? [] : [[String(node['name']), scope] as const];
  });
  const scopes = [...imported, ...declared].reduce((map, [name, scope]) => map.set(name, [...(map.get(name) ?? []), scope]), new Map<string, AstNode[]>());
  return (name, ancestors) => (scopes.get(name) ?? []).some((scope) => ancestors.includes(scope));
}

/** L'index des références d'un module, nom par nom, pour suivre une route nommée ; `null` pour un nom qui en sort. */
export function referenceIndex(located: readonly Located[]): References {
  const index = new Map<string, Located[]>();
  located.forEach((entry) => {
    const { node, ancestors } = entry;
    if (!isNameNode(node) || !isReference(node, ancestors[ancestors.length - 1]) || isDeclaration(node, ancestors)) return;
    const name = String(node['name']);
    index.set(name, [...(index.get(name) ?? []), entry]);
  });
  const exported = exportedNames(located);
  const opaque = readsUnnamed(located);
  const declared = declaredNames(located);
  return { of: (name) => (opaque || exported.has(name) ? null : (index.get(name) ?? [])), isGlobal: (name) => !declared.has(name) };
}
