/**
 * Une commande `update` à pipeline `$set`, ÉVALUÉE sur des documents en mémoire.
 *
 * Un test qui compare la commande émise à celle qu'il attend ne vérifie que sa propre copie. Ici c'est la LIGNE
 * obtenue qui parle, avec les règles du moteur : une clé absente reste absente, `$add` propage le nul, `$setField`
 * veut un document. Toute forme inconnue JETTE. Les mêmes écritures sont jouées sur un MongoDB réel par
 * `conversation-stats-on-mongod.test.ts`.
 */
type Doc = Record<string, unknown>;
type Vars = Readonly<Record<string, unknown>>;
type Run = (expression: unknown, more?: Vars) => unknown;

const isDoc = (value: unknown): value is Doc =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

const asDoc = (value: unknown, operator: string): Doc => {
  if (!isDoc(value)) throw new Error(`${operator} veut un document, reçu ${JSON.stringify(value)}`);
  return value;
};

const typeOf = (value: unknown): string => {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  return isDoc(value) ? 'object' : typeof value;
};

const readPath = (path: string, doc: Doc, vars: Vars): unknown => {
  if (!path.startsWith('$$')) return walk(doc, path.slice(1).split('.'));
  const [name, ...keys] = path.slice(2).split('.');
  if (!(name in vars)) throw new Error(`variable inconnue : $$${name}`);
  return walk(vars[name], keys);
};

const walk = (from: unknown, keys: readonly string[]): unknown =>
  keys.reduce<unknown>((value, key) => (isDoc(value) ? value[key] : undefined), from);

const list = (operand: unknown): readonly unknown[] => operand as readonly unknown[];

const operators: Readonly<Record<string, (operand: unknown, run: Run) => unknown>> = {
  $literal: (value) => value,
  $add: (terms, run) =>
    list(terms).map((term) => run(term)).reduce((sum, term) => (typeof sum === 'number' && typeof term === 'number' ? sum + term : null)),
  $max: (terms, run) => Math.max(...list(terms).map((term) => run(term) as number)),
  $ifNull: (terms, run) => run(list(terms)[0]) ?? run(list(terms)[1]),
  $type: (value, run) => typeOf(run(value)),
  $eq: (terms, run) => run(list(terms)[0]) === run(list(terms)[1]),
  $gte: (terms, run) => (run(list(terms)[0]) as string) >= (run(list(terms)[1]) as string),
  $cond: (terms, run) => (run(list(terms)[0]) ? run(list(terms)[1]) : run(list(terms)[2])),
  $let: (operand, run) => {
    const { vars, in: body } = operand as { readonly vars: Doc; readonly in: unknown };
    return run(body, Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, run(value)])));
  },
  $getField: (operand, run) => {
    const { field, input } = operand as { readonly field: unknown; readonly input: unknown };
    return walk(run(input), [run(field) as string]);
  },
  $setField: (operand, run) => {
    const { field, input, value } = operand as { readonly field: unknown; readonly input: unknown; readonly value: unknown };
    return { ...asDoc(run(input), '$setField'), [run(field) as string]: run(value) };
  },
  $mergeObjects: (parts, run) =>
    list(parts).map((part) => run(part)).reduce<Doc>(
      (merged, part) => (part === undefined || part === null ? merged : { ...merged, ...asDoc(part, '$mergeObjects') }),
      {},
    ),
  $objectToArray: (value, run) => Object.entries(asDoc(run(value), '$objectToArray')).map(([k, v]) => ({ k, v })),
  $arrayToObject: (value, run) =>
    Object.fromEntries((run(value) as ReadonlyArray<{ readonly k: string; readonly v: unknown }>).map(({ k, v }) => [k, v])),
  $filter: (operand, run) => {
    const { input, cond } = operand as { readonly input: unknown; readonly cond: unknown };
    return list(run(input)).filter((item) => run(cond, { this: item }));
  },
};

const evaluate = (expression: unknown, doc: Doc, vars: Vars): unknown => {
  if (typeof expression === 'string' && expression.startsWith('$')) return readPath(expression, doc, vars);
  if (!isDoc(expression)) return expression;
  const [name] = Object.keys(expression);
  if (name === undefined || !name.startsWith('$')) {
    return Object.fromEntries(Object.entries(expression).map(([key, value]) => [key, evaluate(value, doc, vars)]));
  }
  const operator = operators[name];
  if (!operator) throw new Error(`opérateur non pris en charge : ${name}`);
  return operator(expression[name], (inner, more = {}) => evaluate(inner, doc, { ...vars, ...more }));
};

const matches = (doc: Doc, filter: Doc): boolean =>
  Object.entries(filter).every(([field, condition]) => {
    if (!isDoc(condition)) return doc[field] === condition;
    if ('$oid' in condition) return doc[field] === condition.$oid;
    if ('$type' in condition) return typeOf(doc[field]) === condition.$type;
    throw new Error(`filtre non pris en charge : ${JSON.stringify(condition)}`);
  });

type UpdateCommand = { readonly updates: ReadonlyArray<{ readonly q: Doc; readonly u: ReadonlyArray<{ readonly $set: Doc }> }> };
type Applied = { readonly reply: { readonly n: number; readonly ok: 1 }; readonly row: Doc | null };

/** La réponse du serveur, et la ligne telle qu'il l'aurait écrite (`null` : rien n'appariait). */
export function applyUpdateCommand(command: unknown, stored: Doc | null | undefined): Applied {
  const [{ q, u }] = (command as UpdateCommand).updates;
  if (!stored || !matches(stored, q)) return { reply: { n: 0, ok: 1 }, row: null };
  const written = Object.fromEntries(
    Object.entries(u[0].$set).map(([field, expression]) => [field, evaluate(expression, stored, { NOW: new Date() })]),
  );
  return { reply: { n: 1, ok: 1 }, row: { ...stored, ...written } };
}
