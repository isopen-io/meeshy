## Un blocage coupe le partage de position hébergé par un autre nœud (#23722)

**2026-12-13.** Cycle 289 de l'amélioration continue du temps réel, suite du
cycle 288 (#23701). Septième lot de la famille ouverte par le constat C8 de
l'audit de #21081.

### Le défaut

`LiveLocationBlockCut.cutPair` (#16794) fait DEUX choses, et une seule traversait
la grappe :

| ce qu'elle fait | portée réelle AVANT ce lot |
|---|---|
| poser l'exclusion du pair dans `blockRelated` de chaque session de la paire | **le nœud qui sert la route**, et lui seul |
| retirer l'épingle chez le pair (`io.in(ROOMS.user(peer)).fetchSockets()`) | toute la grappe — **mais seulement pour les sessions que ce nœud CONNAÎT** |

Un partage hébergé par un AUTRE nœud gardait donc son filtre d'avant jusqu'au pas
suivant — `BLOCK_SET_REFRESH_MS`, une minute — et `LOCATION_LIVE_UPDATE` plafonne
à 120 points par minute : **jusqu'à 120 positions GPS successives servies à un
compte qui vient de bloquer le partageur. Une trajectoire, pas un instant.** Et
son épingle restait plantée, le nœud de la route n'ayant aucune session à
rétracter.

LATENT : N = 1 en production (le compte de #21946). Mais c'est une propriété de
CONFIDENTIALITÉ, et la charge est la plus sensible de cette famille.

**La prémisse qui tombait était ÉCRITE**, et elle se relisait comme une garde
posée : « la passerelle est aujourd'hui mono-instance, la coupure de ce processus
couvre donc tous les partages » (`services/liveLocation/liveLocationCut.ts`). La
mesure était juste ; la conclusion ne valait que tant que la mesure tenait.

### La décision

**La coupure emprunte le canal de #23711**, sous une QUATRIÈME forme d'ordre —
`block-cut` — et ne crée pas de canal à elle.

La raison est le VERROU, pas l'économie : `applyingOrder`
(`liveLocationStopRelay.ts`) est au niveau du module et porte « un ordre
n'engendre pas un ordre ». Deux canaux auraient deux verrous, et deux verrous ne
se protègent pas l'un l'autre — un ordre du canal 1 pourrait engendrer un ordre
du canal 2 et réciproquement. **Un seul canal, un seul verrou.**

Le NOM du canal (`location:live-stop-order`) ne change pas : un renommage rendrait
les deux versions sourdes l'une à l'autre pendant un déploiement progressif
(#9223). Un ancien nœud qui reçoit `block-cut` échoue son `safeParse` et JETTE
l'ordre — le chemin déjà réservé à un ordre malformé — donc il retombe exactement
sur le comportement d'avant ce lot. **La dégradation est MONOTONE.**

### La quatrième forme ne ressemble à aucune des trois autres

1. **Elle nomme une PAIRE DE COMPTES, pas un partage**, et sans conversation : un
   blocage est à l'échelle du dépôt. Chaque nœud dérive l'effet sur TOUTES ses
   sessions de la paire, dans les deux sens.
2. **Elle ne ferme aucune session.** Ce qu'elle écrit est un FILTRE D'ANNONCE ; le
   partage continue pour les autres membres du fil. C'est la raison pour laquelle
   #23711 l'avait statuée hors de son périmètre.
3. **Elle ne porte AUCUNE liste de blocage**, par la décision de #23600 — « le
   transporter mettrait sur le fil de la grappe la liste des comptes qu'un
   utilisateur a bloqués ou qui l'ont bloqué, pour rien ». Seuls voyagent les deux
   identifiants **que la route connaît déjà**. Un témoin l'assert sur les CLÉS de
   la charge, pas sur sa valeur.
4. **C'est le premier effet dont la queue est ASYNCHRONE**, et c'est le sujet du
   paragraphe suivant.

### Les deux mémoires du pas sont posées sur CHAQUE nœud

Le critère de fin de l'issue l'exigeait, et la réponse est la même pour les deux :
elles sont par PROCESSUS, donc chaque nœud doit poser la sienne.

- **`recentCuts`** garde la course d'une lecture de blocage partie AVANT l'écriture
  du blocage. Chaque nœud lance ses propres lectures, donc chacun a sa propre
  course à couvrir.
- **Le verdict retenu d'une session INCONNUE** est mémoïsé par (fil, partageur) sur
  le nœud qui sert les points. L'oublier ailleurs ne servirait à rien.

Les deux sont donc dans l'effet dérivé, et non dans la charge de l'ordre.

### Le verrou tient parce que l'effet se SCINDE, pas parce qu'il s'élargit

`applyingOrder` a une précondition écrite : « les trois effets sont SYNCHRONES ».
Une coupure ne l'est pas — elle attend les retraits d'épingle. Élargir le verrou
pour couvrir une queue asynchrone serait le mauvais remède : il supprimerait en
silence un relais LÉGITIME parti pendant ce temps.

La coupure se scinde donc, et la scission suit la nature de chaque moitié : tout
ce qu'elle MUTE (les deux mémoires, `blockRelated` de chaque session) est
synchrone et court sous le verrou ; ce qui reste est une DIFFUSION qui ne relaie
rien, détachée. **`cutPairLocally` rend `void` par contrat**, pour que
`applyLiveLocationStopOrder` ne puisse pas l'attendre. Le `.catch` de la promesse
détachée n'est pas facultatif (leçon 230, cliquet `detached-promise-catch-sweep`).

### L'ordre part AVANT l'effet local

Seul lot de cette famille où l'ordre d'exécution compte : la fenêtre fermée est
une fenêtre de CONFIDENTIALITÉ, donc chaque milliseconde d'attente est servie en
points GPS. L'effet local n'a aucune dépendance sur le relais, ni l'inverse.

### Et le harnais a dû apprendre à voir une boucle ASYNCHRONE

C'est la moitié la plus instructive du lot. Le fixture de grappe bornait la
PROFONDEUR d'imbrication du canal (8), parce que #23711 avait mesuré qu'un relais
mal placé « ne rougit pas, il PEND ».

**Cette borne ne voit qu'une boucle synchrone.** `interServerDepth` retombe à zéro
dès que la distribution rend la main : un relais placé dans la QUEUE d'un effet —
la forme qu'introduit précisément cette coupure — n'est jamais imbriqué, chaque
aller-retour est un microtask propre, la profondeur vaut 1 à chaque hop, et les
deux nœuds se renvoient la balle **sans fin et sans jamais atteindre la borne**.
Mesuré : la suite PEND, et jest la tue par son délai global, ce qui se lit comme
une panne d'infrastructure.

> **Une garde de boucle doit borner ce que la boucle CONSOMME, pas la forme
> qu'elle prend.** La profondeur est une propriété de la PILE ; un ping-pong
> asynchrone n'en a pas.

D'où une borne CUMULÉE (64 ordres au total), qui monte quelle que soit la forme.
Sous elle, la mutation « relayer depuis la queue » rend un rouge qui NOMME ce
qu'il a vu, au lieu de pendre.

### Le fixture rendait des sockets distantes que l'adaptateur ne rend pas

Second apprentissage de harnais, trouvé en écrivant le témoin d'épingle.
`serialized()` reproduisait fidèlement ce que l'adaptateur met SUR LE FIL —
`JSON.stringify({ id, rooms: [...rooms], data })` — et s'arrêtait là. Or
l'adaptateur ENVELOPPE sa réponse dans `RemoteSocket`, qui restaure deux membres
(mesuré sur `socket.io@4.8.4`, `dist/broadcast-operator.js:384` : `this.rooms =
new Set(details.rooms)`, plus un `emit`).

Conséquence : `rooms` arrivait en TABLEAU, donc tout code de production faisant
`remoteSocket.rooms.has(room)` — l'idiome du dépôt pour « cette socket est-elle
dans le fil ? », et la garde d'autorisation de `_retractPinFrom` — JETAIT sous ce
double, sous un `Promise.allSettled` qui journalise. **La propriété ne rougissait
pas : elle était inobservable.**

> Un double peut être fidèle à ce que le TRANSPORT dégrade et infidèle à ce que la
> LIBRAIRIE restaure par-dessus. La question à lui poser n'est pas « que met-on
> sur le fil ? » mais **« que reçoit l'APPELANT ? »** — et entre les deux il y a
> une classe, dont le double ne portait que le nom.

Le round-trip JSON est PRÉSERVÉ sur `data` : c'est lui qui fait tomber le choix
des épochs de #23600, et un double qui ne sérialise rien ne pourrait pas le
prouver.

### Preuve

- `LocationHandler.blockCutAcrossNodes-23722.test.ts` — **9 témoins**, dont deux de
  RANG (sans canal, le filtre reste celui d'avant ; sans canal, aucune épingle
  n'est retirée) qui sont le comportement d'avant le lot et interdisent de croire
  le premier pour une raison étrangère au canal.
- **ROUGE PROUVÉ cinq fois, chaque mutation rendant un ensemble DIFFÉRENT** :
  `cutPair` ne relaie pas ⇒ 3 · l'hôte applique un no-op ⇒ 2 · l'ordre emporte la
  liste de blocage ⇒ 1 · le fixture rend `rooms` en tableau ⇒ 1 · le relais part de
  la QUEUE asynchrone ⇒ 1 (et PENDAIT avant la borne cumulée).
- `npx tsc --noEmit` : 0. Famille `socketio` entière : 388 suites / 4 858 témoins verts sur l'arbre FUSIONNÉ.
- `dev` fusionnée dans la branche (a799e4e19), ses corrections gardées, gardes
  rejouées sur l'arbre fusionné après `bun run build` de `packages/shared` et
  `prisma generate`.

### Ce qui reste, nommé

- **#23721** — l'invariant « un compte ne partage qu'une position par conversation »
  reste tenu PAR NŒUD. Ce lot ne le répare pas, et il l'effleure : une paire dont
  deux nœuds hébergent chacun une session verra les deux filtres se fermer, ce qui
  est juste, mais les deux épingles se rétracter, ce qui en annonce deux.
- **#23727** — aucun client ne coupe son GPS en recevant une rétractation. Hors
  sujet ici : une coupure ne rétracte pas le partage, elle le filtre.
- **#23699** reste le dernier suivi ouvert de la famille #23599, et reste LATENT.
