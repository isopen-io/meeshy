/**
 * Les EXPRESSIONS d'agrégation que la recherche emploie (#26911), évaluées en
 * mémoire. Un champ absent se lit `undefined` et ne se projette pas, comme dans
 * MongoDB. Un opérateur que rien ne simule LÈVE.
 */
type Doc = Readonly<Record<string, unknown>>;
type Scope = Doc;

const isDoc = (value: unknown): value is Doc => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

const descend = (value: unknown, path: readonly string[]): unknown =>
  path.reduce<unknown>((at, key) => (isDoc(at) ? (key === '_id' && !('_id' in at) ? at.id : at[key]) : undefined), value);

const typeOf = (value: unknown): string => {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  if (typeof value === 'number') return 'int';
  return typeof value === 'boolean' ? 'bool' : typeof value;
};

const OPERATORS: Readonly<Record<string, (operand: never, scope: Scope) => unknown>> = {
  $literal: (operand) => operand,
  $type: (operand, scope) => typeOf(evaluate(operand, scope)),
  $isArray: (operand, scope) => Array.isArray(evaluate(operand, scope)),
  $eq: ([left, right]: readonly unknown[], scope) => evaluate(left, scope) === evaluate(right, scope),
  $ne: ([left, right]: readonly unknown[], scope) => evaluate(left, scope) !== evaluate(right, scope),
  $and: (all: readonly unknown[], scope) => all.every((one) => Boolean(evaluate(one, scope))),
  $or: (all: readonly unknown[], scope) => all.some((one) => Boolean(evaluate(one, scope))),
  $not: (operand, scope) => !evaluate(Array.isArray(operand) ? operand[0] : operand, scope),
  $cond: ([test, yes, no]: readonly unknown[], scope) => evaluate(evaluate(test, scope) ? yes : no, scope),
  $switch: ({ branches, default: otherwise }: { readonly branches: ReadonlyArray<{ readonly case: unknown; readonly then: unknown }>; readonly default: unknown }, scope) =>
    evaluate(branches.find((branch) => evaluate(branch.case, scope))?.then ?? otherwise, scope),
  $map: ({ input, in: each }: { readonly input: unknown; readonly in: unknown }, scope) => (evaluate(input, scope) as readonly unknown[]).map((item) => evaluate(each, { ...scope, $$this: item })),
  $objectToArray: (operand, scope) => Object.entries(evaluate(operand, scope) as Doc).map(([k, v]) => ({ k, v })),
  $arrayToObject: (operand, scope) => Object.fromEntries((evaluate(operand, scope) as ReadonlyArray<{ readonly k: string; readonly v: unknown }>).map(({ k, v }) => [k, v])),
  $anyElementTrue: (operand, scope) => (evaluate(operand, scope) as readonly unknown[]).some(Boolean),
  $regexMatch: ({ input, regex, options }: { readonly input: unknown; readonly regex: unknown; readonly options: string }, scope) =>
    new RegExp(evaluate(regex, scope) as string, options).test(evaluate(input, scope) as string),
  $toDouble: (operand, scope) => Number(evaluate(operand, scope)),
};

export function evaluate(expression: unknown, scope: Scope): unknown {
  if (typeof expression === 'string' && expression.startsWith('$$this')) return descend(scope.$$this, expression.split('.').slice(1));
  if (typeof expression === 'string' && expression.startsWith('$')) return descend(scope, expression.slice(1).split('.'));
  if (Array.isArray(expression)) return expression.map((item) => evaluate(item, scope));
  if (!isDoc(expression)) return expression;
  const [name] = Object.keys(expression);
  if (name?.startsWith('$')) {
    const operator = OPERATORS[name];
    if (!operator) throw new Error(`expression non simulée : ${name}`);
    return operator(expression[name] as never, scope);
  }
  return Object.fromEntries(Object.entries(expression).flatMap(([key, value]) => {
    const evaluated = evaluate(value, scope);
    return evaluated === undefined ? [] : [[key, evaluated]];
  }));
}

const included = (row: unknown, path: readonly string[]): unknown => {
  const [key, ...rest] = path;
  const value = descend(row, [key]);
  return rest.length === 0 || !isDoc(value) ? (rest.length === 0 ? value : undefined) : { [rest[0]]: included(value, rest) };
};

/** `$project` : `1` garde le champ (chemin pointé compris), toute autre valeur se calcule. */
export const projectedBy = (shape: Doc, row: Doc): Doc => Object.fromEntries(
  Object.entries({ _id: 1, ...shape }).flatMap(([key, wanted]) => {
    const value = wanted === 1 ? included(row, key.split('.')) : evaluate(wanted, row);
    return value === undefined ? [] : [[key.split('.')[0], value]];
  }),
);
