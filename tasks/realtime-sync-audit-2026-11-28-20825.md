# 2026-11-28 — Un compteur de non-lus qu'on n'a pas calculé se TAIT (#20825)

**Date** : 2026-11-28 · **Branche** : `claude/unread-ignorance-20825` · **Issue** : #20825

**À la suite de** : l'audit adversarial lancé pendant #20817, dont #20825 est le
constat sur la famille « accusés de lecture et pastilles ». Premier lot du cycle
de routine du 2026-11-28 (soir), après les neuf de la journée (#20711 → #20832).

## Le défaut

`emitUnreadCountsToRecipients.ts` énonçait sa prémisse à voix haute :

> « Un lot vide (`viewers.length === 0`) compte comme TOURNÉE : tous les
> compteurs y sont à zéro, et un compteur nul est un fait connu, pas une
> abstention. »

**Cette prémisse était fausse sur le chemin d'échec, et le chemin d'échec est
MUET.** Le collaborateur ne rejette jamais ; il fail-open, sur QUATRE sites
empilés, mesurés un par un avant d'écrire une ligne :

| site | ce que rendait son échec |
|---|---|
| `services/unreadCountsCore.ts` (`catch`) | `new Map(floors.map(f => [f.id, 0]))` |
| `readUnreadCountsForParticipants` (`catch`) | `new Map(participants.map(p => [p.id, 0]))` |
| `readUnreadCountsForUser` (`catch`, et le repli PAR CONVERSATION) | carte vide, ou carte COMPLÈTE de zéros |
| `readUnreadCount` (`catch`, **et** participation non résoluble) | `0` |

Le savoir était donc un ENTIER, **et un entier ne peut pas dire « je ne sais
pas »**. Sur un accroc Mongo — élection de primaire, épuisement du pool,
disjoncteur — l'éventail recevait des zéros, `viewers` était vide pour cette
raison-là, `bridgePassRan` restait `true`, et chaque destinataire recevait
`{ unreadCount: 0, bridge: null }` : soit **« j'ai calculé : tu n'as rien de non
lu, et tu n'as aucun pont »**. `onError` n'était jamais appelé, l'erreur ayant
été avalée deux couches plus bas.

Observable, et ça ne se répare pas tout seul : iOS pose `userState.unreadCount = 0`,
`case .cleared: bridge = nil`, puis `recomputeTotalUnread()` — **la pastille de
l'icône d'app descend aussi** ; le web patche la ligne à `0` *et* appelle
`clearOverride(conversationId, ['unreadCount'])`, qui efface la surcharge
optimiste. Cet événement est le SEUL signal vivant qui bouge la pastille, et la
liste web tourne en `staleTime: Infinity`.

### Et une précision que le lot a mesurée plutôt que recopiée

L'issue dit « iOS : la pastille d'app descend aussi · Web : la ligne est patchée
à `unreadCount: 0` *et* `clearOverride` efface la surcharge optimiste ». Les deux
moitiés sont justes sur le COMPTEUR, et la première l'est aussi sur le PONT —
vérifié ligne à ligne, pas hérité :

| client | ce qu'il écrit du compteur | ce qu'il écrit du pont |
|---|---|---|
| iOS (`ConversationSyncEngine+Socket.swift:655`) | `userState.unreadCount = effectiveUnread`, puis `recomputeTotalUnread()` — **la pastille d'app descend** | `case .cleared: bridge = nil` (ligne 672) |
| web (`realtime-apply.ts:277`) | `patchConversation(… unreadCount)` + `clearOverride(…, ['unreadCount'])` | **RIEN** — `bridge` y est ignoré, et le fichier le dit : « pas de pont ✦ sur le web » (#5793) |

La perte du PONT est donc iOS seulement sur ce chemin ; la perte de la PASTILLE
frappe les deux, et sur iOS elle remonte jusqu'à l'icône de l'app. Le dire
exactement coûte deux greps et évite de porter au crédit du correctif une
réparation qu'il ne fait pas.

C'est le mal exact que le contrat du cycle 63 existe pour empêcher
(`bridgeNotComputed()` est « réservé aux émetteurs dont la passe est tombée ») :
**l'effacement est simplement rentré par la couche du COMPTEUR au lieu de celle
du PONT, et le contrat à trois états ne pouvait pas le voir — un zéro de repli
et un vrai zéro sont la même valeur.**

## Ce que l'issue annonçait, et les deux sites qu'elle n'avait pas

L'issue nommait TROIS consommateurs. Le lot en a trouvé CINQ, et les deux de
plus ne se cherchaient pas dans la même langue :

- **`ConversationHandler` (sur `conversation:join`)** — cinquième émetteur de
  `conversation:unread-updated`, présent dans l'inventaire de
  `unreadBridgeField.ts` que l'issue cite, et absent de sa liste. **Rejoindre
  une conversation ne la MARQUE PAS lue** : le compteur poussé là est l'arriéré
  RÉEL, donc le zéro de repli l'écrasait comme partout ailleurs.
- **`conversationUnreadBadge` (la pastille d'app APNs)** — et celui-là
  CONSIGNAIT le défaut, dans son propre témoin :

  > « Depuis #7199 (G2), `computeUnreadCounts` avale SA PROPRE panne et rend des
  > zéros — une panne à CE niveau ne remonte donc plus jusqu'ici (écart
  > consigné, voir `decisions.md`). »

  La note disait VRAI. Son site comparait les TAILLES de la carte, ce qui est
  juste du `catch` englobant (carte vide) et **aveugle au repli par
  conversation**, qui rendait la carte complète de zéros. `aps.badge: 0` partait
  donc sur l'icône du destinataire pour un accroc base.

  > **Un écart consigné est une AFFIRMATION comme les autres.** Ce qui manquait
  > n'était pas la garde — elle était écrite, motivée et testée — mais la
  > question *« et c'est bien ? »* posée à la phrase qui l'exempte. Même famille
  > que le `// 2FA case returns 200 (response schema strips requires2FA)` du
  > cycle 89, qui a tenu la connexion à deux facteurs fermée en le disant à voix
  > haute.

## La réparation, et pourquoi le verdict n'a que DEUX valeurs

`UnreadCountOutcome = number | 'unavailable'`. L'issue proposait d'emprunter la
forme de `socketio/planOutcome.ts` (`T | null | 'unavailable'`), dont le
doc-comment porte la phrase juste — « une ignorance qui ne peut pas se dire
devient une affirmation ». Le générique à TROIS valeurs n'a pas été emprunté, et
la raison est écrite sur place : **il n'existe pas de « pas de compteur pour ce
lecteur »** — tout plancher soumis au calcul a un compteur, ou n'a pas été
mesuré. L'emprunter ferait porter au type une valeur qu'aucun site ne peut
produire et dont tous devraient se défendre.

`tsc` est ce qui a fait le travail d'énumération : changer le type de retour des
trois méthodes a rendu **onze sites** en erreur, c'est-à-dire exactement les
sites qui servent une pastille. Aucun n'a été cherché à la main.

**Le repli d'affichage n'a pas disparu : il a changé de propriétaire.**
`displayUnreadCount` le sert à qui le DEMANDE, et chaque appel est une
déclaration — « une pastille à zéro coûte ici moins qu'une absence de réponse ».
C'est vrai d'une lecture REST (le client vient de la demander, il remplace sa vue
entière, sa prochaine requête corrige) et FAUX d'une poussée temps réel (elle
écrase un cache autoritaire que rien ne revisitera). Les cinq émetteurs ne
l'appellent donc pas.

| site | ce qu'il fait d'un compteur non mesuré |
|---|---|
| `emitUnreadCountsToRecipients` | le destinataire sort de `targets` — **porte d'admission**, pas filtre d'affichage |
| `broadcastReadStatus` | `sync` est nul ⇒ ni `conversation:unread-updated`, ni passe de pont |
| `MeeshySocketIOManager._emitUnreadCountsSnapshot` | la conversation sort avant la passe ⇒ aucune émission |
| `ConversationHandler` (join) | aucune émission, le pont périmé reste |
| `conversationUnreadBadge` | lève ⇒ le push part sans `aps.badge` |
| les 4 lectures REST | `displayUnreadCount` ⇒ `0`, demandé et motivé sur place |

### Trois choses apprises en l'écrivant

**1. La porte d'admission devait être AVANT `targets`, pas au moment d'émettre.**
Laisser un destinataire non mesuré entrer avec un zéro puis s'abstenir plus bas
aurait fait croire à un lot VIDE — ce qui valait `bridgePassRan = true`, donc
`bridge: null`, **donc l'effacement même qu'on corrige**. C'est la forme du
#20826 de ce matin (« une garde posée sur l'INSCRIPTION laisse la socket dans les
rooms »), rencontrée dans une autre famille le même jour.

**2. Le silence se porte par un `if`, jamais par un `return`.** Le premier jet du
correctif de `ConversationHandler` posait un `return` dans le `try` du compteur :
il emportait `_resyncReadStatusToSocket` et l'envoi des stats, deux étages plus
bas dans le même handler. Un canal best-effort n'a pas le droit de rendre la
main pour tout le monde.

**3. Un CONTRAT ne doit rien coûter à qui le lit.** Le verdict est né dans
`unreadCountsCore.ts`, qui tire le graphe du comptage (visibilité des avis de
capture, masquage personnel, journalisation enrichie, échéances de lecture
éphémère). Importer ce fichier pour lire un discriminant de TYPE annulait
l'import PARESSEUX que `conversationUnreadBadge` pose exprès — **mesuré : 39
suites cessaient de se charger**, sur un `enhancedLogger.child` indéfini à cinq
modules de distance. Le verdict vit dans `services/unreadCountOutcome.ts`, un
module FEUILLE sans aucun import, que le cœur ré-exporte.

> **Un type qui sert de contrat entre dix sites se place par son GRAPHE, pas par
> son lieu de naissance.** Le symptôme ne nomme ni le type ni le lot : il nomme
> un module tiers qui n'a jamais été touché.

### L'arbitrage du site le plus discutable, mesuré

Sur `broadcastReadStatus`, le silence a un coût qu'il faut dire : après une
lecture COMPLÈTE, le vrai compteur est zéro, donc le zéro de repli y était
accidentellement JUSTE dans le cas dominant. Se taire laisserait la pastille du
lecteur sur son ancienne valeur.

**Il ne la laisse pas, et c'est mesuré** : le client se met à zéro lui-même sur
sa propre lecture — `caughtUpConversation` (`apps/web/src/lib/api/receipts.ts`)
pose `unreadCount: 0` en surcharge optimiste ET fait avancer le curseur, sur la
liste comme sur le détail — et la RÉPONSE REST du marquage porte le compteur
(repli d'affichage inclus). Le signal socket n'est donc pas le seul chemin de ce
cas-là, alors qu'il est le seul du cas que le doc-comment du site nomme comme
tout son objet : la lecture PARTIELLE, où le compteur reste au-dessus de zéro et
où le repli affirmait « tu as tout lu, lâche ton pont ».

> **Avant d'arbitrer entre se taire et affirmer, chercher si un AUTRE chemin
> porte déjà la valeur.** Ici deux le portent, et aucun ne porte le cas inverse.

### Et une garde de SHORTCUT que le type a sauvée en passant

`receipts.ts` portait `if (before === 0) return { markedCount: 0, … }` — un
raccourci qui **RENONCE À ÉCRIRE**. Le zéro de repli le déclenchait : sur un
accroc base, un accusé de lecture devenait un no-op silencieux, rien n'était
figé, et la route répondait `200` en l'annonçant. Un compteur non mesuré ne
prouve rien ; le prédicat est désormais `isUnreadCountKnown(before) && before === 0`.
Ce site n'était dans aucune des deux listes — ni celle de l'issue, ni celle que
`tsc` a rendue (comparer `number | 'unavailable'` à `0` compile).

## Les témoins, et ce qui les rend capables de tomber

Le seul témoin best-effort qui existait posait
`getUnreadCountsForParticipants: mockRejectedValue(boom)` — **une forme que le
vrai collaborateur ne peut pas produire.** Sous un rejet, le `try` englobant de
l'éventail abandonne et rien ne part : c'est SÛR, et c'est le cas que personne
n'avait besoin de garder. Le témoin assertait en prime que `onError` avait été
appelé, ce qui est précisément ce qui n'arrivait pas en production.

Les nouveaux injectent la panne **dans la requête Prisma que `computeUnreadCounts`
enveloppe de son `try`**, à travers le VRAI `MessageReadStatusService` : carte
RÉSOLUE, aucun rejet, exactement la forme de production.

Et les deux témoins qui GELAIENT le défaut disent maintenant d'où vient leur
zéro : celui du snapshot nomme son `conv-b: 0` comme un zéro MESURÉ (ce qui est
ce qui rend `bridge: null` légitime), celui de la pastille d'app a perdu son
paragraphe d'exemption et gagné un jumeau sur la panne du COMPTAGE.

## Preuve

| mutation | rouges |
|---|---|
| *(état initial, avant correctif)* l'éventail d'envoi pousse `{0, bridge: null}` | **2** |
| *(état initial)* l'accusé de lecture pousse « tu as tout lu » | **1** |
| *(état initial)* la pastille d'app sert `badge: 0` sur une panne de comptage | **1** |
| `tsc --noEmit` (passerelle) | **0** |
| suites ciblées (`unreadCountIgnorance`, `conversationUnreadBadge`, `ConversationHandler`) | 58 verts |

`MessageReadStatusService.ts` passe de **2 764 à 2 627 lignes** : les deux
orchestrateurs batchés déménagent dans `services/unreadCountsBatch.ts` (210
lignes), parce que le dépôt interdit d'ajouter à un fichier hors budget — même
mouvement que `readUnreadCount` au #9630, et pour la même raison.

## Ce que ce lot ouvre

- **#20864** — une RÉPONSE REST ne peut pas dire « je n'ai pas compté » :
  `ReceiptWriteResult.unreadCount` est déclaré `Int = 0` côté Android, donc
  omettre la clé y décode en zéro. Dire l'ignorance sur le fil REST demande un
  troisième état côté clients, donc une mesure de parc (#9223).
- **#20873** — et le verdict de ce lot dit « j'ai compté » alors qu'une des DEUX
  lectures qui composent le compte n'a pas conclu. `loadPersonalHistoryHidingByUser`
  fail-open vers une carte VIDE — « ce lecteur ne masque rien » — **et son appel
  est DANS le `try`** dont ce lot vient de rendre le `catch` honnête : la panne
  est avalée avant d'atteindre le seul site qui sait dire
  `UNREAD_COUNT_UNAVAILABLE`, donc `isUnreadCountKnown()` répond `true` sur un
  compte sur-estimé de tout ce que le lecteur a retiré de sa vue.

  > **Donner une voix à l'ignorance d'un site ne la donne pas à celle des sites
  > dont son résultat DÉPEND.** C'est la forme du cycle 124 appliquée à un
  > verdict : le champ DÉCLARE qu'il a mesuré, et une des lectures qu'il résume
  > n'a rien prouvé. Le dépôt possède déjà la porte — `UnreadableHidingPosture`
  > (`messaging/messageReadAccess.ts:182`), dont `'refuse'` LÈVE, et dont cinq
  > sites de production se servent — et le comptage de non-lu ne passe pas par
  > elle du tout.

  Trouvé en lançant l'audit de la MÊME question sur le reste de la passerelle,
  pendant que ce lot attendait sa CI : la famille à balayer n'était pas « les
  autres fail-open », c'était « les fail-open qui alimentent un verdict ».
