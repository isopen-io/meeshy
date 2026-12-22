import { climb, holderReadsOnlyPatterns, isReference, locate, referenceIndex, routeReadsOnlyPattern } from './route-pattern-reads.js';

/**
 * CE QUE CHAQUE ROUTE DE LA TABLE ATTEINT (#25657) — lu sur l'ARBRE SYNTAXIQUE
 * du module tel que le bundler le reçoit (TypeScript et JSX déjà retirés),
 * jamais sur son texte.
 *
 * Le témoin textuel de la table (`lib/admin-catalog-reach.test.ts`) ne lisait
 * qu'une écriture : `const nom = …`, un spécificateur `'@/…'`. Un chargeur
 * déclaré par `function`, par `let`, avec une annotation de type, nommé `$x`,
 * un spécificateur relatif ou en gabarit, un chargeur importé d'un autre
 * fichier : autant de formes qu'il ne voyait pas. Ici, une route est un objet
 * littéral qui porte une propriété `pattern`, et ce qu'elle atteint est la
 * fermeture de ses IDENTIFIANTS LIBRES : chaque nom renvoie à sa déclaration de
 * premier niveau, quelle qu'en soit la forme, ou à son module d'origine.
 *
 * Le niveau module porte aussi ce qu'un AUTRE module peut appeler : chaque
 * liaison exportée (un chargeur exporté, un relais réexporté sous un autre
 * nom), et chaque `import()` qu'aucune route ne revendique.
 *
 * Ce qu'on ne sait pas résoudre est RENDU, jamais ignoré : un `import()` dont
 * le spécificateur n'est pas un littéral sort dans `unresolved`, et le verdict
 * le refuse (`admin-reach.ts`).
 */
export type AstNode = { readonly type: string; readonly start: number; readonly end: number } & Readonly<Record<string, unknown>>;

export type Reach = { readonly specifiers: readonly string[]; readonly unresolved: readonly string[] };

export type RouteReach = { readonly key: string; readonly pattern: string | null; readonly reach: Reach };

/** Un porteur de routes EXPORTÉ (`ROUTES`) : ce qu'un autre module peut y lire, route par route. */
export type RouteHolder = { readonly name: string; readonly routes: ReadonlyArray<{ readonly key: string; readonly pattern: string | null }> };

/** `holderEscapes` : chaque porteur nommé EN ENTIER au niveau module, avec l'instruction qui le nomme (#25732). */
export type TableReach = { readonly moduleLevel: Reach; readonly routes: readonly RouteReach[]; readonly holders: readonly RouteHolder[]; readonly holderEscapes: readonly string[] };

type Mode = 'route' | 'module';

type Binding =
  | { readonly kind: 'import'; readonly source: string }
  | { readonly kind: 'local'; readonly nodes: readonly AstNode[]; readonly routes: ReadonlyMap<string, AstNode> };

type Walk = {
  readonly bindings: ReadonlyMap<string, Binding>;
  readonly source: string;
  readonly specifiers: Set<string>;
  readonly unresolved: Set<string>;
  readonly followed: Set<string>;
  readonly claimed: Set<number>;
  readonly router: { depth: number };
  readonly addressOnly: ReadonlySet<AstNode>;
  readonly escapes: Set<string>;
  readonly origin: { node: AstNode | null };
  readonly statements: readonly AstNode[];
};

const isNode = (value: unknown): value is AstNode =>
  typeof value === 'object' && value !== null && typeof (value as { readonly type?: unknown }).type === 'string';

const child = (node: AstNode, key: string): AstNode | null => {
  const value = node[key];
  return isNode(value) ? value : null;
};

const childList = (node: AstNode, key: string): readonly AstNode[] => {
  const value = node[key];
  return Array.isArray(value) ? value.filter(isNode) : [];
};

const children = (node: AstNode): readonly AstNode[] =>
  Object.values(node).flatMap((value) => (Array.isArray(value) ? value.filter(isNode) : isNode(value) ? [value] : []));

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

const propertyName = (property: AstNode): string | null => {
  if (property['computed'] === true) return null;
  const key = child(property, 'key');
  if (key === null) return null;
  if (key.type === 'Identifier') return String(key['name']);
  return typeof key['value'] === 'string' ? key['value'] : null;
};

const stringValue = (node: AstNode | null): string | null => {
  if (node === null) return null;
  if (node.type === 'Literal' && typeof node['value'] === 'string') return node['value'];
  if (node.type !== 'TemplateLiteral' || childList(node, 'expressions').length > 0) return null;
  const cooked = (childList(node, 'quasis')[0]?.['value'] as { readonly cooked?: unknown } | undefined)?.cooked;
  return typeof cooked === 'string' ? cooked : null;
};

/** Une route est un objet littéral qui porte une propriété `pattern` ; son adresse, si elle est littérale. */
const routePattern = (node: AstNode): { readonly pattern: string | null } | null => {
  if (node.type !== 'ObjectExpression') return null;
  const property = childList(node, 'properties').find((p) => p.type === 'Property' && propertyName(p) === 'pattern');
  return property === undefined ? null : { pattern: stringValue(child(property, 'value')) };
};

const bindingNames = (pattern: AstNode | null): readonly string[] => {
  if (pattern === null) return [];
  switch (pattern.type) {
    case 'Identifier':
      return [String(pattern['name'])];
    case 'ObjectPattern':
      return childList(pattern, 'properties').flatMap((p) => bindingNames(p.type === 'RestElement' ? child(p, 'argument') : child(p, 'value')));
    case 'ArrayPattern':
      return childList(pattern, 'elements').flatMap((element) => bindingNames(element));
    case 'AssignmentPattern':
      return bindingNames(child(pattern, 'left'));
    case 'RestElement':
      return bindingNames(child(pattern, 'argument'));
    default:
      return [];
  }
};

const unwrapExport = (statement: AstNode): AstNode =>
  (statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration') && child(statement, 'declaration') !== null
    ? (child(statement, 'declaration') as AstNode)
    : statement;

/** Les noms qu'un bloc déclare pour lui-même : `let`, `const`, `class`, `function`, et `var` s'il est un corps de fonction. */
const blockDeclarations = (statements: readonly AstNode[], withVar: boolean): readonly string[] =>
  statements.map(unwrapExport).flatMap((statement) => {
    if (statement.type === 'VariableDeclaration') {
      return statement['kind'] === 'var' && !withVar ? [] : childList(statement, 'declarations').flatMap((d) => bindingNames(child(d, 'id')));
    }
    if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') return bindingNames(child(statement, 'id'));
    return [];
  });

/** Les `var` d'un corps de fonction, à toute profondeur de bloc, sans entrer dans une fonction imbriquée. */
const hoistedVars = (node: AstNode): readonly string[] => {
  if (FUNCTIONS.has(node.type)) return [];
  const own =
    node.type === 'VariableDeclaration' && node['kind'] === 'var'
      ? childList(node, 'declarations').flatMap((d) => bindingNames(child(d, 'id')))
      : [];
  return [...own, ...children(node).flatMap(hoistedVars)];
};

const isLocal = (scopes: readonly ReadonlySet<string>[], name: string): boolean => scopes.some((scope) => scope.has(name));

const ROUTER_MODULE = /(^|\/)router(\.[cm]?[jt]sx?)?$/;

/** `createRouter` importé du routeur : le seul consommateur des chargeurs qui les reçoit en bloc (`preload` par clé, D-268). */
const isRouterFactory = (walk: Walk, name: string): boolean => {
  const binding = walk.bindings.get(name);
  return binding !== undefined && binding.kind === 'import' && ROUTER_MODULE.test(binding.source) && name === 'createRouter';
};

/**
 * Un porteur de routes nommé EN ENTIER au niveau module, hors de l'appel au routeur (`Object.values(ROUTES)`,
 * `{ ...ROUTES }` exporté, `const ALL = ROUTES`) laisse un autre module en appeler n'importe quel chargeur : toutes
 * ses routes rejoignent le socle. `ROUTES.x` ne livre que la route `x` (`visitRouteHolderAccess`).
 */
function escapedHolder(walk: Walk, name: string): void {
  const binding = walk.bindings.get(name);
  if (binding === undefined || binding.kind !== 'local' || binding.routes.size === 0) return;
  walk.escapes.add(`${name} lu en entier par « ${statementText(walk)} »`);
  binding.routes.forEach((entry) => visit(walk, entry, [], 'route', true));
}

/** L'instruction de premier niveau qui porte la racine en cours, sur une ligne. */
const statementText = (walk: Walk): string => {
  const at = walk.origin.node?.start ?? -1;
  const statement = walk.statements.find((s) => s.start <= at && at < s.end);
  const text = statement === undefined ? '?' : walk.source.slice(statement.start, statement.end).replace(/\s+/g, ' ').trim();
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
};

function follow(walk: Walk, name: string, mode: Mode): void {
  const binding = walk.bindings.get(name);
  if (binding === undefined) return;
  if (binding.kind === 'import') {
    walk.specifiers.add(binding.source);
    return;
  }
  const mark = `${mode}:${name}`;
  if (walk.followed.has(mark)) return;
  walk.followed.add(mark);
  binding.nodes.forEach((node) => visit(walk, node, [], mode, false));
}

function visitFunction(walk: Walk, node: AstNode, scopes: readonly ReadonlySet<string>[], mode: Mode): void {
  const params = childList(node, 'params');
  const body = child(node, 'body');
  const ownName = node.type === 'FunctionExpression' ? bindingNames(child(node, 'id')) : [];
  const bodyStatements = body !== null && body.type === 'BlockStatement' ? childList(body, 'body') : [];
  const scope = new Set([
    ...ownName,
    ...params.flatMap(bindingNames),
    ...blockDeclarations(bodyStatements, true),
    ...(body === null ? [] : hoistedVars(body)),
  ]);
  const inner = [...scopes, scope];
  params.forEach((param) => visit(walk, param, inner, mode, false));
  if (body === null) return;
  if (body.type === 'BlockStatement') bodyStatements.forEach((statement) => visit(walk, statement, inner, mode, false));
  else visit(walk, body, inner, mode, false);
}

/** `ROUTES.x` lu au niveau du module ne charge que la route `x` ; `ROUTES[k]`, toutes. */
function visitRouteHolderAccess(walk: Walk, node: AstNode, scopes: readonly ReadonlySet<string>[]): boolean {
  const object = child(node, 'object');
  if (object === null || object.type !== 'Identifier' || isLocal(scopes, String(object['name']))) return false;
  const binding = walk.bindings.get(String(object['name']));
  if (binding === undefined || binding.kind !== 'local' || binding.routes.size === 0) return false;
  if (walk.addressOnly.has(object)) {
    if (node['computed'] === true) visit(walk, child(node, 'property') as AstNode, scopes, 'module', false);
    return true;
  }
  const name = node['computed'] === true ? null : String((child(node, 'property') as AstNode)['name']);
  const entries = name === null ? [...binding.routes.values()] : [binding.routes.get(name)].filter(isNode);
  entries.forEach((entry) => visit(walk, entry, [], 'route', true));
  if (node['computed'] === true) visit(walk, child(node, 'property') as AstNode, scopes, 'module', false);
  return true;
}

function visit(walk: Walk, node: AstNode, scopes: readonly ReadonlySet<string>[], mode: Mode, root: boolean): void {
  if (!root && mode === 'module' && routePattern(node) !== null) return;
  switch (node.type) {
    case 'Identifier': {
      const name = String(node['name']);
      if (isLocal(scopes, name)) return;
      if (mode === 'module' && walk.router.depth === 0 && !walk.addressOnly.has(node)) escapedHolder(walk, name);
      follow(walk, name, mode);
      return;
    }
    case 'CallExpression': {
      const callee = child(node, 'callee');
      const toRouter = callee !== null && callee.type === 'Identifier' && !isLocal(scopes, String(callee['name'])) && isRouterFactory(walk, String(callee['name']));
      if (callee !== null) visit(walk, callee, scopes, mode, false);
      walk.router.depth += toRouter ? 1 : 0;
      childList(node, 'arguments').forEach((argument) => visit(walk, argument, scopes, mode, false));
      walk.router.depth -= toRouter ? 1 : 0;
      return;
    }
    case 'ImportExpression': {
      walk.claimed.add(node.start);
      const source = child(node, 'source');
      const specifier = stringValue(source);
      if (specifier === null) walk.unresolved.add(source === null ? 'import()' : walk.source.slice(source.start, source.end));
      else walk.specifiers.add(specifier);
      children(node).forEach((sub) => visit(walk, sub, scopes, mode, false));
      return;
    }
    case 'MemberExpression': {
      if (mode === 'module' && visitRouteHolderAccess(walk, node, scopes)) return;
      visit(walk, child(node, 'object') as AstNode, scopes, mode, false);
      if (node['computed'] === true) visit(walk, child(node, 'property') as AstNode, scopes, mode, false);
      return;
    }
    case 'Property':
    case 'MethodDefinition':
    case 'PropertyDefinition':
    case 'AccessorProperty': {
      const key = child(node, 'key');
      if (node['computed'] === true && key !== null) visit(walk, key, scopes, mode, false);
      const value = child(node, 'value');
      if (value !== null) visit(walk, value, scopes, mode, false);
      return;
    }
    case 'LabeledStatement': {
      const body = child(node, 'body');
      if (body !== null) visit(walk, body, scopes, mode, false);
      return;
    }
    case 'BreakStatement':
    case 'ContinueStatement':
    case 'MetaProperty':
      return;
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      visitFunction(walk, node, scopes, mode);
      return;
    case 'BlockStatement':
    case 'StaticBlock': {
      const statements = childList(node, 'body');
      const inner = [...scopes, new Set(blockDeclarations(statements, false))];
      statements.forEach((statement) => visit(walk, statement, inner, mode, false));
      return;
    }
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement': {
      const head = child(node, node.type === 'ForStatement' ? 'init' : 'left');
      const declared = head !== null && head.type === 'VariableDeclaration' ? blockDeclarations([head], true) : [];
      const inner = [...scopes, new Set(declared)];
      children(node).forEach((sub) => visit(walk, sub, inner, mode, false));
      return;
    }
    case 'CatchClause': {
      const inner = [...scopes, new Set(bindingNames(child(node, 'param')))];
      children(node).forEach((sub) => visit(walk, sub, inner, mode, false));
      return;
    }
    case 'ClassExpression': {
      const inner = [...scopes, new Set(bindingNames(child(node, 'id')))];
      children(node).forEach((sub) => visit(walk, sub, inner, mode, false));
      return;
    }
    default:
      children(node).forEach((sub) => visit(walk, sub, scopes, mode, false));
  }
}

/** Les routes d'un sous-arbre, avec la clé de la propriété qui les porte. */
const routeEntries = (node: AstNode, key: string): ReadonlyArray<{ readonly key: string; readonly node: AstNode }> => {
  if (routePattern(node) !== null) return [{ key, node }];
  if (node.type === 'Property') {
    const value = child(node, 'value');
    return value === null ? [] : routeEntries(value, propertyName(node) ?? '<clé calculée>');
  }
  return children(node).flatMap((sub) => routeEntries(sub, '<anonyme>'));
};

const topLevelBindings = (statements: readonly AstNode[]): ReadonlyMap<string, Binding> =>
  new Map(
    statements.flatMap((statement): ReadonlyArray<readonly [string, Binding]> => {
      if (statement.type === 'ImportDeclaration') {
        const source = String((child(statement, 'source') as AstNode)['value']);
        return childList(statement, 'specifiers').map((specifier) => [String((child(specifier, 'local') as AstNode)['name']), { kind: 'import', source }]);
      }
      const declaration = unwrapExport(statement);
      if (declaration.type === 'VariableDeclaration') {
        return childList(declaration, 'declarations').flatMap((declarator) => {
          const init = child(declarator, 'init');
          const nodes = init === null ? [] : [init];
          const routes = new Map(nodes.flatMap((n) => routeEntries(n, '<anonyme>')).map(({ key, node }) => [key, node]));
          return bindingNames(child(declarator, 'id')).map((name): readonly [string, Binding] => [name, { kind: 'local', nodes, routes }]);
        });
      }
      if (declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') {
        return bindingNames(child(declaration, 'id')).map((name): readonly [string, Binding] => [name, { kind: 'local', nodes: [declaration], routes: new Map() }]);
      }
      return [];
    }),
  );

/** Ce que le module exécute à son évaluation : tout, sauf les importations, les fonctions déclarées et les chargeurs fléchés. */
const moduleLevelRoots = (statements: readonly AstNode[]): readonly AstNode[] =>
  statements.flatMap((statement) => {
    if (statement.type === 'ImportDeclaration' || statement.type === 'ExportAllDeclaration') return [];
    if (statement.type === 'ExportNamedDeclaration' && child(statement, 'declaration') === null) return [];
    const declaration = unwrapExport(statement);
    if (FUNCTIONS.has(declaration.type)) return [];
    if (declaration.type !== 'VariableDeclaration') return [declaration];
    return childList(declaration, 'declarations')
      .map((declarator) => child(declarator, 'init'))
      .filter((init): init is AstNode => init !== null && !FUNCTIONS.has(init.type));
  });

/**
 * Ce qu'un autre module peut appeler : chaque liaison EXPORTÉE (`export const|let|function|class`,
 * `export { x as y }`, `export default`). Un porteur de routes suivi au niveau module n'entraîne pas
 * ses routes, chacune étant vérifiée pour elle-même ; tout le reste rejoint le socle.
 */
const exportedNames = (statements: readonly AstNode[]): readonly string[] =>
  statements.flatMap((statement) => {
    if (statement.type !== 'ExportNamedDeclaration' || child(statement, 'source') !== null) return [];
    const declaration = child(statement, 'declaration');
    if (declaration !== null) return blockDeclarations([declaration], true);
    return childList(statement, 'specifiers').flatMap((specifier) => bindingNames(child(specifier, 'local')));
  });

const exportedDefaults = (statements: readonly AstNode[]): readonly AstNode[] =>
  statements.flatMap((statement) => {
    const declaration = statement.type === 'ExportDefaultDeclaration' ? child(statement, 'declaration') : null;
    return declaration === null ? [] : [declaration];
  });

const importExpressions = (node: AstNode): readonly AstNode[] => [
  ...(node.type === 'ImportExpression' ? [node] : []),
  ...children(node).flatMap(importExpressions),
];

type Roots = { readonly nodes: readonly AstNode[]; readonly names: readonly string[] };

type Context = { readonly bindings: ReadonlyMap<string, Binding>; readonly source: string; readonly claimed: Set<number>; readonly addressOnly: ReadonlySet<AstNode>; readonly statements: readonly AstNode[] };

const collect = (context: Context, roots: Roots, mode: Mode): { readonly reach: Reach; readonly escapes: readonly string[] } => {
  const walk: Walk = { ...context, specifiers: new Set(), unresolved: new Set(), followed: new Set(), router: { depth: 0 }, escapes: new Set(), origin: { node: null } };
  roots.nodes.forEach((node) => {
    walk.origin.node = node;
    visit(walk, node, [], mode, mode === 'route');
  });
  roots.names.forEach((name) => {
    const binding = context.bindings.get(name);
    walk.origin.node = binding !== undefined && binding.kind === 'local' ? (binding.nodes[0] ?? null) : null;
    follow(walk, name, mode);
  });
  return { reach: { specifiers: [...walk.specifiers].sort(), unresolved: [...walk.unresolved].sort() }, escapes: [...walk.escapes].sort() };
};

/**
 * Les noms d'un porteur dont l'usage ne lit que les adresses (#25732) : `ROUTES.x.pattern` sous toute écriture,
 * `Object.values(ROUTES).map((r) => r.pattern)`, `Object.keys(ROUTES)`. Ils ne versent aucune route au socle.
 */
const addressOnlyReads = (program: AstNode, bindings: ReadonlyMap<string, Binding>): ReadonlySet<AstNode> => {
  const located = locate(program);
  const all = referenceIndex(located);
  const holders = new Set([...bindings].flatMap(([name, binding]) => (binding.kind === 'local' && binding.routes.size > 0 ? [name] : [])));
  return new Set(
    located
      .filter(({ node, ancestors }) => node.type === 'Identifier' && holders.has(String(node['name'])) && isReference(node, ancestors[ancestors.length - 1]))
      .filter(({ node, ancestors }) => {
        const { node: seen, parent, above } = climb(node, ancestors);
        if (parent !== null && parent.type === 'MemberExpression' && parent['object'] === seen) return routeReadsOnlyPattern(parent, above, all);
        return holderReadsOnlyPatterns(node, ancestors, all);
      })
      .map(({ node }) => node),
  );
};

/** Un `import()` qu'aucune route, ni le niveau module, ni une liaison exportée ne revendique est imputé au socle. */
const withOrphans = (reach: Reach, orphans: readonly AstNode[], source: string): Reach => {
  const literal = orphans.map((node) => ({ node, specifier: stringValue(child(node, 'source')) }));
  const specifiers = literal.flatMap(({ specifier }) => (specifier === null ? [] : [specifier]));
  const unresolved = literal.flatMap(({ node, specifier }) => {
    const sourceNode = child(node, 'source');
    return specifier !== null ? [] : [sourceNode === null ? 'import()' : source.slice(sourceNode.start, sourceNode.end)];
  });
  return {
    specifiers: [...new Set([...reach.specifiers, ...specifiers])].sort(),
    unresolved: [...new Set([...reach.unresolved, ...unresolved])].sort(),
  };
};

export function tableReach(program: AstNode, source: string): TableReach {
  const statements = childList(program, 'body');
  const bindings = topLevelBindings(statements);
  const context: Context = { bindings, source, claimed: new Set<number>(), addressOnly: addressOnlyReads(program, bindings), statements };
  const routes = routeEntries(program, '<anonyme>').map(({ key, node }) => ({
    key,
    pattern: routePattern(node)?.pattern ?? null,
    reach: collect(context, { nodes: [node], names: [] }, 'route').reach,
  }));
  const socle = { nodes: [...moduleLevelRoots(statements), ...exportedDefaults(statements)], names: exportedNames(statements) };
  const { reach: moduleLevel, escapes } = collect(context, socle, 'module');
  const orphans = importExpressions(program).filter((node) => !context.claimed.has(node.start));
  const holders = exportedNames(statements).flatMap((name): readonly RouteHolder[] => {
    const binding = bindings.get(name);
    return binding === undefined || binding.kind !== 'local' || binding.routes.size === 0
      ? []
      : [{ name, routes: [...binding.routes].map(([key, node]) => ({ key, pattern: routePattern(node)?.pattern ?? null })) }];
  });
  return { moduleLevel: withOrphans(moduleLevel, orphans, source), routes, holders, holderEscapes: escapes };
}
