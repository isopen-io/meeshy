# 2026-11-29 — La mesure du non-lu n'affirme plus rien pour une participation BANNIE (#20983)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-thh7o5` ·
**Issue** : #20983 · **Ouvert par** : l'audit de la famille des accusés du cycle #20918

## Le défaut : deux lectures de la MÊME clé, dans la MÊME méthode, sous deux lois

`_emitPresenceSnapshot` lance deux choses à trois lignes d'écart, sur la même
clé de lecteur et avec le même idiome ternaire :

| site | ce qu'il lit du bannissement |
|---|---|
| `drainAuthorization.readParticipations` | **PROJETTE `bannedAt` et le filtre en JS**, avec la raison écrite sur place |
| la chaîne de la pastille | `isActive` **NU** |

**Le drain refusait donc de rejouer une conversation dont le lecteur est banni,
pendant que l'émetteur de pastille posé à côté de lui la lui servait** — à chaque
reconnexion (changement de réseau, retour au premier plan, déploiement).

## Ce qui partait n'était pas un nombre

`conversation:unread-updated` porte `unreadCount` **et** `bridge`. Et le pont
n'est pas un entier : `ConversationBridgeData` porte jusqu'à deux **noms
d'auteurs**, un compte d'auteurs supplémentaires, un nombre de messages et des
comptes de médias — ou, en `kind: 'agent'`, un texte de résumé. Un membre exclu
gardait « Alice, Bob +3 · 12 messages » sur un fil dont il a été banni.

C'est la leçon 275 sur un canal de MESURE : la garde avait été posée sur ce qui
REJOUE (le drain) et pas sur ce qui COMPTE — et le compteur ne transporte pas
qu'un nombre.

## Le lot a CHANGÉ DE FORME en cours de route, et c'est le plus instructif

### Ce qui a été écrit d'abord : DEUX couches

La première version corrigeait les deux lectures nues — celle de l'instantané
(`_emitUnreadCountsSnapshot`) **et** celle de la mesure
(`measureUnreadCountsForUser`) — avec trois témoins de comportement dans le
harnais du manager.

Le cliquet de taille des suites l'a refusée :

```
FAIL src/__tests__/gateway-test-file-size-budget.test.ts
  ● règle 3 — le cumul des lignes hors budget ne remonte pas
```

`MeeshySocketIOManager.test.ts` est GELÉ à 8 158 lignes dans la dette héritée, et
la règle du dépôt est explicite : « ajouter à un fichier déjà hors budget est
interdit : on extrait d'abord, on ajoute ensuite ». Les 43 `jest.mock` du harnais
interdisant de reconstruire un manager ailleurs sans en faire un double PARTIEL
(le piège que le dépôt a payé trois fois), la question est devenue : *faut-il
vraiment deux couches ?*

### Ce que la mesure a répondu : NON

`_emitUnreadCountsSnapshot` filtre DÉJÀ sur le verdict, avant d'émettre :

```ts
const unreadCounts = new Map(
  [...measured.counts].filter(([conversationId]) => !measured.unproven.has(conversationId))
);
if (unreadCounts.size === 0) return;
```

Une conversation que la MESURE ne prouve pas n'est donc jamais émise. **La couche
2 seule ferme le défaut de bout en bout** : la participation bannie n'a plus de
ligne résolue, la conversation tombe dans `unproven`, et l'instantané se tait.

La couche 1 n'était donc pas la frontière de sécurité — c'était une économie (ne
pas mesurer ce qu'on va jeter). Elle a été **retirée**, et le lot est strictement
meilleur : plus petit, entièrement couvert par des témoins qui peuvent tomber, et
sans le piège ci-dessous.

> **Un cliquet qui refuse un lot peut être en train de refuser la bonne moitié.**
> La réaction naturelle devant « règle 3 » est de chercher où offrir les lignes —
> extraire ailleurs, ou regeler le nombre. La question utile était ailleurs :
> *de quoi ce lot a-t-il réellement besoin ?* La contrainte de taille a forcé une
> mesure qui aurait dû être faite d'emblée, et la réponse a supprimé la moitié du
> diff.

### Le piège que la couche 1 ARMAIT, et qui part avec elle

Elle filtrait la liste des participations, puis la requête des conversations ne
demandait plus que les ids vivants. Le détecteur d'orphelines, dix lignes plus
bas, comparait la liste **non filtrée** à ce résultat :

```ts
const orphanConversationIds = participantRows            // ← la liste ENTIÈRE
  .map(p => p.conversationId)
  .filter(id => !liveConversationIds.has(id));           // ← issue de la liste FILTRÉE
```

Chaque conversation d'un lecteur banni y devenait une **orpheline** signalée au
journal de maintenance — une conversation qui existe parfaitement, annoncée comme
pointant dans le vide. Ni fuite ni panne : un faux signal durable.

Il avait été trouvé et corrigé dans la couche 1 avant qu'elle ne soit retirée ; le
code n'est pas dans le lot, **la leçon reste** — elle ne dépend pas de ce
correctif-là (`tasks/lessons/2026-11-29-filtrer-une-liste-change-tout-ce-qui-la-compare-a-autre-chose.md`).

## La loi se juge en JS, et ce n'est pas un choix

Sous MongoDB, `bannedAt: null` **n'apparie pas** un document où le champ est
ABSENT — et « jamais banni » est l'absence, pas le `null`. Mettre la clause dans
le `where` exclurait donc les lignes historiques, c'est-à-dire tout le monde.
`drainAuthorization` le documente, `ban.ts` le documente pour `leftAt`.

`== null` dit **exactement** les deux formes de « pas banni » et rien d'autre :
`=== null` exclurait la colonne absente (tout le monde), `!bannedAt` accepterait
n'importe quelle valeur falsy. Un témoin gèle les deux formes.

## L'ORDRE porte un sens

Le filtre vient **APRÈS** le refus d'anomalie (`participantRows.length === 0 ⇒
unproven`) : « aucune ligne du tout » est un défaut de données que #20825 a
instruit, pas un bannissement. Les confondre ferait dire « je n'ai rien prouvé »
à deux situations dont une seule est une panne. Un témoin gèle la distinction.

## La posture : se taire, jamais affirmer

| consommateur | ce qu'il fait d'un `unproven` |
|---|---|
| instantané de reconnexion | se **TAIT** — rien n'est émis pour cette conversation |
| `GET /conversations` (projection d'affichage) | sert son repli — zéro, donc aucune pastille |

Un zéro autoritaire serait une AUTRE décision — « un bannissement ÉTEINT-il la
pastille déjà affichée ? » — que ce lot ne prend pas.

## Ce que ce site ne pourra JAMAIS donner aux balayages

L'issue demandait si le motif devait rejoindre l'un des deux balayages
d'audience. **Non, par construction** : les deux lisent le LITTÉRAL d'un `where`,
et cette loi ne peut pas vivre dans un `where`. Aucun discriminant de `where` ne
pourra certifier ce site.

Ce qui le garde est le **témoin de PROJECTION** (`select: { bannedAt: true }`),
sans lequel le filtre serait vert et MORT en production (la colonne non projetée
valant `undefined`, soit « jamais banni », pour tout le monde), plus le filtre.
C'est la forme que le `CLAUDE.md` nomme « une loi jugée en CODE » — une DÉCISION,
pas une dette — avec son corollaire exact : la lecture doit PROJETER la colonne,
et le compilateur ne le voit pas.

## Preuve

| gate | verdict |
|---|---|
| `unread-banned-participation-20983.test.ts` sur l'arbre d'avant | **2 ROUGES** sur 4 ; les deux non-régressions (colonne nulle, anomalie) vertes des deux côtés |
| le témoin de BOUT EN BOUT (`unread-unproven-20825.test.ts`) | la ligne bannie ⇒ le silence, avec le **VRAI** service derrière la méthode du manager — seule la base est doublée |
| **mutation** du filtre → `() => true` | **les deux témoins tombent** : le rouge est prouvé, pas supposé |
| cliquet de taille des suites | **vert** — le lot n'ajoute plus une ligne au fichier gelé |
| `tsc --noEmit` (passerelle, sans pipe) | **0** |

Le témoin qui compte le plus n'est aucun des deux de valeur, mais celui de
**PROJECTION** : c'est le seul que la mutation « retirer `bannedAt` du `select` »
fait tomber, et sans lui les autres resteraient verts au-dessus d'une garde morte.

Et le second qui compte est celui de **BOUT EN BOUT** : les deux maillons étaient
gardés séparément (la mesure ne prouve pas / l'instantané ne sert que les
prouvées), et **rien ne gardait leur COMPOSITION** — c'est elle que le défaut
exerçait.

## Ce que le lot NE ferme pas

- **La question produit du zéro autoritaire** (ci-dessus). Ce lot se tait ; le
  client garde sa dernière valeur. Pas d'issue — c'est une question, pas un
  défaut, et elle appartient au porteur.
- **L'économie de la couche 1** : ne pas mesurer une conversation qu'on va
  jeter. Retirée faute de pouvoir la garder par un témoin dans un fichier clos ;
  elle vaut un lot à part, avec l'extraction que le budget exige.
- **Une lecture voisine reste nue, et ce n'est pas le même défaut** :
  `_emitPresenceSnapshot` lit les conversations du lecteur sous `isActive` nu
  pour découvrir ses CONTACTS. Mesuré : la présence servie est ensuite gatée par
  `_applyPresenceVisibility` (amis acceptés seulement, directive 2026-08-25),
  donc l'élargissement ne révèle que « lesquels de mes amis sont dans un fil dont
  je suis banni » — et l'amitié accorde déjà la présence sans condition de
  conversation. Pas de fuite ; pas d'issue.
