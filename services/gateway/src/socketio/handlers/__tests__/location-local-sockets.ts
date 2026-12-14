/**
 * LE NAMESPACE LOCAL D'UN DOUBLE D'`io`, pour les harnais de `LocationHandler`
 * (#23600).
 *
 * Depuis que le registre des partages est MIROITÉ dans le sac des sockets qui
 * les hébergent, le handler résout ses sockets par `io.sockets.sockets` — le
 * namespace local, toujours présent sur un vrai `Server`. Les neuf doubles
 * d'`io` de ces suites ne portaient que `to`, donc `io.sockets` y était
 * `undefined` et le handler jetait.
 *
 * **Le remède n'est pas une lecture défensive côté production.** Un
 * `io.sockets?.sockets?.get(id)` ferait disparaître le miroir sous un double
 * incomplet sans que rien ne rougisse — un VERT sur une garde inerte, ce que
 * le dépôt mesure comme le pire des deux symptômes. Ce qui manque est dans le
 * HARNAIS, et c'est lui qu'on complète (#22029, #22130).
 *
 * Ce que le double rend fidèlement, et sa limite, écrite :
 *
 * - `io.sockets.sockets` est la carte que le handler interroge. Une suite qui
 *   n'y inscrit rien laisse le miroir muet — c'est le cas de celles qui
 *   n'observent que la carte d'instance, et c'est sans effet sur elles ;
 * - `io.in(room).fetchSockets()` rend les sockets INSCRITES, sans filtrer la
 *   room. C'est la vérité d'un nœud unique pour une suite qui n'en monte qu'un ;
 *   **la propriété de room, elle, se prouve sur deux vraies instances Socket.IO**
 *   (`live-location-cross-instance-23600.test.ts`), pas ici.
 */
export type LocalSocketsDouble = {
  readonly sockets: { readonly sockets: Map<string, unknown> };
  in(room: string): { fetchSockets(): Promise<readonly unknown[]> };
};

export function withLocalSockets<T extends object>(
  io: T,
  sockets: Map<string, unknown> = new Map(),
): T & LocalSocketsDouble {
  const augmented = io as T & Record<string, unknown>;
  augmented.sockets = { sockets };
  if (typeof augmented.in !== 'function') {
    augmented.in = () => ({ fetchSockets: async () => [...sockets.values()] });
  }
  return augmented as T & LocalSocketsDouble;
}

/**
 * UNE SOCKET VIVANTE, pour les harnais qui démarrent un partage (#23885).
 *
 * `handleLiveLocationStart` franchit six lectures asynchrones avant d'ouvrir sa
 * session, et `handleSocketDisconnecting` est SYNCHRONE : une socket morte
 * pendant ces lectures a déjà été ramassée quand le verbe revient, si bien que
 * la session ouverte après elle n'appartient plus à personne. La garde exige
 * donc que la socket se DÉCLARE connectée — `socket.connected === true` —, et
 * elle est **fail-closed** : une socket qui ne le dit pas ne reçoit pas de
 * session.
 *
 * C'est exactement le même arbitrage que celui écrit en tête de ce fichier pour
 * `io.sockets.sockets`, et pour la même raison : un `socket.connected !== false`
 * défensif ferait disparaître la garde sous un double incomplet **sans qu'un
 * témoin rougisse**. Ce qui manque est dans le HARNAIS.
 *
 * `ALIVE_SOCKET_FIELDS` est donc le site UNIQUE où ce champ se pose, et
 * `DEAD_SOCKET_FIELDS` son miroir — le seul moyen de PROUVER la garde, puisqu'un double muet serait
 * refusé pour la mauvaise raison.
 */
export const ALIVE_SOCKET_FIELDS = { connected: true } as const;

/** Le miroir : la socket a été ramassée, et elle le DIT. */
export const DEAD_SOCKET_FIELDS = { connected: false } as const;
