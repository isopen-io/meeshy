import type { Socket } from 'socket.io';

/**
 * LA SOCKET EST-ELLE ENCORE AU BOUT DU FIL ? (#23885, partagé par #24541)
 *
 * La question que doit poser tout verbe qui OUVRE un état par socket **après**
 * des lectures asynchrones. Pendant ces lectures, la socket peut mourir ; le
 * balayeur de départ est alors DÉJÀ passé, et ce que le verbe écrit en revenant
 * n'appartient plus à personne — aucune déconnexion ne le retirera, puisque
 * `socket.id` est unique à la connexion et qu'aucun verbe ne portera plus cette
 * clé.
 *
 * ─── POURQUOI `connected` SUFFIT, ET POURQUOI IL EST EXACT ──────────────────
 *
 * Socket.IO 4.8.4, `Socket._onclose` : il émet `disconnecting`, puis POURSUIT
 * SYNCHRONEMENT vers `_cleanup()` (sortie des rooms) et pose `connected = false`
 * avant d'émettre `disconnect`. Il n'existe donc **aucune micro-tâche** entre la
 * sortie des rooms et l'extinction du drapeau : un verbe qui reprend après un
 * départ voit toujours `connected === false`, et un verbe qui reprend avant voit
 * une socket qui est réellement encore dans ses rooms.
 *
 * ─── FAIL-CLOSED, SUR LA DÉCLARATION DE LA SOCKET ───────────────────────────
 *
 * `connected` est toujours posé sur une vraie instance Socket.IO. Le namespace
 * (`io.sockets.sockets`) dirait la même chose, mais un `?.` ou un `!== false`
 * défensif ferait disparaître la garde sous un double incomplet **sans qu'un
 * témoin rougisse**. Un harnais qui ne pose pas `connected` voit donc son verbe
 * REFUSÉ : c'est le harnais qu'on complète, jamais la garde qu'on relâche.
 *
 * ─── SA PLACE FAIT PARTIE DE LA GARANTIE ────────────────────────────────────
 *
 * Elle se pose **avant l'écriture et avant la diffusion**, et chaque site en
 * prouve la place par mutation : posée après l'écriture, elle laisse la
 * rétention qu'elle existe pour fermer ; posée après une diffusion qui PRÉEMPTE
 * (le `location:live-stopped` qu'un démarrage relaie, #23721), elle couperait un
 * partage vivant sans rien ouvrir à la place — un défaut pire que celui qu'on
 * ferme.
 *
 * Ses appelants, et la raison pour laquelle la règle est partagée plutôt
 * que recopiée : leurs balayeurs de départ sont DIFFÉRENTS et la conséquence est
 * la même.
 *
 * | verbe | son balayeur | ce que l'écriture orpheline coûte |
 * |---|---|---|
 * | `handleLiveLocationStart` | synchrone à dessein | jusqu'à **8 h** de position FIGÉE chez les pairs — sa seule fin de vie est sa minuterie |
 * | `_startInOrder` (frappe) | async, **hors file par décision** (#23990) | une entrée d'`activeTypers` pour la **vie du processus** — la carte n'a ni borne ni balayeur |
 * | `AuthHandler` (les deux portes d'admission) | `handleDisconnection`, sans effet sur une socket qu'aucune table ne connaît | un compte « connecté » pour la **vie du processus** : sa file hors ligne ne se remplit plus (#26458) |
 */
export function socketStillAlive(socket: Pick<Socket, 'connected'>): boolean {
  return socket.connected === true;
}
