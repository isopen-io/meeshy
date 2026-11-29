# 2026-11-29 — #20971 : la QUATRIÈME population de `GET /mentions/me`

Lot livré sur `claude/exciting-planck-aot3lf`, après #20970. Ferme la dernière
des quatre populations que l'inbox des mentions admettait de trop.

## L'état avant

#20969 avait fermé trois des quatre populations énumérées par #20971 :

| population | fermée par | où |
|---|---|---|
| le **banni-mais-actif** | #20969 | `MentionService.getRecentMentionsForUser` passe de `isActive` nu à `PARTICIPATION_VIVANTE` |
| l'inscrit au **lien échu** | #20969 | `withoutDeadShareLinks` sur la lecture de lecteur de la route |
| celui que le **plancher** exclut | #20969 | `loadHistoryFloorsFor` par conversation |
| le porteur d'une **DEMANDE en attente** | **ce lot** | — |

La quatrième se vérifiait en une commande :

```
$ grep -n "messageRequestAt\|pendingRequest" src/routes/mentions.ts
(rien)
```

Donc : un inconnu dont la demande de message n'est pas acceptée ne fait plus
sonner le téléphone de sa cible (#14107), ne reçoit plus `mention:created`
(#20970, sur les six émetteurs) — et lisait le **texte intégral** du message qui
le nomme en appelant `GET /mentions/me`.

> **Même asymétrie que celle de #20969, une population plus loin : la surface
> qui sert le TEXTE avait une garde de moins que celle qui sert l'événement.**

## La réparation, et la question de forme qu'elle a posée

Une COLONNE de plus sur une lecture qui a déjà lieu (`messageRequestAt: true`),
puis le prédicat PARTAGÉ `pendingRequestUserIds`
(`services/messaging/pendingMessageRequests.ts`) — jamais une quatrième copie de
la règle. Les conversations dont la ligne du lecteur porte la marque sortent de
la carte des planchers, et le fail-closed de #20969 fait le reste : pas d'entrée
dans la carte ⇒ rien n'est servi.

**Le prédicat est appelé par LIGNE, et ce n'est pas une maladresse.**
`pendingRequestUserIds` répond « quels utilisateurs sont en demande » pour les
lignes d'UNE conversation ; ici les lignes sont celles d'UN lecteur dans
PLUSIEURS conversations. L'interroger en bloc retiendrait **toutes** les
conversations dès qu'une seule porte la marque. L'appeler par ligne garde le
site unique de la subtilité : la marque doit être une **DATE**, et une colonne
ABSENTE ne silencie pas — c'est un défaut de projection, pas une autorisation.

## Pourquoi AUCUNE seconde lecture, là où `mentionRecipients` en fait une

C'est le point qui a demandé le plus de vérification, et ma première lecture
était FAUSSE — je l'ai annoncée en disant qu'une seconde lecture serait
nécessaire.

`mentionRecipients.ts` lit les demandes **sans aucune clause d'activité**, pour
une raison écrite sur place : `messageRequestAt` n'est effacé que par
`messageRequests.ts`, dont le `where` exige `isActive: true`, alors que
`delete-for-me.ts`, `leave.ts` et `participant-ban-core.ts` écrivent
`isActive: false` sans y toucher. La marque survit donc sur des lignes que
l'audience vivante ne voit plus.

Transposer tel quel ici serait inutile, pour une raison de **SCHÉMA** :

```prisma
@@unique([conversationId, userId, sessionTokenHash], name: "unique_conversation_identity")
```

Un INSCRIT est `(C, userId, null)` — la troisième colonne n'existe que pour
distinguer les anonymes entre eux (#8418, mesuré en production le 2026-08-18).
**Un inscrit a donc au plus UNE ligne par conversation**, et cette route est
authentifiée en inscrit. Si son unique ligne est inactive, la lecture sous
`PARTICIPATION_VIVANTE` ne rend rien et le fail-closed de #20969 écarte déjà la
conversation. Il n'existe aucune population qu'une seconde lecture attraperait.

> **La même règle ne demande pas la même LECTURE selon ce qu'on sait déjà du
> sujet.** `mentionRecipients` juge des CANDIDATS dont il ne sait rien — d'où sa
> lecture large. Cette route juge le LECTEUR authentifié, dont le schéma borne
> les lignes à une. Recopier la lecture large « par prudence » aurait ajouté une
> requête sur un chemin de lecture pour une population que le schéma rend vide.

## Preuve — le RED d'abord, puis chaque moitié séparément

Les 3 témoins écrits AVANT le correctif : **3 ROUGES** sur 11 (les 8 de #20969
restant verts).

| mutation | rouges |
|---|---|
| le FILTRE retiré, projection gardée | **2** témoins de VALEUR ; celui de projection reste VERT |
| la PROJECTION retirée, filtre gardé | **1** témoin de PROJECTION ; les 2 de valeur restent VERTS |

Aucune moitié ne couvre l'autre, et les témoins de valeur restent verts sous M2
précisément parce qu'un double Prisma rend les colonnes de ses lignes quel que
soit le `select` — ce qui est la raison d'être du témoin de projection (#20906).

Le double de ce fichier **évalue** le `where` reçu (`matchesMongoWhere`), et
toutes ses lignes portent désormais `messageRequestAt` explicitement : une
colonne ABSENTE et une colonne NULLE ne sont pas la même chose, et une fixture
qui l'omet ferait passer le témoin pour une raison étrangère.

## Dimensions

Mûres : sécurité (1), complétude (13) — les quatre populations de #20971 sont
closes.

Non mûre : **le point 1 de #20971 reste entier** — « une mention CRÉÉE pour
quelqu'un qui n'a pas le droit de lire le message doit-elle exister ? ».
Ce lot répond « on ne SERT pas », sans toucher `createMentions`, comme #20969.
Ce n'est pas la décision formelle que l'issue demande.

Non vérifié : le compteur de mentions non lues, s'il existe, suit la même
décision — non mesuré.

## Gates

`tsc --noEmit` : 0. `routes/mentions.ts` à 400 lignes (budget 1000–1200, hors
liste gelée).
