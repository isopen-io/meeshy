/**
 * La borne partagée des fan-outs de notification — extrait de
 * `NotificationService.ts` (#7093).
 */

/**
 * Borne appliquée à chaque lecture de graphe qui alimente un fan-out de
 * notification. Elle tient le coût sur un post viral ou un auteur à très grand
 * carnet — et elle est nommée pour que le seuil de saturation soit LE MÊME que
 * celui écrit dans le `take` : une constante partagée ne peut pas dériver du
 * test qui la surveille.
 *
 * Les requêtes prennent `FANOUT_ROW_CAP + 1`. La ligne excédentaire est un
 * TÉMOIN, jamais un destinataire : elle est lue, comptée, puis jetée par un
 * `slice`, de sorte que la borne de DIFFUSION reste à sa valeur pendant que sa
 * saturation devient dicible. Sans elle, il faudrait déduire la troncature de
 * « la requête a rendu autant de lignes que la borne » — ce qui déclare tronqué
 * un seau de très exactement `FANOUT_ROW_CAP` engagés, alors qu'il est complet,
 * et fait crier au loup à chaque publication d'un auteur à exactement 500 amis.
 *
 * Portée du témoin : sur une requête sans `distinct` (les amitiés) il est EXACT —
 * une 501e ligne existe si et seulement si la base en avait plus de 500. Les
 * engagés d'un post se comptent autrement : `FANOUT_ENGAGEMENT_WINDOW`.
 */
export const FANOUT_ROW_CAP = 500;

/**
 * Combien des derniers gestes d'un post (commentaires, réactions) se relisent
 * pour trouver qui s'y est engagé (#26460). Une même personne peut en porter
 * beaucoup, d'où une fenêtre plus large que la borne de diffusion.
 *
 * Pas de `distinct` : sur MongoDB, Prisma dédoublonne en mémoire APRÈS avoir tout
 * lu, donc `take` ne bornait rien et chaque commentaire relisait tout le post. La
 * requête prend `FANOUT_ENGAGEMENT_WINDOW + 1` lignes, la dernière en témoin : au-delà,
 * une personne engagée plus tôt n'est plus prévenue, et le seau se dit tronqué.
 */
export const FANOUT_ENGAGEMENT_WINDOW = 1_000;
