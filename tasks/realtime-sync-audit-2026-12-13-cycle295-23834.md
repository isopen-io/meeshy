# Cycle 295 — un message de conversation de LIEN n'atteignait pas un pair qui avait fermé le fil (#23834)

## D'où vient ce lot

De la troisième et dernière trouvaille du balayage du cycle 293. C'est la plus
grave des trois : ce qui se perdait n'était pas un compteur ni une pastille,
c'était **le message**.

## Le défaut

`broadcastLinkMessage` est le seul éventail d'un message envoyé dans une
conversation de lien de partage — le SEUL transport d'envoi d'un participant
anonyme. Il émettait en direct vers `ROOMS.conversation(conversationId)` et rien
d'autre, et son doc-comment le justifiait ainsi :

> « `AuthHandler` joins every conversation room at connection time, so a
> participant sitting on the list is still IN the room »

**C'est exactement la prémisse que #20989 a mesurée FAUSSE**, et sa réfutation
était déjà écrite dans le dépôt, dans `reactionAudience.ts` : un client **quitte
délibérément** cette room en fermant le fil
(`ConversationHandler.handleConversationLeave`, que le SDK iOS émet à la
fermeture), et un départ délibéré ne pose **aucun** marqueur d'injoignabilité —
les seuls écrivains de `unreachableConversations` sont des ÉCHECS de jonction.

L'éventail arme bien une file (`enqueueOfflineLinkMessage`), mais elle saute le
même pair, par l'arithmétique d'`offlineParticipantQueue` : connecté, rien ne le
dit injoignable ⇒ `reachableHere` vrai ⇒ `continue` ⇒ **aucune entrée**. Hors de
la room pour l'émission, hors de la file pour le rejeu : **les deux canaux le
manquent, et il n'y en a pas de troisième.** Seule la réouverture du fil, qui
relit par REST, ramenait le message.

Les deux autres canaux de l'éventail ne compensent pas : la pastille et la remise
automatique ne portent pas le CORPS du message.

## Ce que ce lot a appris

### Un commentaire réfuté ailleurs reste une AUTORISATION là où il vit

Le dépôt avait mesuré cette prémisse fausse, l'avait écrite en toutes lettres, et
avait corrigé cinq jumeaux sur cette base (`broadcastMessageMutation` pour
`deleted` / `expired` / `pinned` / `unpinned`, `emitMessageDeletedToAudience`,
`broadcastViewOnceFact`, les quatre émetteurs de réaction). **Le sixième site
portait la phrase réfutée, et elle s'y lisait comme une décision instruite** —
le paragraphe explique même pourquoi l'absence d'un quatrième canal n'est pas un
oubli, ce qui est vrai, et qui donne à l'ensemble l'air d'avoir été pesé.

> **Réfuter une prémisse ne la retire pas des endroits où elle est écrite.** La
> question à poser en corrigeant une loi d'audience n'est pas « ai-je corrigé les
> sites que je connais ? » mais **« qui ÉCRIT encore la phrase que je viens de
> mesurer fausse ? »** — et elle se répond par une recherche sur la phrase, pas
> sur le symptôme. Le site fautif ne ressemblait à rien : il compile, ses
> témoins passent, et son commentaire est plus long que la moyenne.

C'est la même forme que la leçon du cycle 293 (« une règle énoncée au-dessus
d'une moitié ne traverse pas vers l'autre »), vue depuis l'autre bout : là, la
règle juste n'avait pas voyagé ; ici, la règle FAUSSE est restée.

## L'implémentation

L'émission passe par la loi que la famille applique déjà — `loadLiveAudience` +
`conversationAudienceRooms` — qui rend la room du fil PLUS les rooms personnelles
des participants vivants, en **un seul argument** : Socket.IO ne dédoublonne par
socket que PAR ÉMISSION, donc deux appels `to` seraient deux copies pour qui est
dans les deux.

La lecture est un paramètre OPTIONNEL, et c'est délibéré : absente ou tombée,
l'adresse redevient la room du fil seule — le comportement d'avant ce lot, jamais
« personne ». La dégradation est monotone, et deux témoins la gèlent.

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| `src/socketio/` + routes de lien + file hors ligne | voir le commentaire de clôture |
| témoins neufs | **4** |

### ROUGE prouvé deux fois

| mutation | ce qui tombe |
|---|---|
| l'émission revient à la room du fil SEULE (le défaut) | **1**, et c'est le bon : les deux témoins de dégradation restent verts, puisqu'ils décrivent ce repli |
| une émission PAR room (le double-comptage) | **2**, dont « une seule émission par événement » |

La première mutation ne fait tomber qu'un témoin, et c'est une propriété, pas une
faiblesse : les deux témoins de repli DÉCRIVENT le comportement vers lequel la
mutation ramène. Un jeu où les quatre tomberaient ne distinguerait plus « le
correctif est parti » de « le repli est cassé ».

## Ce qui reste, nommé

- **La file reste désarmée pour un pair connecté hors room, quelle que soit la
  famille.** Ce lot ferme l'ÉMISSION de ce site, pas la file : le `reachableHere`
  d'`offlineParticipantQueue` continue de tenir « connecté » pour « joignable
  pour cette conversation » dès qu'aucun échec de jonction n'est inscrit. Les
  familles corrigées le contournent en élargissant leur adresse ; aucune ne l'a
  corrigé. À instruire comme un lot à part.
- **#23833** reste la dernière des trois trouvailles non livrées : le cœur d'un
  commentaire posé par le SOCKET n'adresse pas le salon de fil de son auteur, là
  où son jumeau REST l'adresse, et sous un nom d'événement que le web ne déclare
  pas.
- **#23768** reste le plafond de cette routine : tant que la CI des PR est gelée,
  aucun lot Android ni iOS n'est livrable avec sa preuve.
