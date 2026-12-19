import { createKnownPeopleStore, type KnownPeopleStore } from './known-people-store';

/**
 * LE cache de personnes de l'onglet (#23240) — une instance, comme
 * `KnownPeopleCache.shared` : nourri par toute charge que le cache de requêtes
 * reçoit (`known-people-binding.ts`), persisté par compte, lu par toute surface
 * qui n'a qu'un identifiant.
 */
export const knownPeople: KnownPeopleStore = createKnownPeopleStore();
