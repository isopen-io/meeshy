/**
 * LA PORTÉE D'UN LECTEUR, DITE EN LANGAGE MONGODB (#26911).
 *
 * Prisma enferme un `where` entier dans une expression (`$expr`) : MongoDB passe
 * alors plus de temps à choisir un plan qu'à lire. La même portée, dite en
 * filtre ordinaire, se planifie en une fraction de ce temps.
 *
 * Aucune loi ne s'écrit ici. Le `where` que l'appelant a composé (membre,
 * plancher, masquage, curseur, loi de sortie) est TRADUIT, clause par clause, et
 * une forme que cette traduction ne connaît pas rend `null` : l'appelant garde
 * alors Prisma. Ce qu'un tel filtre trouve est DÉSIGNÉ, jamais servi : la
 * relecture par Prisma, sous le `where` d'origine, décide seule.
 */
import type { Prisma } from '@meeshy/shared/prisma/client';
import { mongoDate, oid } from './carriedByMessages';

export type NativeFilter = Prisma.InputJsonObject;

const IDENTIFIERS: Readonly<Record<string, string>> = { id: '_id', conversationId: 'conversationId' };
const COLUMNS: ReadonlySet<string> = new Set([
  'createdAt', 'deletedAt', 'encryptionMode', 'isEncrypted', 'translations', 'isViewOnce', 'isBlurred', 'effectFlags', 'ephemeralDuration', 'expiresAt', 'messageSource', 'messageType',
]);

/** Les seules colonnes comparées par ordre : jamais nulles. Prisma range un `null` écrit AVANT toute valeur, MongoDB ne le compare pas (#26469). */
const ORDERED: ReadonlySet<string> = new Set(['id', 'createdAt']);
const COMPARISONS: Readonly<Record<string, string>> = { gt: '$gt', gte: '$gte', lt: '$lt', lte: '$lte' };

type Operand = Prisma.InputJsonValue | null;
type Clause = Readonly<Record<string, unknown>>;

const isClause = (value: unknown): value is Clause =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);

/** `undefined` : une valeur que cette traduction ne connaît pas. */
const operandOf = (value: unknown, identifier: boolean): Operand | undefined => {
  if (value === null) return null;
  if (value instanceof Date) return mongoDate(value);
  if (typeof value === 'string') return identifier ? oid(value) : value;
  return typeof value === 'number' || typeof value === 'boolean' ? value : undefined;
};

const PRESENT = { $exists: true } as const;

/**
 * Prisma n'apparie un champ ABSENT à aucune comparaison : `$exists` le dit à
 * MongoDB, qui le lirait comme `null`. Un seul écart, qui restreint : sur une
 * colonne `Json`, `not: { equals: null }` garde chez Prisma un `null` ÉCRIT,
 * qu'aucune recherche n'a de raison de lire.
 */
function conditionOf(operator: string, value: unknown, identifier: boolean): NativeFilter | null {
  if (operator === 'isSet') return typeof value === 'boolean' ? { $exists: value } : null;
  if (operator === 'in' || operator === 'notIn') {
    const operands = Array.isArray(value) ? value.map((item) => operandOf(item, identifier)) : [undefined];
    if (operands.some((operand) => operand === undefined || operand === null)) return null;
    return { [operator === 'in' ? '$in' : '$nin']: operands as Prisma.InputJsonValue[], ...PRESENT };
  }
  if (operator === 'not' && isClause(value)) return Object.keys(value).join() === 'equals' ? conditionOf('not', value.equals, identifier) : null;
  const operand = operandOf(value, identifier);
  if (operand === undefined) return null;
  if (operator === 'equals') return { $eq: operand, ...PRESENT };
  if (operator === 'not') return { $ne: operand, ...PRESENT };
  return Object.hasOwn(COMPARISONS, operator) && operand !== null ? { [COMPARISONS[operator]]: operand } : null;
}

/** Toutes traduites, ou `null` : une clause perdue en silence élargirait la portée. */
const everyOne = (filters: readonly (NativeFilter | null)[]): NativeFilter[] | null =>
  filters.every((filter): filter is NativeFilter => filter !== null) ? [...filters] : null;

const clausesOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value]);

function columnFilter(column: string, value: unknown): NativeFilter | null {
  const identifier = Object.hasOwn(IDENTIFIERS, column);
  if (!identifier && !COLUMNS.has(column)) return null;
  const operators: ReadonlyArray<readonly [string, unknown]> = isClause(value) ? Object.entries(value).filter(([, operand]) => operand !== undefined) : [['equals', value]];
  if (!ORDERED.has(column) && operators.some(([operator]) => Object.hasOwn(COMPARISONS, operator))) return null;
  const conditions = everyOne(operators.map(([operator, operand]) => conditionOf(operator, operand, identifier)));
  return conditions && { $and: conditions.map((condition) => ({ [identifier ? IDENTIFIERS[column] : column]: condition })) };
}

const COMBINATORS: ReadonlySet<string> = new Set(['AND', 'OR', 'NOT']);

/** Les colonnes qu'une clause nomme, et celles dont elle demande la présence. */
const columnsOf = (clause: unknown): readonly string[] => !isClause(clause) ? [] : Object.entries(clause).flatMap(([key, value]) =>
  COMBINATORS.has(key) ? clausesOf(value).flatMap(columnsOf) : isClause(value) && 'isSet' in value ? [key, 'isSet'] : [key]);

/**
 * Une négation, sur UNE colonne. Prisma écarte une ligne où le champ nié est
 * ABSENT (#8309) ; à plusieurs champs, ou sur `isSet`, ce qu'il garde ne se dit
 * plus simplement, et la clause n'est pas traduite.
 */
function negationOf(clause: unknown): NativeFilter | null {
  const columns = [...new Set(columnsOf(clause))];
  const denied = columns.length === 1 ? nativeFilterOf(clause) : null;
  return denied && { $and: [{ [IDENTIFIERS[columns[0]] ?? columns[0]]: PRESENT }, { $nor: [denied] }] };
}

const saysNothing = (filter: NativeFilter): boolean =>
  Object.keys(filter).length === 0 || (Array.isArray(filter.$and) && filter.$and.every(saysNothing));

/** Le même ensemble de messages que `where`, ou `null` quand une de ses formes n'est pas connue ici. */
export function nativeFilterOf(where: unknown): NativeFilter | null {
  if (!isClause(where)) return null;
  const parts = everyOne(Object.entries(where).filter(([, value]) => value !== undefined).map(([key, value]) => {
    if (!COMBINATORS.has(key)) return columnFilter(key, value);
    const branches = everyOne(clausesOf(value).map(key === 'NOT' ? negationOf : nativeFilterOf));
    if (branches === null) return null;
    // Dans un OU, une branche qui ne dit rien garde TOUT pour MongoDB et RIEN pour Prisma.
    if (key === 'OR') return branches.length === 0 || branches.some(saysNothing) ? null : { $or: branches };
    return { $and: branches };
  }));
  const filled = parts?.filter((part) => !saysNothing(part));
  if (!filled) return null;
  return filled.length === 0 ? {} : { $and: filled };
}
