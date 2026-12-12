import { ADMIN_PERMISSIONS_QUERY_KEY } from '@/lib/api/admin';
import { appQueryClient } from '@/lib/api/query-client';

import type { AdminIdentityFixture } from './admin-assertions';

/**
 * **LA MATRICE SERVIE À UN TÉMOIN D'ADMINISTRATION EST UN FAIT DU TÉMOIN, QUE
 * NUL VOISIN NE RETIRE** (#22835).
 *
 * `appQueryClient` s'abonne à `sessionStore` (`api/query-client.ts`, D-6) et
 * VIDE tout le cache dès que l'identité de session change. Les deux magasins
 * étant des singletons de MODULE, partagés par tous les fichiers d'un même
 * processus `bun test`, un voisin qui établit ou quitte une session — y compris
 * par un travail asynchrone qui ATTERRIT après la fin de son fichier — retirait
 * la matrice qu'un témoin d'administration venait de poser par `setQueryData` :
 * la portée (`useAdminReach`) retombait fermée, et un lien d'entité se rendait
 * en `<span>`. D'où deux verdicts sur un même commit (#22835), et le rouge de
 * `dev` du 2026-12-11 (« seule la colonne primaire porte un lien », 0 lien).
 *
 * La matrice se pose donc en DEUX endroits dont un seul survit à `clear()` :
 * la donnée (ce que le premier rendu lit) ET les DÉFAUTS de la clé, qui vivent
 * sur le client et non dans le cache (`QueryClient.clear()` ne vide que les
 * deux caches, vérifié sur query-core 5.108). Un vidage venu d'ailleurs est
 * alors sans effet : la requête se recrée AVEC sa donnée, synchroniquement, au
 * rendu suivant.
 *
 * `staleTime` n'y est pas posé : `adminIdentityQueryOptions` le déclare lui-même
 * (5 min), et une option déclarée par l'appelant l'emporte sur un défaut.
 * `initialData` n'est déclarée par aucun appelant — c'est pourquoi le défaut
 * tient.
 */
export function serveAdminMatrix(identity: AdminIdentityFixture): void {
  appQueryClient.setQueryDefaults(ADMIN_PERMISSIONS_QUERY_KEY, { initialData: identity });
  appQueryClient.setQueryData(ADMIN_PERMISSIONS_QUERY_KEY, identity);
}

/**
 * **CE QUE LE TÉMOIN SUIVANT NE DOIT PAS HÉRITER** — à appeler avec le vidage
 * du cache, entre deux témoins : sans ce retrait, un témoin qui monte SANS
 * identité (la matrice « en vol », le lecteur traité comme inconnu) lirait
 * encore celle du témoin précédent, et la garde fail-closed verdirait à tort.
 */
export function stopServingAdminMatrix(): void {
  appQueryClient.setQueryDefaults(ADMIN_PERMISSIONS_QUERY_KEY, {});
}
