import { SHARED_LOCATION_PRECISIONS, type SharedLocationPrecision } from '@meeshy/shared/types/shared-location-constants';

type PlacedPerson = { readonly userId: string; readonly precision: SharedLocationPrecision; readonly updatedAt: string };

const fineness = (precision: SharedLocationPrecision): number => SHARED_LOCATION_PRECISIONS.indexOf(precision);
const keyOf = (userId: string): string => userId.toLowerCase();

const finer = <T extends PlacedPerson>(held: T, candidate: T): T => {
  const byPrecision = fineness(candidate.precision) - fineness(held.precision);
  if (byPrecision !== 0) return byPrecision < 0 ? candidate : held;
  return Date.parse(candidate.updatedAt) > Date.parse(held.updatedAt) ? candidate : held;
};

export function finestPerPerson<T extends PlacedPerson>(locations: readonly T[]): T[] {
  const kept = locations.reduce<ReadonlyMap<string, T>>((byPerson, location) => {
    const held = byPerson.get(keyOf(location.userId));
    return new Map([...byPerson, [keyOf(location.userId), held === undefined ? location : finer(held, location)]]);
  }, new Map());
  return [...kept.values()];
}
