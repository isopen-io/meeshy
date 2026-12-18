import { SerialQueue } from '../utils/serial-queue';

/**
 * LES VERBES `typing:*` D'UNE SOCKET S'APPLIQUENT DANS L'ORDRE OÙ ELLE LES A
 * ÉMIS (#23990).
 *
 * Même classe que #23880, avec une asymétrie PIRE : là six lectures contre
 * trois, ici **six contre ZÉRO**.
 *
 * `handleTypingStart` franchit `checkLimit`, `normalizeConversationId`,
 * `resolveParticipant`, `isEndToEnd`, `shouldShowTypingIndicator` et
 * `_resolveTypingIdentity` avant que `_trackTyping` écrive l'entrée.
 * `handleTypingStop` n'en franchit AUCUNE : sa première instruction utile est la
 * garde SYNCHRONE de #20987, qui lit cette même carte pour sortir sans E/S quand
 * rien n'est suivi. Un arrêt émis derrière un démarrage lisait donc une carte où
 * rien n'était encore écrit, **retournait sans rien retracter**, et le démarrage
 * émettait sa pastille ensuite.
 *
 * Mesuré sur `dev` nu avant le correctif : la room ne reçoit que `typing:start`.
 *
 * ─── CE QUE LE DÉFAUT COÛTE, ET POURQUOI C'EST UN DÉFAUT ET PAS UN CHOIX ────
 *
 * La pastille « écrit… » reste allumée chez les pairs jusqu'au minuteur de
 * sécurité RÉCEPTEUR des clients, 15 s plus tard. C'est exactement le symptôme
 * que l'émetteur web a été écrit pour éviter, dans ces mots
 * (`apps/web/src/lib/view/use-typing-emitter.ts`) : *« jamais un frappeur
 * fantôme qui ne s'éteint qu'au minuteur de sécurité RÉCEPTEUR de l'autre bout,
 * 15 s plus tard »*. Le client fait ce qu'il faut ; c'est le serveur qui perdait
 * l'arrêt.
 *
 * Et le couple start/stop dos à dos est la forme NOMINALE de ces deux gestes,
 * pas un cas limite — le handler le dit lui-même à l'endroit où il rouvre la
 * fenêtre d'étranglement : *« start→stop→start is the common "send a message
 * then immediately type the next" flow, and leave→re-enter→type is its
 * equivalent across a conversation switch »*. `typing:start` n'est émis qu'UNE
 * fois par salve côté client (`emitting.current`), donc rien n'amortit
 * l'inversion.
 *
 * ─── LA CLÉ EST LA SOCKET, et c'est de la mécanique, pas de la granularité ──
 *
 * 1. **Une file ne préserve l'ordre d'arrivée que si l'on y entre AVANT le
 *    premier `await`** (cf. `utils/serial-queue.ts`). Le fil NORMALISÉ est le
 *    fruit d'une lecture asynchrone, et `normalizeConversationId` est un
 *    CACHE : keyer sur `(fil, compte)` ferait entrer deux verbes dans la file
 *    dans l'ordre où leurs CLÉS se résolvent — le premier verbe d'un fil paie
 *    une lecture que le second ne paie pas, donc l'ordre s'inverserait
 *    exactement là où on prétend le garantir. `socket.id` se lit synchronément.
 * 2. **Entre DEUX sockets, il n'y a aucun ordre d'émission à préserver.** Une
 *    file keyée sur le compte ferait seulement de l'appareil le plus lent le
 *    frein de tous les autres — et la suppression multi-appareil, qui est la
 *    coordination RÉELLE entre appareils d'un compte, se joue ailleurs
 *    (`_anotherDeviceIsTyping`, qui interroge la grappe).
 *
 * ─── CE QUI N'Y ENTRE PAS, ET POURQUOI ──────────────────────────────────────
 *
 * `handleSocketDisconnecting` n'est pas enfilé. Il n'est pas keyé par une
 * socket qu'on lui passe — il reçoit un `socketId` et la liste des AUTRES
 * sockets du compte — et il est la rétractation de dernier recours : l'enfiler
 * derrière un `typing:start` en vol ferait partir sa diffusion APRÈS la sortie
 * des rooms, c'est-à-dire vers personne.
 *
 * **Cette moitié-là est juste. La seconde était FAUSSE, et #24541 l'a mesuré.**
 * Elle affirmait ici qu'un démarrage encore en vol laissait « une entrée que le
 * prochain arrêt — ou la déconnexion suivante — ramasse », et que le pire cas
 * restait borné aux 15 s du filet client. Il n'y a NI prochain arrêt NI
 * déconnexion suivante : la socket est morte et son `socket.id` est unique à la
 * connexion, donc plus aucun verbe ne portera cette clé. `activeTypers` n'ayant
 * ni borne ni balayeur, l'entrée restait pour la vie du processus.
 *
 * Ce n'est donc pas la file qui ferme ce cas, mais une garde chez le verbe :
 * `socketStillAlive` (`utils/socketStillAlive.ts`), interrogée juste avant
 * l'écriture. La file garde l'ORDRE des verbes d'une socket vivante ; elle n'a
 * jamais eu de prise sur ce qu'un verbe écrit après la mort de la sienne.
 *
 * > **La prémisse d'une décision est une affirmation comme les autres, y
 * > compris quand elle accompagne un correctif juste.** Celle-ci a voyagé dans
 * > le même commit qu'une garantie mesurée, et s'en est lue comme une seconde.
 */
export class TypingVerbQueue {
  private readonly queue = new SerialQueue();

  /** La socket, pas son identifiant : la clé est une décision de ce module. */
  inOrder<T>(socket: { readonly id: string }, verb: () => Promise<T>): Promise<T> {
    return this.queue.inOrder(socket.id, verb);
  }
}
