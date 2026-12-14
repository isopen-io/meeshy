## Une loi se vérifie par ses ÉCRIVAINS autant que par son énoncé (2026-12-14, #23892)

*2026-12-14 — #23892, cycle 297 de la routine « messagerie temps réel ».*

### Ce qui s'est passé

`socketReachability.ts` tient la joignabilité d'un compte pour une conversation.
Sa loi est juste, et elle est écrite : « un compte est joignable dès qu'UNE de ses
sockets est dans la room », d'où un fait par SOCKET et une entrée de compte
DÉRIVÉE par intersection. Trente lignes de doc-comment, une jumelle de
mi-session, des témoins, un correctif historique (#16726) qui raconte ce que
l'écrasement par le dernier arrivé avait coûté.

Et il n'existait d'écrivains que pour **une** des deux façons de ne pas être dans
une room. Les deux producteurs connus — `AuthHandler` et `midSessionRoomAdmission`
— inscrivent des ÉCHECS de jonction. Le second chemin, le plus banal de tous,
n'inscrivait rien : `socket.leave`, c'est-à-dire **fermer un écran de
conversation**, que les deux clients mobiles émettent par `conversation:leave`.

Conséquence : un pair connecté qui avait fermé le fil était hors de la room pour
`io.to(ROOMS.conversation(id))` **et** tenu pour joignable par la file hors
ligne. Les deux canaux le manquaient, et rien n'étant écrit, rien ne se rejouait.
Sur le producteur le plus chaud du service, ce qui se perdait était le MESSAGE.

### Pourquoi personne ne l'a vu pendant cinq cycles

Parce que cinq familles l'ont contourné, chacune de son côté, en ÉLARGISSANT leur
adresse d'émission — une par cycle, chacune avec sa justification écrite. Aucune
n'avait tort. Mais chacune réparait son site, et la question commune — « qui écrit
le fait dont la file dérive son verdict ? » — n'était posée par aucune.

La réfutation de la prémisse fausse était même DANS le dépôt, en toutes lettres,
dans `reactionAudience.ts` : « un client quitte délibérément cette room en fermant
le fil, et un départ délibéré ne pose aucun marqueur d'injoignabilité ». Elle
était lue comme le constat d'un contournement à faire, jamais comme la
description d'un écrivain manquant.

### La règle

> **La question à poser à un fait DÉRIVÉ n'est pas « la dérivation est-elle
> juste ? » mais « qui ÉCRIT le fait dont elle dérive, et ce "qui" couvre-t-il
> tous les chemins par lesquels le fait devient vrai ? »**

Elle se répond en énumérant les TRANSITIONS de l'état, jamais ses lecteurs : ici,
« comment une socket cesse-t-elle d'être dans une room ? » rend deux réponses
(elle n'a pas pu y entrer · elle en est sortie) là où « qui lit
`unreachableConversations` ? » n'en rend aucune.

C'est la leçon 261 — une énumération porte la seconde affirmation que personne ne
vérifie — appliquée non à une liste de sites mais à un ensemble de PRODUCTEURS.
Et c'est plus discret, parce qu'un producteur manquant ne laisse aucune trace :
un fait jamais écrit ne ressemble pas à un fait faux, il ressemble à un fait
absent, c'est-à-dire au cas nominal.

### Le corollaire de forme

Le prédicat fautif s'appelait `reachableHere`. **Un nom RELATIONNEL
(`reachableHere`, `visibleTo`, `servedBy`) dont la signature ne reçoit qu'un seul
terme de la relation répond à une question voisine, plausible, et fausse pour une
partie de ses appelants.** Ici il répondait « ce compte a-t-il une socket ? » là
où son nom promettait « l'émission de CET événement l'a-t-il atteint ? » — et le
second terme, l'ADRESSE employée, n'était pas un paramètre.

Devant un tel prédicat, demander : **quelle est l'autre moitié de la relation, et
le prédicat la reçoit-il ?**
