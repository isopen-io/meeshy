/**
 * Ce que MongoDB fait des commandes de `LoginAttemptService`, pour les doubles de test.
 *
 * Le même jeu de cas (`login-attempt-cases.ts`) passe sur ce double et sur un
 * MongoDB réel : c'est lui qui dit que le double ne ment pas. Un opérateur non
 * reproduit LÈVE, pour qu'une commande nouvelle ne passe jamais en silence.
 */
type Row = Record<string, unknown>;
type Command = {
  readonly findAndModify?: string;
  readonly query?: Record<string, unknown>;
  readonly update?: readonly { readonly $set: Record<string, unknown> }[];
};

const isAbsent = (value: unknown): value is null | undefined => value === null || value === undefined;

/** L'ordre des types en BSON, réduit à ceux du verrou : absent, nul, nombre, texte, date. */
const weigh = (value: unknown): readonly [number, number | string] => {
  if (value === undefined) return [0, 0];
  if (value === null) return [1, 0];
  if (typeof value === 'number') return [2, value];
  if (typeof value === 'string') return [3, value];
  if (value instanceof Date) return [4, value.getTime()];
  throw new Error(`type non reproduit par le double : ${typeof value}`);
};
const compare = (left: unknown, right: unknown): number => {
  const [a, b] = [weigh(left), weigh(right)];
  return a[0] - b[0] || (a[1] === b[1] ? 0 : a[1] > b[1] ? 1 : -1);
};

const literalDate = (expression: object): Date | null =>
  '$date' in expression ? new Date((expression as { $date: string }).$date) : null;

function evaluate(expression: unknown, row: Row): unknown {
  if (typeof expression === 'string' && expression.startsWith('$')) return row[expression.slice(1)];
  if (typeof expression !== 'object' || expression === null) return expression;
  const date = literalDate(expression);
  if (date) return date;
  const [operator, operands] = Object.entries(expression)[0] as [string, unknown[]];
  const values = operands.map((operand) => evaluate(operand, row));
  const numbers = () => values.filter((value): value is number => typeof value === 'number');
  switch (operator) {
    case '$ifNull': return isAbsent(values[0]) ? values[1] : values[0];
    case '$cond': return values[0] ? values[1] : values[2];
    case '$and': return values.every(Boolean);
    case '$eq': return compare(values[0], values[1]) === 0;
    case '$gt': return compare(values[0], values[1]) > 0;
    case '$gte': return compare(values[0], values[1]) >= 0;
    case '$lt': return compare(values[0], values[1]) < 0;
    case '$lte': return compare(values[0], values[1]) <= 0;
    case '$max': return numbers().length === 0 ? null : Math.max(...numbers());
    case '$min': return numbers().length === 0 ? null : Math.min(...numbers());
    case '$add':
    case '$subtract': {
      if (values.some(isAbsent)) return null;
      const [left, right] = values as [number, number];
      return operator === '$add' ? left + right : left - right;
    }
    default: throw new Error(`opérateur de pipeline non reproduit par le double : ${operator}`);
  }
}

/** Un filtre compare à type égal : `{ $gt: date }` ne retient ni `null` ni l'absence. */
function matches(row: Row, query: Record<string, unknown>): boolean {
  return Object.entries(query).every(([key, condition]) => {
    if (key === '$nor') return !(condition as Record<string, unknown>[]).some((branch) => matches(row, branch));
    const [operator, raw] = Object.entries(condition as Record<string, unknown>)[0]!;
    if (operator === '$oid') return row.id === raw;
    const expected = typeof raw === 'object' && raw !== null ? literalDate(raw) : raw;
    if (weigh(row[key])[0] !== weigh(expected)[0]) return false;
    if (operator === '$gt') return compare(row[key], expected) > 0;
    if (operator === '$gte') return compare(row[key], expected) >= 0;
    throw new Error(`opérateur de requête non reproduit par le double : ${operator}`);
  });
}

const served = (value: unknown): unknown => (value instanceof Date ? { $date: value.toISOString() } : value);

/**
 * Applique la commande à `row`, EN PLACE, et rend ce que MongoDB rendrait.
 * Un étage `$set` lit le document tel qu'il ENTRE dans l'étage.
 */
export function runLoginAttemptCommand(row: Row, command: unknown): { ok: 1; value: Row | null } {
  const { findAndModify, query, update } = command as Command;
  if (findAndModify !== 'User' || !query || !update) throw new Error('commande inattendue sur le compteur de connexion');
  if (!matches(row, query)) return { ok: 1, value: null };
  for (const { $set } of update) {
    const written = Object.entries($set).map(([key, expression]) => [key, evaluate(expression, row)] as const);
    for (const [key, value] of written) if (value !== undefined) row[key] = value;
  }
  return {
    ok: 1,
    value: Object.fromEntries(['failedLoginAttempts', 'lockedUntil', 'lockedReason'].map((key) => [key, served(row[key])])),
  };
}

/** Un `$runCommandRaw` sur un magasin de lignes : la commande va à la ligne qu'elle nomme. */
export const loginAttemptCommands = (rows: readonly Row[]) => async (command: unknown) => {
  const wanted = (command as { query: { _id: { $oid: string } } }).query._id.$oid;
  const row = rows.find(({ id }) => id === wanted);
  return row ? runLoginAttemptCommand(row, command) : { ok: 1 as const, value: null };
};

/** Un `$runCommandRaw` sans mémoire, pour les suites dont le verrou n'est pas le sujet : chaque commande voit un compte neuf. */
export const freshLoginAttempts = async (command: unknown) => {
  const { $oid: id } = (command as { query: { _id: { $oid: string } } }).query._id;
  return runLoginAttemptCommand({ id, failedLoginAttempts: 0, lockedUntil: null, lockedReason: null }, command);
};
