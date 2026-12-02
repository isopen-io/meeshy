# Cycle 12 — un pair CONNECTÉ qui a fermé le fil n'était atteint par aucun des deux canaux (#20989)

Date : 2026-11-29. Branche : `claude/exciting-planck-5wcfae`. Issue : #20989.
Suite directe de #20982, que l'issue nommait elle-même (« à livrer ensemble ou
dans cet ordre »).

## La chaîne, re-mesurée dans la source

1. les émetteurs de réaction n'adressaient que `conversation:<id>` ;
2. un client **quitte délibérément** cette room en fermant le fil
   (`ConversationHandler.handleConversationLeave` : `await socket.leave(room)`,
   que le SDK iOS émet à la fermeture) ;
3. un départ délibéré ne pose **aucun** marqueur d'injoignabilité — les seuls
   écrivains de `unreachableConversations` sont des ÉCHECS de jonction.

Donc, dans `offlineParticipantQueue` : connecté + rien qui le dise injoignable
⇒ `reachableHere` vrai ⇒ `continue` ⇒ **aucune entrée de file**. Et hors de la
room ⇒ **aucune émission**. Il n'y a pas de troisième canal : les comptes de
réactions en cache d'un pair resté sur sa LISTE restaient faux jusqu'à la
réouverture du fil et un `reaction:request-sync`.

## La première correction mesurée : il y a TROIS émetteurs, pas quatre

L'issue en listait quatre, dont `callReactionOnBubble.ts:93`. **Cette ligne
n'existe plus** : #20982 l'a remplacée par un appel à
`broadcastReactionMutation`. Le quatrième émetteur a donc disparu en tant que
site — il est servi par le troisième. C'est la seule façon dont un lot réduit le
périmètre du suivant, et il valait mieux le mesurer que de réparer un site
absent.

## La loi : `loadLiveAudience`, et la raison est déjà écrite dans le dépôt

`reactionAudience.ts` porte l'adresse et son arbitrage. Le choix de la loi
d'audience n'est pas une préférence : c'est celle que les **cinq jumeaux** de
cette famille appliquent déjà (`broadcastMessageMutation` pour `deleted` /
`expired` / `pinned` / `unpinned`, `emitMessageDeletedToAudience`,
`broadcastViewOnceFact`, `broadcastAttachmentDeleted`,
`announceCitedPostWithdrawal`), avec sa justification écrite sur place :
**ces charges ne portent que des IDS, jamais de contenu.**

Mesuré sur les deux contrats, parce que cette phrase est une affirmation :

| type | ce qu'il porte |
|---|---|
| `ReactionUpdateEvent` | `messageId`, `conversationId`, `participantId`, `userId?`, `emoji`, `action`, `aggregation`, `timestamp` |
| `ReactionBroadcastAggregation` | `emoji`, `count`, `participantIds` |
| `AttachmentReactionUpdateEventData` | …plus `reactionSummary`, qui est un COMPTE |

Pas une ligne de texte, pas un nom d'affichage. La porte des liens de partage
(`loadAdmittedAudience`) garde « tout ce qui porte du CONTENU » (#20868), et
c'est elle qui a fermé l'EXTRAIT d'une réaction (#20980) — du texte, lui.

**Et ce lot ne décide rien de ce côté, parce qu'il n'y a rien à y changer** : la
room de conversation est rejointe inconditionnellement par un invité de lien,
donc un porteur de lien mort qui a le fil OUVERT recevait déjà ces événements
AVANT ce lot. Élargir aux rooms personnelles ajoute de la **portée**, pas une
permission. Resserrer cette famille sur l'admission serait un autre lot.

## Ce que la lecture coûte, mesuré avant d'être arbitré

L'issue demandait de mesurer ce que chaque site lit DÉJÀ. Résultat :

| site | ce qu'il lit déjà dans la même fenêtre |
|---|---|
| `ReactionHandler` | une lecture d'agrégation juste avant la diffusion |
| `AttachmentReactionHandler` | idem |
| `broadcastReactionMutation` | `emitConversationActivityUpdate`, dont la lecture de participants est un **SUR-ENSEMBLE** de celle-ci (`PREVIEW_PARTICIPANT_SELECT` ⊃ `{id, userId}`) |

Les fondre serait coupler deux canaux indépendants dont l'un est détaché : ce
n'est pas le lot, et la lecture ajoutée est un `findMany` borné sur
`conversationId`, projeté à deux colonnes.

## Trois témoins qui épinglaient la portée, et trois choses qu'ils cachaient

L'issue le disait d'un seul : « un témoin qui fige la portée qu'on cherche à
élargir est la forme la plus coûteuse du témoin inutile ». Il y en avait trois,
et chacun cachait autre chose.

**1. `broadcastReactionMutation.test.ts` passait pour la MAUVAISE RAISON.** Son
harnais ne passait **aucun** `prisma` — le champ est requis du transport, et
`ts-jest` musèle le `TS2345` qui le dirait. La lecture d'audience tombait donc
toujours, et le témoin épinglait la room seule en certifiant une propriété du
DOUBLE, pas du transport. Corrigé : le double porte une audience de trois
participants, dont un **sans compte**, et les deux témoins assertent la
propriété (la room de conversation ne se perd jamais, les rooms personnelles
s'ajoutent) plus l'unicité de l'émission.

**2. `ReactionHandler.test.ts` doublait `@meeshy/shared/types/socketio-events`
en PARTIEL.** Il étalait `requireActual` puis écrasait `SERVER_EVENTS` par trois
clés et `ROOMS` par la seule `conversation`. `ROOMS.user` valait donc
`undefined`, la diffusion entière disparaissait dans le `catch` du gestionnaire,
et le symptôme affiché était « `io.to` n'a jamais été appelé ». La règle du
dépôt le dit depuis le cycle 104 : devant un module de **constantes pures**, la
bonne réponse n'est pas `jest.requireActual`, c'est **pas de double**. Retiré.

**3. Deux témoins de ce même fichier passaient par TIMING.** La diffusion part
en promesse **détachée** (`.catch(...)`, jamais attendue) : son émission atterrit
sur une micro-tâche postérieure au retour du gestionnaire. Ils observaient donc
la production telle qu'elle comptait **un** `await` avant d'émettre ; ce lot en
ajoute un et ils sont tombés, sans qu'aucun comportement ne change.

> **Un témoin qui dépend du NOMBRE d'`await` d'un chemin détaché n'atteste rien
> de stable — et dans les deux sens**, puisqu'en retirer un le casserait aussi.
> Le remède est celui que le `CLAUDE.md` du gateway prescrit déjà pour une
> promesse détachée : vider la file de micro-tâches (`setImmediate`), jamais
> compter les `await`.

## Le budget a décidé OÙ la garde vit, et le remplacement est plus large

Le témoin de comportement posé chez `ReactionHandler` ne tenait pas :
`ReactionHandler.test.ts` est **gelé à sa mesure exacte** (1015) par le cliquet
des suites. Raboter des commentaires une ligne à la fois pour fabriquer la place
est le mauvais usage de la contrainte — **le budget décide où la garde vit, pas
si elle existe.**

Elle vit donc dans `reactionAudience-20989.test.ts`, en **inventaire par SITE** :
tout fichier de production qui NOMME une famille de réaction doit nommer
`reactionAudienceTarget`, ou figurer dans une liste blanche **avec sa raison**.
C'est strictement plus large que ce qu'il remplace — les trois émetteurs d'un
coup, et le quatrième qui viendra.

Deux choses mesurées en l'écrivant, et les deux valent d'être dites :

- un premier prédicat tentait de DEVINER « émet » contre « déclare » depuis le
  texte, et comptait `serverEmit.ts` parmi les émetteurs : il DÉFINIT
  `emitServerEvent` et nomme la famille dans un type. **Deviner une intention
  depuis un texte fabrique des verdicts** ; la distinction se porte en DONNÉE ;
- le témoin de POURRISSEMENT a immédiatement attrapé une entrée de ma propre
  liste blanche (`reactionOfflineQueue.ts`, qui ne nomme aucune famille — elle
  passe par `queuedVariantOf`). Une entrée morte rend un cliquet plus permissif
  **en silence** : c'est la moitié que l'égalité ne voit pas.

## RED prouvé, par SITE

Les trois émissions remises à `ROOMS.conversation(...)` seule, **cinq témoins
tombent, un par site** :

| témoin | site |
|---|---|
| « adresse la room PERSONNELLE … » (`AttachmentReactionHandler.test.ts`) | pièces jointes, socket |
| « reaches both audiences … » (`broadcastReactionMutation.test.ts`) | REST / agent / bulle d'appel |
| « maps a removal to reaction:removed … » (idem) | idem, retrait |
| « diffuse … ET aux rooms personnelles » (`callReactionOnBubble.troisAudiences-20982`) | la bulle d'appel à travers le transport REST |
| l'inventaire par SITE (`reactionAudience-20989`) | les TROIS d'un coup |

Et les cinq témoins de l'unité elle-même passent dans les deux mondes : ils
gardent la projection, la loi, et les deux replis.

## Preuve

| garde | résultat |
|---|---|
| `npx tsc --noEmit` (gateway) | 0 erreur |
| `npx jest src/socketio src/services/calls src/routes/conversations file-size journal-one-file lessons-numbering` | **269/269 suites, 3 798/3 798 témoins** |
| cliquet des tests jamais chargés (plafond 76) | **76**, inchangé |
| `socketio/handlers/__tests__/ReactionHandler.test.ts` | 1015 → **1010** (le double retiré rend 5 lignes au dépôt) |

Dimensions mûres : complétude (13), expérience utilisateur (8),
maintenabilité (11).
