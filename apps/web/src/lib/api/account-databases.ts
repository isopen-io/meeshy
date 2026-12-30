import { eraseSavedRows } from '@/lib/gallery/saved-registry';
import { forgetDeliveredTo } from '@/lib/media/delivered-pieces';
import { forgetKnownPeopleOf } from '@/lib/people/known-people-records';

import type { ACCOUNT_DATABASE_NAMES } from './account-caches';
import { forgetTusCheckpointsOf } from './tus-checkpoint';

type AccountDatabase = (typeof ACCOUNT_DATABASE_NAMES)[number];

/**
 * **CE QU'UN COMPTE LAISSE DANS LES BASES DE L'APPAREIL, ET RIEN D'AUTRE**
 * (#8682) — les reprises de ses envois (#11311), les personnes qu'il a vues
 * (#23240), ce que Meeshy lui a livré (#25951), ses téléchargements
 * interrompus (#26838). La déconnexion d'Ada supprimait les bases entières, et
 * Bob, resté sur l'appareil, recommençait ses téléversements.
 *
 * Une base qui REFUSE l'effacement part entière, elle seule : garder une ligne
 * d'Ada coûterait plus à Ada que ses reprises à Bob.
 */
const ERASERS: Readonly<Record<AccountDatabase, (userId: string, factory: IDBFactory) => Promise<void>>> = {
  'meeshy-tus': (userId, factory) => forgetTusCheckpointsOf(`u:${userId}`, factory),
  'meeshy-people': forgetKnownPeopleOf,
  'meeshy-delivered': forgetDeliveredTo,
  /* Le module des téléchargements n'entre pas au précache pour son seul effacement (#25664) ; ses clés commencent par le compte. */
  'meeshy-interrupted': (userId, factory) => eraseSavedRows({ factory, database: 'meeshy-interrupted' }, (key) => key.startsWith(`${userId}:`)),
};

/** Chargé au geste (`account-caches.ts`). */
export async function forgetAccountRows(userId: string, factory: IDBFactory): Promise<void> {
  await Promise.all(
    Object.entries(ERASERS).map(([database, erase]) =>
      erase(userId, factory).catch(() => {
        factory.deleteDatabase(database);
      }),
    ),
  );
}
