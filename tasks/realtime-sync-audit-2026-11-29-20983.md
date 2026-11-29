# 2026-11-29 — L'instantané de pastille applique enfin la loi que le drain d'à côté applique (#20983)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-thh7o5` ·
**Issue** : #20983 · **Ouvert par** : l'audit de la famille des accusés du cycle #20918

## Le défaut : deux lectures de la MÊME clé, dans la MÊME méthode, sous deux lois

`_emitPresenceSnapshot` lance deux choses à trois lignes d'écart, sur la même
clé de lecteur et avec le même idiome ternaire :

| site | ce qu'il lit du bannissement |
|---|---|
| `drainAuthorization.readParticipations` | **PROJETTE `bannedAt` et le filtre en JS**, avec la raison écrite sur place |
| `_emitUnreadCountsSnapshot` | `isActive` **NU** |

Et la seconde couche, `MessageReadStatusService.measureUnreadCountsForUser`,
l'était aussi. **Le drain refusait donc de rejouer une conversation dont le
lecteur est banni, pendant que l'émetteur de pastille posé à côté de lui la lui
servait** — à chaque reconnexion (changement de réseau, retour au premier plan,
déploiement).

## Ce qui partait n'était pas un nombre

`conversation:unread-updated` porte `unreadCount` **et** `bridge`. Et le pont
n'est pas un entier : `ConversationBridgeData` porte jusqu'à deux **noms
d'auteurs**, un compte d'auteurs supplémentaires, un nombre de messages et des
comptes de médias — ou, en `kind: 'agent'`, un texte de résumé.

Un membre exclu gardait donc une pastille vivante et « Alice, Bob +3 ·
12 messages » sur un fil dont il a été banni, rafraîchies à chaque reconnexion.

C'est la leçon 275 du dépôt sur un canal de MESURE : la garde avait été posée sur
ce qui REJOUE (le drain) et pas sur ce qui COMPTE (la pastille) — et le compteur
ne transporte pas qu'un nombre.

## La population existe, et le dépôt le dit déjà

`packages/shared/utils/participation-vivante.ts` documente que des lignes
`isActive: true, bannedAt ≠ null` **existent en base** : bannir un membre déjà
inactif n'écrit que `bannedAt`, et la migration de reprise
(`2026-11-07-participant-active-and-banned.mongodb.js`) n'a été exécutée nulle
part.

## La loi se juge en JS, et ce n'est pas un choix

Sous MongoDB, `bannedAt: null` **n'apparie pas** un document où le champ est
ABSENT. Mettre la clause dans le `where` exclurait donc les lignes historiques —
c'est-à-dire tout le monde. `drainAuthorization` le documente, `ban.ts` le
documente pour `leftAt`, et les deux corrections de ce lot suivent le même
idiome : projeter la colonne, filtrer `row.bannedAt == null`.

`== null` dit **exactement** les deux formes de « pas banni » — colonne absente
et colonne nulle — et rien d'autre. `=== null` exclurait la première (tout le
monde) ; `!bannedAt` accepterait n'importe quelle valeur falsy.

## Le piège que ce lot a FAILLI armer, et c'est le plus instructif

Après avoir filtré la liste, la requête des conversations ne demande plus que les
ids VIVANTS. Le détecteur d'orphelines, lui, comparait la liste **non filtrée** à
ce résultat :

```ts
const orphanConversationIds = participantRows            // ← la liste ENTIÈRE
  .map(p => p.conversationId)
  .filter(id => !liveConversationIds.has(id));           // ← issue de la liste FILTRÉE
```

Chaque conversation d'un lecteur banni y serait devenue une **orpheline**
signalée au journal de maintenance — une conversation qui existe parfaitement,
annoncée comme pointant dans le vide.

> **Filtrer une liste change TOUT ce qui la compare à autre chose.** La question
> à poser à un filtre n'est pas « ai-je bien filtré ? » mais **« qui d'autre lit
> cette liste, et contre quoi la compare-t-il ? »** — et elle se répond en
> cherchant les usages du nom qu'on vient de rétrécir, pas en relisant la garde.
> Ici le second lecteur n'avait rien à voir avec la sécurité : c'était un signal
> de maintenance, et le défaut aurait été un faux positif durable dans un
> journal que personne ne relit contre la base.

## L'arbitrage du verdict, et pourquoi l'ORDRE compte

Le filtre vient **APRÈS** le refus d'anomalie (`participantRows.length === 0 ⇒
unproven`), et ce n'est pas cosmétique : « aucune ligne du tout » est un défaut
de données que #20825 a instruit, pas un bannissement. Les confondre ferait dire
« je n'ai rien prouvé » à deux situations dont une seule est une panne.

Une conversation bannie n'a donc plus de ligne résolue et tombe dans `unproven`
par la boucle existante. Les deux consommateurs se comportent correctement, et
par la posture CONSERVATRICE :

| consommateur | ce qu'il fait d'un `unproven` |
|---|---|
| instantané de reconnexion | se **TAIT** — rien n'est émis pour cette conversation |
| `GET /conversations` (projection d'affichage) | sert son repli — zéro, donc aucune pastille |

**Se taire, jamais affirmer.** Un zéro autoritaire serait une autre décision —
« un bannissement ÉTEINT-il la pastille déjà affichée ? » — et ce lot ne la
prend pas : il ferme l'émission, il ne décide pas d'un effacement rétroactif.

## Ce que ce site ne pourra JAMAIS donner aux balayages, et il faut le dire

L'issue demandait de décider si le motif « porte qui sert une audience » doit
rejoindre l'un des deux balayages d'audience. **La réponse est non, et par
construction** : les deux balayages lisent le LITTÉRAL d'un `where`, et la loi
de ce site ne peut pas vivre dans un `where` (le piège MongoDB ci-dessus). Un
discriminant de `where` ne pourra jamais certifier ce site, quelle que soit son
orthographe.

Ce qui le garde est donc autre chose, et c'est écrit dans les témoins : le
**témoin de PROJECTION** (`select: { bannedAt: true }`), sans lequel le filtre
serait vert et mort, plus le filtre lui-même. C'est exactement la forme que le
`CLAUDE.md` décrit comme « une loi jugée en CODE » — une DÉCISION, pas une dette
— avec son corollaire : la lecture doit PROJETER la colonne, et le compilateur ne
le voit pas.

## Preuve

| gate | verdict |
|---|---|
| couche 1 (`_emitUnreadCountsSnapshot`) sur l'arbre d'avant | **2 ROUGES** sur 3 — l'exclusion et la projection ; le troisième (colonne ABSENTE) vert des deux côtés |
| mutation `row.bannedAt == null` → `() => true` | le témoin d'exclusion **TOMBE** — le rouge est prouvé, pas supposé |
| couche 2 (`measureUnreadCountsForUser`) sur l'arbre d'avant | **2 ROUGES** sur 4 ; les deux non-régressions vertes des deux côtés |
| `tsc --noEmit` (passerelle, sans pipe) | **0** |
| `src/socketio` + `src/__tests__/unit/services` + `src/services/__tests__` | **1 039 / 1 040 suites**, le seul rouge étant la famille documentée des binaires absents |

Le témoin qui compte le plus n'est aucun des deux de valeur, mais celui de
**PROJECTION** : c'est le seul que la mutation « retirer `bannedAt` du `select` »
fait tomber, et sans lui les deux autres resteraient verts au-dessus d'une garde
morte en production.

## Ce que le lot NE ferme pas

- **La question produit du zéro autoritaire** (ci-dessus) : un bannissement
  éteint-il la pastille DÉJÀ affichée ? Ce lot se tait ; le client garde sa
  dernière valeur. Pas d'issue ouverte — c'est une question, pas un défaut, et
  elle appartient au porteur.
- **Une lecture voisine reste nue, et ce n'est pas le même défaut** :
  `_emitPresenceSnapshot` lit les conversations du lecteur sous `isActive` nu
  pour découvrir ses CONTACTS. Mesuré : la présence servie est ensuite gatée par
  `_applyPresenceVisibility` (amis acceptés seulement, directive 2026-08-25),
  donc l'élargissement ne révèle que « lesquels de mes amis sont dans un fil dont
  je suis banni » — et l'amitié accorde déjà la présence sans condition de
  conversation. Pas de fuite ; pas d'issue.
