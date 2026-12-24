/**
 * Un `where` de `Message` sert-il encore un message dont l'échéance de durée de
 * vie (#26334) est `lifetimeEndsAt` ? N'évalue QUE cette colonne : toute autre
 * condition est tenue pour satisfaite, si bien que le verdict ne dépend que du
 * filtre de vie — et qu'un `where` sans filtre rend `true` sur un message échu.
 */
type Row = { readonly lifetimeEndsAt?: Date | null };

const asList = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [value]);

const meets = (condition: unknown, row: Row): boolean => {
  if (condition === null) return row.lifetimeEndsAt === null || row.lifetimeEndsAt === undefined;
  const { isSet, gt } = condition as { readonly isSet?: boolean; readonly gt?: Date };
  if (isSet !== undefined) return isSet === (row.lifetimeEndsAt !== undefined);
  return gt !== undefined && row.lifetimeEndsAt instanceof Date && row.lifetimeEndsAt > gt;
};

export function servesLifetime(where: unknown, row: Row): boolean {
  if (typeof where !== 'object' || where === null) return true;
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return asList(value).every((clause) => servesLifetime(clause, row));
    if (key === 'OR') return asList(value).some((clause) => servesLifetime(clause, row));
    return key === 'lifetimeEndsAt' ? meets(value, row) : true;
  });
}

const HOUR_MS = 3_600_000;

/** Le contrat d'une lecture : l'échu est exclu ; l'avenir, le nul et l'absent restent servis. */
export function expectLifetimeFilter(where: unknown): void {
  const now = Date.now();
  expect({
    echu: servesLifetime(where, { lifetimeEndsAt: new Date(now - HOUR_MS) }),
    avenir: servesLifetime(where, { lifetimeEndsAt: new Date(now + HOUR_MS) }),
    nul: servesLifetime(where, { lifetimeEndsAt: null }),
    absent: servesLifetime(where, {}),
  }).toEqual({ echu: false, avenir: true, nul: true, absent: true });
}

/** La clause `AND: [messageLifetimeOpen()]`, pour un témoin qui compare un `where` entier. */
export const LIFETIME_OPEN = [
  { OR: [{ lifetimeEndsAt: { isSet: false } }, { lifetimeEndsAt: null }, { lifetimeEndsAt: { gt: expect.any(Date) } }] },
];

const isLifetimeClause = (clause: unknown): boolean =>
  Array.isArray((clause as { OR?: unknown })?.OR) && ((clause as { OR: object[] }).OR).every((branch) => 'lifetimeEndsAt' in branch);

/** Le `where` sans sa clause de vie — pour un double qui en interprète le reste. */
export function withoutLifetime<W>(where: W): W {
  const { AND, ...rest } = (where ?? {}) as { AND?: unknown };
  if (!Array.isArray(AND)) return where;
  const kept = AND.filter((clause) => !isLifetimeClause(clause));
  return (kept.length > 0 ? { ...rest, AND: kept } : rest) as W;
}
