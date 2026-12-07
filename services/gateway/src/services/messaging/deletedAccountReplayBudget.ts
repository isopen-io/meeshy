/**
 * Combien de retraits un BALAYAGE met, au plus, dans la file hors ligne
 * (#19575). La file d'un destinataire est bornée à
 * `DELIVERY_QUEUE_MAX_PER_USER` (500) par un LTRIM qui garde les plus RÉCENTES
 * arrivées : des milliers de `message:deleted` auraient ÉVINCÉ ce qui
 * attendait ce destinataire — ses vrais `message:new`, de toutes ses autres
 * conversations. Corriger un cache en en vidant un autre n'est pas corriger.
 *
 * Le budget vaut pour TOUT le balayage — tous les comptes purgés dans la même
 * passe, tous fils confondus — donc il borne chaque destinataire à un
 * cinquième de sa file, quelle que soit la façon dont les messages se
 * répartissent entre ses conversations et entre les comptes. Il porte sur les
 * messages les plus récents de chaque compte, ceux que les caches tiennent.
 * Au-delà, seul le direct part ; l'appareil hors ligne se rattrape à la
 * relecture (suite : voir la décision du 2026-12-07). Le direct, lui, n'a pas
 * de borne : il ne détruit rien chez personne.
 */
export const DELETED_ACCOUNT_OFFLINE_REPLAY_BUDGET = 100;

export type OfflineReplayBudget = { remaining: number };

export function createOfflineReplayBudget(): OfflineReplayBudget {
  return { remaining: DELETED_ACCOUNT_OFFLINE_REPLAY_BUDGET };
}
