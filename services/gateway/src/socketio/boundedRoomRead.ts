/**
 * UNE LECTURE DE ROOM QUI NE LÈVE PAS ET NE PEND PAS — le cœur partagé des
 * lectures de grappe (#23599).
 *
 * Trois modules posent la même question à l'adaptateur — « quelles sockets
 * occupent cette room, sur toute la grappe ? » — et chacun a besoin des mêmes
 * deux propriétés avant de pouvoir composer un verdict :
 *
 * 1. **ne jamais rejeter**, parce que l'appelant est souvent sur un chemin dont
 *    le contrat est de ne pas rejeter (une rétractation, un départ de socket) ;
 * 2. **ne jamais PENDRE**, parce que `fetchSockets()` attend un `PUBSUB NUMSUB`
 *    sur un client posé avec `maxRetriesPerRequest: null` : connexion coupée,
 *    la commande est mise en file INDÉFINIMENT. Elle ne rejette pas, donc aucun
 *    `catch` ne la voit, donc la promesse ne settle pas. Mesuré sur un vrai
 *    `redis-server` tué en cours de route : encore `pending` à 14 s
 *    (`conversationRoomOccupants.ts`, constat C1 de l'audit de #21081).
 *
 * > **Un verdict fail-closed ne couvre que les issues qu'une promesse a.** La
 * > question à poser à toute garde bâtie sur un `try/catch` n'est pas « que
 * > fait-on d'une panne ? » mais « cette panne se PRÉSENTE-t-elle comme un
 * > rejet ? » — une attente infinie n'est ni un succès ni un échec, et c'est le
 * > seul des trois états qu'aucun `catch` ne nomme.
 *
 * ─── CE QUI N'EST PAS ICI, ET POURQUOI ──────────────────────────────────────
 *
 * **L'ÉCHÉANCE elle-même n'a pas de valeur par défaut dans ce module.** Chaque
 * famille déclare la sienne chez elle, avec sa mesure : deux lectures répondent
 * à deux questions, et rien ne garantit qu'elles doivent toujours s'accorder
 * sur leur patience. Leur égalité d'aujourd'hui (1 s partout) est une
 * coïncidence de mesure, pas un invariant — et un défaut partagé ici en ferait
 * un invariant par accident.
 *
 * **La COMPOSITION du verdict reste chez l'appelant** : qui est nommable, ce
 * qu'un `unproven` autorise, ce qu'une socket sans identité lisible vaut. C'est
 * là qu'un futur lot de cette famille ira le chercher, et c'est ce qui diffère
 * d'une famille à l'autre — `conversationRoomOccupantKeys` compose une
 * EXCLUSION (fail-closed sur l'innommable), `viewingDeviceRegistry` compose une
 * INCLUSION (l'innommable est simplement absent). Le même socle, deux
 * arbitrages opposés.
 */

/** Ce que la lecture rend, en TROIS phrases et non deux. */
export type RoomReadOutcome<S> =
  | { readonly kind: 'read'; readonly sockets: readonly S[] }
  | { readonly kind: 'unproven'; readonly cause: 'fetch-failed' | 'fetch-timeout' };

/** La surface d'`io` qu'une lecture de room exige, et rien de plus. */
export type RoomReadIO<S> = {
  in(room: string): { fetchSockets(): Promise<readonly S[]> };
};

export async function readRoomSockets<S>(input: {
  readonly io: RoomReadIO<S>;
  readonly room: string;
  /** REQUISE : voir le § « ce qui n'est pas ici » — aucune patience par défaut. */
  readonly deadlineMs: number;
  readonly onError: (error: unknown) => void;
  readonly onDeadline?: () => void;
}): Promise<RoomReadOutcome<S>> {
  // La lecture est enveloppée de façon à NE JAMAIS REJETER avant d'entrer dans
  // la course : une promesse abandonnée par `Promise.race` qui rejette plus
  // tard est un rejet SANS écouteur, ce qui termine le process sous le
  // `--unhandled-rejections=throw` par défaut de Node 22 (§ Critical Gotchas :
  // « `void p` exige TOUJOURS `p.catch(...)` » — ici c'est la course qui
  // détache, et la règle est la même).
  //
  // Le discriminant est une CHAÎNE, pas un booléen : la passerelle compile en
  // `strict: false`, où le rétrécissement sur un littéral booléen ne tient pas.
  type Settled =
    | { readonly tag: 'read'; readonly sockets: readonly S[] }
    | { readonly tag: 'failed'; readonly error: unknown };
  const read: Promise<Settled> = input.io
    .in(input.room)
    .fetchSockets()
    .then(
      (sockets): Settled => ({ tag: 'read', sockets }),
      (error): Settled => ({ tag: 'failed', error }),
    );

  let timer: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    read,
    new Promise<'deadline'>((resolve) => {
      timer = setTimeout(() => resolve('deadline'), input.deadlineMs);
      if (timer.unref) timer.unref();
    }),
  ]);
  if (timer !== undefined) clearTimeout(timer);

  if (outcome === 'deadline') {
    input.onDeadline?.();
    return { kind: 'unproven', cause: 'fetch-timeout' };
  }
  if (outcome.tag === 'failed') {
    input.onError(outcome.error);
    return { kind: 'unproven', cause: 'fetch-failed' };
  }
  return { kind: 'read', sockets: outcome.sockets ?? [] };
}
