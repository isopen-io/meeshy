# 2026-11-28 — Une socket porte UNE identité (#20826)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-5wcfae` · **Issue** : #20826

**À la suite de** : l'audit adversarial lancé pendant #20817, qui a trouvé ce
défaut dans la même famille (le cycle de vie d'une socket) et dans le même
fichier. Deuxième lot du même cycle de routine, et le premier des deux dont le
défaut est **VIVANT en production**.

## Le défaut

`CLIENT_EVENTS.AUTHENTICATE` est écouté **inconditionnellement, pour toute la
vie d'une socket**, sans jamais vérifier qu'elle est déjà authentifiée. Et
`_registerUser` est clé de TROIS façons, dont aucune n'est « une identité par
socket » :

| carte | clé | effet d'une seconde identité |
|---|---|---|
| `connectedUsers` | compte / participant | **AJOUTE** une entrée |
| `socketToUser` | socket | **ÉCRASE** |
| `userSockets` | compte / participant | nouvel ensemble ; **l'ancien garde le socket** |

Aucune étape ne désinscrit la précédente, et `handleDisconnection` résout la
socket vers UNE clé (`socketToUser.get`) : il ne peut nettoyer que la DERNIÈRE.

La première identité reste donc dans `connectedUsers` et `userSockets` avec un
identifiant de socket **MORT**, pour toute la vie du process :

- **« en ligne » pour tous ses amis** — `PresenceForeground.isPresent` parcourt
  `socketsOf(alice)`, n'y trouve rien de caché, et rend `true` indéfiniment ;
- **tout ce qui lui est adressé est DÉTRUIT en silence** —
  `io.to(ROOMS.user(…))` n'atteint aucune socket vivante, et `reachableHere`
  (`connectedUsers.has(queueKey)`) la croit joignable, donc la file hors ligne
  n'enfile RIEN. Ni émission, ni entrée de file, **rien à rejouer** : c'est la
  « perte sèche » que `socketReachability` et `join-user-conversations`
  existent pour empêcher ;
- **ça ne se répare jamais** — au départ d'une socket ULTÉRIEURE,
  `remainingSockets` contient encore le socket mort, donc
  `hasRemainingSockets` est vrai et le nettoyage retourne tôt ;
- et la bascule répétée fait croître `connectedUsers` / `userSockets` **sans
  borne depuis une seule socket**.

Mesuré par moi avant d'écrire une ligne : `_registerUser` ne porte aucune
vérification de liaison, `socketToUser.set(socket.id, key)` écrase, et
`handleDisconnection` lit `socketToUser.get`. Aucun client livré n'émet
`authenticate` (#20791) — le canal est donc joignable depuis une console, ce
dont dispose **tout utilisateur authentifié**.

## Ce que l'issue prescrivait, et le trou de sa prescription

L'issue propose « faire échouer `_registerUser` fail-closed sur une socket qui
porte déjà une autre clé ». **Ce serait TROP TARD**, et c'est le cœur du lot.

Les deux portes joignent les rooms — personnelles, conversations, appareil
E2EE — **AVANT** d'inscrire. Une garde posée sur l'INSCRIPTION laisserait donc
la socket d'Alice **dans les rooms de Bob**, à recevoir ses messages : un défaut
pire que celui qu'on corrige, et de la même famille que le défaut d'origine
(une garde posée là où elle se lit bien, pas là où la donnée part).

> **La question à poser à une garde d'admission n'est pas « refuse-t-elle ? »
> mais « qu'est-ce qui a DÉJÀ eu lieu quand elle refuse ? »** — et elle se
> répond en lisant la porte depuis son début, pas depuis le site qu'on vient de
> corriger. C'est la leçon du cycle 124 (« un champ de service qui DÉCLARE une
> restriction ne la fait pas respecter ») déplacée de la charge d'une
> notification à l'ordre d'une fonction.

La loi est donc appelée **dès que la clé est connue** : sur la porte inscrite
juste après `jwt.verify` — avant toute lecture de base — et sur la porte
invitée juste après la lecture de la ligne `Participant`. Dans les deux cas
avant la première jonction.

## Le refus ne déconnecte pas, et c'est une décision

Couper la socket punirait la **PREMIÈRE** identité pour un message que seul un
client fabriqué envoie. Le refus laisse la session d'Alice intacte et nie la
bascule : fail-closed sur ce qui compte — la seconde identité n'obtient ni room,
ni inscription, ni présence — et le moins destructeur sur le reste. Le code
`SOCKET_IDENTITY_BOUND` est inerte chez les trois clients, comme
`ROOMS_UNAVAILABLE` (#20817) : il existe pour qu'un client fabriqué ne confonde
pas un refus avec un succès silencieux.

La ré-auth du **même** compte sur le même socket reste permise — le doc-comment
de `_registerUser` la nomme (« handshake puis `authenticate` manuel »), et un
témoin la garde.

## Le témoin de SOURCE, et pourquoi les témoins de comportement ne suffisent pas

Les sept témoins de comportement exercent les DEUX portes qui existent. Ils ne
disent rien d'une TROISIÈME — l'affirmation qu'une énumération écrite à la main
ne peut pas porter (leçon 261). `socket-identity-binding-guard.test.ts` relève
donc les portes **sur le fichier** (`private async _authenticate…`) et vérifie,
pour chacune, que l'appel à la loi PRÉCÈDE la première jonction.

Il porte son témoin de non-vacuité d'abord — *une garde négative dont le relevé
rend `[]` reste verte* — et la propriété qu'il tient est un ORDRE, pas une
présence : le déplacement de l'appel sous le premier `join` le fait tomber là où
« la porte appelle la loi » resterait vert.

## Preuve

| mutation | témoins qui tombent |
|---|---|
| la loi retirée des deux portes | **6** |
| la loi DÉPLACÉE après la première jonction (porte JWT) | **2**, nommés : « chaque porte appelle la loi AVANT sa première jonction » et « ne joint AUCUNE room de la seconde identité » |

Le compte n'est pas la mesure — la LISTE l'est (leçon du cycle 221). Sous la
seconde mutation, les cinq autres témoins d'identité restent VERTS **à juste
titre** : l'inscription est toujours refusée, seule la propriété de room casse.
Deux témoins indépendants tiennent donc la même propriété, et l'un des deux
protège en plus une porte future.

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `AuthHandler.identity-rebind.test.ts` | 7 verts |
| `socket-identity-binding-guard.test.ts` | 3 verts |
| `AuthHandler*` + identité + porte d'émission + budget + balayages | 21 suites, 192 verts |

## Le piège de harnais qui a coûté une heure, et qui est une leçon

Le dernier témoin du fichier échouait **en suite complète** et passait **sous
`-t`**. Cause : `handleManualAuthentication` limite les tentatives par ADRESSE
ATTESTÉE et **retombe sur `socket.id`** quand le handshake n'en porte pas — ce
qui est le cas de tout double. Le limiteur étant un **singleton de MODULE**,
réutiliser `'socket-123'` d'un témoin à l'autre fait partager UN seau de
10/min : au cinquième témoin, l'authentification est refusée en
`RATE_LIMIT_EXCEEDED`, et la suite devient dépendante de l'ORDRE.

En production un `socket.id` est unique. Le double l'est désormais aussi.

## Ce que ce lot a dû payer, et refusé de payer

`AuthHandler.ts` a franchi son plafond (1 006 lignes) pour la **deuxième fois du
même cycle de routine**. La doctrine a DÉMÉNAGÉ dans
`socket-identity-binding.ts` plutôt que d'être supprimée — 998 lignes — mais
deux lignes séparent désormais ce fichier du rouge, et **le prochain lot
repartira de là**.

Le découpage par responsabilité que le fichier réclame n'est PAS fait ici :
déplacer `_registerUser` touche la composition de joignabilité et la transition
de présence 0→1, c'est-à-dire exactement les trois régressions que #16687 avait
identifiées comme le coût de toucher à l'inscription. Le faire sous la pression
d'un budget, dans le même commit qu'une garde d'identité, est la façon de les
reproduire. **C'est une issue : #20842.**

## Ce que ce lot ouvre

- **#20842** — `AuthHandler.ts` vit collé à son plafond, et chaque lot paie en
  abrégeant ce qui prouve.
