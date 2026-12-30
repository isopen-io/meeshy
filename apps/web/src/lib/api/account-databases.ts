import { forgetDeliveredTo } from '@/lib/media/delivered-pieces';
import { forgetInterruptedOf } from '@/lib/media/interrupted-downloads';
import { forgetKnownPeopleOf } from '@/lib/people/known-people-records';

import { forgetTusCheckpointsOf } from './tus-checkpoint';

/**
 * **CE QU'UN COMPTE LAISSE DANS LES BASES DE L'APPAREIL, ET RIEN D'AUTRE**
 * (#8682) — les reprises de ses envois (#11311), les personnes qu'il a vues
 * (#23240), ce que Meeshy lui a livré (#25951), ses téléchargements
 * interrompus (#26838). La déconnexion d'Ada supprimait les bases entières, et
 * Bob, resté sur l'appareil, recommençait ses téléversements. Chargé au geste (`account-caches.ts`) ; meilleur effort.
 */
export async function forgetAccountRows(userId: string, factory: IDBFactory): Promise<void> {
  await Promise.all([
    forgetTusCheckpointsOf(`u:${userId}`, factory),
    forgetKnownPeopleOf(userId, factory),
    forgetDeliveredTo(userId, factory),
    forgetInterruptedOf(userId, factory),
  ]);
}
