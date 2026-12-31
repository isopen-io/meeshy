import { createKnownPeopleStore, type KnownPeopleStore } from './known-people-store';

/**
 * LE cache de personnes de l'onglet (#23240) — une instance, comme
 * `KnownPeopleCache.shared` : nourri par toute charge que le cache de requêtes
 * reçoit (`known-people-binding.ts`), persisté par compte, lu par toute surface
 * qui n'a qu'un identifiant.
 */
export const knownPeople: KnownPeopleStore = createKnownPeopleStore();

const RESTORE_PATIENCE_MS = 500;

let markRestored: () => void = () => undefined;
let restored = new Promise<void>((resolve) => {
  markRestored = resolve;
});

/** Le branchement dit ici quand les personnes gardées sur l'appareil sont relues, à l'ouverture puis à chaque changement de compte. */
export function knownPeopleRestoring(done: Promise<void>): void {
  restored = done;
  void done.then(markRestored);
}

/** Attend la relecture de l'appareil, jamais plus d'une demi-seconde : au-delà, le serveur redira les personnes (#26651). */
export const knownPeopleRestored = (): Promise<void> => Promise.race([restored, new Promise<void>((resolve) => setTimeout(resolve, RESTORE_PATIENCE_MS))]);
