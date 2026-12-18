# Cycle 289 — un blocage coupe le partage de position hébergé par un autre nœud (#23722)

## D'où vient ce lot

Du cycle 288 (#23701), qui laissait #23699 comme dernier suivi de la famille
#23599. #23699 est LATENTE et demande de CONCEVOIR une péremption ou de toucher
à l'ordre des gestes : ce cycle a pris, dans le même milestone, le lot de
confidentialité dont la direction était instruite et le canal déjà posé.

Trois candidats étaient libres (#23721, #23722, #23727). **#23727 a été écarté
pour une raison d'OUTILLAGE, pas de valeur** : il touche Swift et Kotlin, et la
règle du dépôt veut qu'un lot Android soit prouvé par `assembleDebug` +
`testDebugUnitTest` verts **sur sa PR**. Or la CI des PR est gelée au niveau du
dépôt (`android.yml` porte le même `if` que `ci.yml` sur `PR_CI_GEL` /
`CI_DEV_SEUL`), donc cette preuve est aujourd'hui INOBTENABLE — le prendre
reviendrait à fusionner du Kotlin et du Swift non compilés.

## Le défaut

`cutPair` (#16794) fait deux choses, et une seule traversait la grappe. Un
partage hébergé par un AUTRE nœud gardait son filtre d'annonce jusqu'au pas
suivant — une minute — et `LOCATION_LIVE_UPDATE` plafonne à 120 points par
minute : **jusqu'à 120 positions GPS successives servies à un compte qui vient de
bloquer le partageur. Une trajectoire, pas un instant.** Et son épingle restait
plantée : le nœud de la route n'avait aucune session à rétracter.

## Les quatre choses que ce lot a apprises

### 1. Le choix du canal se décide par le VERROU, pas par l'économie

La quatrième forme aurait pu avoir son canal — elle ne ressemble à aucune des
trois autres (elle nomme une PAIRE sans conversation, elle ne ferme aucune
session). Ce qui l'a décidé est que `applyingOrder` est au niveau du MODULE :
deux canaux auraient deux verrous, et **deux verrous ne se protègent pas l'un
l'autre** — un ordre du canal 1 pourrait engendrer un ordre du canal 2.

> Devant un second canal entre les mêmes nœuds, demander **ce que le premier
> garde qu'un second ne garderait plus**. La question n'est pas le coût du
> transport, c'est la portée de l'invariant.

### 2. Le verrou tient parce que l'effet SE SCINDE, pas parce qu'il s'élargit

`applyingOrder` a une précondition écrite : « les trois effets sont SYNCHRONES ».
Une coupure ne l'est pas. **Élargir le verrou serait le mauvais remède** : il
supprimerait en silence un relais LÉGITIME parti pendant la queue.

La scission suit la nature de chaque moitié : ce qui MUTE court sous le verrou,
ce qui DIFFUSE est détaché. `cutPairLocally` rend `void` pour que l'applicateur
ne puisse pas l'attendre — c'est un contrat, pas un style.

### 3. Une garde de boucle borne ce que la boucle CONSOMME, pas sa FORME

La plus instructive, et elle est entièrement dans le harnais. Le fixture bornait
la PROFONDEUR d'imbrication du canal, parce que #23711 avait mesuré qu'un relais
mal placé « ne rougit pas, il PEND ».

**Cette borne ne voit qu'une boucle SYNCHRONE.** `interServerDepth` retombe à
zéro dès que la distribution rend la main : un relais placé dans la QUEUE d'un
effet — la forme qu'introduit précisément ce lot — n'est jamais imbriqué, chaque
aller-retour est un microtask propre, la profondeur vaut 1 à chaque hop. Mesuré
en mutant ce lot : **la suite PEND**, exactement le symptôme que la borne de
profondeur existait pour supprimer, reparu par la porte que le premier effet
asynchrone vient d'ouvrir.

> La profondeur est une propriété de la PILE ; un ping-pong asynchrone n'en a
> pas. Le compte CUMULÉ, lui, monte quelle que soit la forme.

Et le corollaire de méthode : **un témoin de boucle qui ne tombe sous aucune
mutation est une décoration.** Celui de ce lot est passé VERT sous la première
mutation qu'on lui a opposée (relayer depuis l'effet synchrone — le verrou le
supprime), ce qui ne prouvait rien ; la mutation JUSTE est celle de la queue, et
c'est elle qui a révélé l'angle mort du harnais.

### 4. Un double peut être fidèle au TRANSPORT et infidèle à la LIBRAIRIE

`serialized()` reproduisait fidèlement ce que l'adaptateur met SUR LE FIL et
s'arrêtait là. Or l'adaptateur ENVELOPPE sa réponse dans `RemoteSocket`, qui
restaure `rooms` en `Set` et ajoute un `emit` (mesuré sur `socket.io@4.8.4`).

`remoteSocket.rooms.has(room)` — l'idiome du dépôt pour « cette socket est-elle
dans le fil ? », et la garde d'autorisation de `_retractPinFrom` — JETAIT donc
sous ce double, sous un `Promise.allSettled` qui journalise. **La propriété ne
rougissait pas : elle était INOBSERVABLE.**

> La question à poser à un double de transport n'est pas « que met-on sur le
> fil ? » mais **« que reçoit l'APPELANT ? »** — et entre les deux il y a une
> classe, dont le double ne portait que le nom. C'est la forme du cycle 287 (un
> double fidèle à la POPULATION peut être infidèle au TEMPS) déplacée d'un cran :
> fidèle au FIL, infidèle à ce qui le DÉSÉRIALISE.

Le round-trip JSON est préservé sur `data` : c'est lui qui fait tomber le choix
des épochs de #23600.

## Gates

- `npx tsc --noEmit` : 0, sur l'arbre FUSIONNÉ (dev a799e4e19), après
  `bun run build` de `packages/shared` et `prisma generate`.
- Familles touchées (`LocationHandler`, `liveLocation`, `live-location`,
  `handshake`, `AuthHandler`) : **41 suites / 452 témoins** verts.
- Famille `socketio` entière : **388 suites / 4 858 témoins** verts.
- **9 témoins neufs**, dont **deux de RANG** qui attestent le comportement
  d'AVANT le lot et interdisent de croire le premier pour une raison étrangère
  au canal.
- **ROUGE PROUVÉ cinq fois, chaque mutation rendant un ensemble DIFFÉRENT** :
  `cutPair` ne relaie pas ⇒ 3 · l'hôte applique un no-op ⇒ 2 · l'ordre emporte la
  liste de blocage ⇒ 1 · le fixture rend `rooms` en tableau ⇒ 1 · le relais part
  de la QUEUE asynchrone ⇒ 1 (et **PENDAIT** avant la borne cumulée).

## Ce qui reste, nommé

- **#23721** — l'invariant « un compte ne partage qu'une position par
  conversation » reste tenu PAR NŒUD, et ce lot l'effleure : une paire dont deux
  nœuds hébergent chacun une session verra les deux filtres se fermer (juste) et
  les deux épingles se rétracter, ce qui annonce deux fois la même fin.
- **#23727** — aucun client ne coupe son GPS sur une rétractation. Hors sujet
  ici, et **inaccessible tant que la CI des PR est gelée**.
- **#23699** reste le dernier suivi ouvert de la famille #23599, et reste LATENT.
