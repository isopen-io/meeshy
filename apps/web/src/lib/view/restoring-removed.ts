/**
 * **UN REFUS DÉFAIT LE RETRAIT, PAS LA RELECTURE** (#21807) — une liste retirée par
 * anticipation peut être relue pendant que la passerelle répond. Remettre la photo
 * d'avant effacerait cette relecture : seules les lignes retirées reviennent, chacune
 * à son rang d'avant, sur la liste telle qu'elle est maintenant.
 */
export function restoringRemoved<T>({
  current,
  before,
  removed,
  idOf,
}: {
  readonly current: readonly T[] | undefined;
  readonly before: readonly T[];
  readonly removed: readonly T[];
  readonly idOf: (entry: T) => string;
}): readonly T[] {
  const present = new Set((current ?? []).map(idOf));
  const returning = removed.filter((entry) => !present.has(idOf(entry)));
  return returning.reduce<readonly T[]>((list, entry) => {
    const rank = before.findIndex((candidate) => idOf(candidate) === idOf(entry));
    const at = rank < 0 ? list.length : Math.min(rank, list.length);
    return [...list.slice(0, at), entry, ...list.slice(at)];
  }, current ?? []);
}
