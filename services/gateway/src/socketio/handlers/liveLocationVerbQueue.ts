import type { SerialQueue } from '../utils/serial-queue';
import { SerialQueue as Queue } from '../utils/serial-queue';

/**
 * LES VERBES `location:live-*` D'UNE SOCKET S'APPLIQUENT DANS L'ORDRE OÙ ELLE
 * LES A ÉMIS (#23880).
 *
 * Socket.IO délivre les événements d'une socket dans l'ordre d'émission ; ce
 * qui manquait est l'ordre d'APPLICATION. `handleLiveLocationStart` franchit
 * SIX lectures asynchrones avant d'ouvrir sa session (débit, normalisation,
 * appartenance, admission, minorité, blocage), `handleLiveLocationStop` n'en
 * franchit que TROIS : un arrêt émis APRÈS un démarrage se terminait donc AVANT
 * lui, et **il ne fermait rien** — au moment où il cherche la session, le
 * démarrage ne l'a pas encore ouverte.
 *
 * Le coût est celui que l'en-tête de `LocationHandler` chiffre pour le socket
 * mort : une session ouverte que personne ne suit, donc une épingle figée chez
 * les pairs jusqu'au terme serveur, **jusqu'à huit heures** — et le seul
 * `stopped` qu'ils reçoivent est parti AVANT le `started` qui la pose, si bien
 * qu'un client qui applique les deux dans l'ordre reçu garde la position
 * affichée. C'est le symptôme de #23864, où le client iOS arrête par prudence
 * quand l'accusé du démarrage tarde au-delà de 8 s, sans attendre d'accusé.
 *
 * ─── LA CLÉ EST LA SOCKET, et c'est de la mécanique, pas de la granularité ──
 *
 * Le critère de fin de #23880 dit « (conversation, compte) ». La file est par
 * SOCKET, pour deux raisons dont la première est contraignante :
 *
 * 1. **Une file ne préserve l'ordre d'arrivée que si l'on y entre AVANT le
 *    premier `await`** (cf. `utils/serial-queue.ts`). Le fil NORMALISÉ est le
 *    fruit d'une lecture asynchrone : keyer sur `(fil, compte)` ferait entrer
 *    deux verbes dans la file dans l'ordre où leurs CLÉS se résolvent — et
 *    `normalizeConversationId` est un cache, donc le premier verbe d'un fil
 *    paie une lecture que le second ne paie pas. L'ordre s'inverserait
 *    exactement là où on prétend le garantir. `socket.id` se lit synchronément.
 * 2. **Entre DEUX sockets, il n'y a aucun ordre d'émission à préserver** — rien
 *    ne dit laquelle a parlé la première. La course entre deux appareils d'un
 *    même compte est un défaut de PROPRIÉTÉ, pas d'ordre (#23858, #23879), et
 *    aucune file ne la corrige ; une file keyée sur le COMPTE ferait seulement
 *    de l'appareil le plus lent le frein de tous les autres.
 *
 * Par socket, la propriété est donc strictement plus forte que celle demandée :
 * tout ce qu'une socket émet s'applique dans l'ordre, fil par fil comme entre
 * fils. La clé ne se choisit pas au site d'appel — c'est ce module qui la tient,
 * pour qu'un futur verbe ne puisse pas en prendre une autre sans le dire ici.
 *
 * ─── CE QUI N'Y ENTRE PAS ───────────────────────────────────────────────────
 *
 * `handleSocketDisconnecting` est **synchrone à dessein** : il se déclenche sur
 * `disconnecting`, la dernière fenêtre où la socket est encore dans ses rooms,
 * et son doc-comment dit qu'une seule `await` suffirait à laisser la diffusion
 * partir après la sortie des rooms. L'enfiler le casserait. Un verbe resté dans
 * la file après cette mort est refusé par la garde de #23885, qui relit la
 * socket juste avant d'ouvrir : les deux gardes se composent, aucune ne
 * subsume l'autre.
 */
export class LiveLocationVerbQueue {
  private readonly queue: SerialQueue = new Queue();

  /** La socket, pas son identifiant : la clé est une décision de ce module. */
  inOrder<T>(socket: { readonly id: string }, verb: () => Promise<T>): Promise<T> {
    return this.queue.inOrder(socket.id, verb);
  }
}
