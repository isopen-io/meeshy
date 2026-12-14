# Cycle 296 — le cœur d'un commentaire posé par SOCKET n'atteignait pas le salon de fil de son auteur (#23833)

## D'où vient ce lot

De la dernière des quatre trouvailles du balayage du cycle 293. C'est celle dont
le mécanisme est le plus instructif : **deux transports d'une seule mutation, et
ils ne nomment pas la même famille d'événement.**

## Le défaut

Une réaction de commentaire s'écrit par deux transports qui touchent la même
table `commentReaction` — le dépôt le dit lui-même (`socialEmissionCore.ts` :
« deux transports d'une seule mutation »).

| transport | nom émis | audience |
|---|---|---|
| REST (`…/comments/:id/like`) | `comment:liked` / `comment:unliked` | `ROOMS.feed(auteur)` **et** `ROOMS.post(postId)` |
| SOCKET (`comment:reaction-add/remove`) | `comment:reaction-added/removed` | `ROOMS.post(postId)` + la room de l'acteur |

`ROOMS.post(<id>)` n'est rejointe que par `post:join`, donc **tant qu'un écran
MONTRE la publication**. `ROOMS.feed(<userId>)` est rejointe
**inconditionnellement à l'authentification** de tout compte inscrit. L'auteur
d'un commentaire qui n'a pas la publication à l'écran était donc, par
construction, hors de la seule adresse que le transport socket servait — et
c'est le transport des deux clients mobiles
(`CommentHeartTransport.swift` : « réaction socket ❤️ (**source unique**) »).

`thread.authorId` est pourtant **déjà en main au site d'émission** : il n'y
servait qu'à la séparation.

## Ce que ce lot a appris

### 1. Deux transports qui nomment deux familles ne se confrontent dans AUCUN inventaire

Le dépôt a un cliquet d'inventaire par SITE pour les réactions de MESSAGE
(`reaction-emission-sites-ratchet-20982`), et sa propre leçon s'applique ici mot
pour mot : « un balayage par famille ne voit pas un site qui déserte sa
famille ». Mais ici c'est pire — **les deux transports ne désertent pas la même
famille, ils en NOMMENT deux différentes.** Même un inventaire par famille
parfaitement tenu ne les aurait pas mis face à face.

> La question qu'aucun témoin du dépôt n'exprime est celle de la **parité de
> transport** : *le même geste produit-il la même audience quel que soit le
> transport ?* Elle ne se répond ni par un inventaire de sites, ni par un
> inventaire d'événements — il faut nommer la MUTATION et énumérer ses
> transports.

### 2. Le harnais ne pouvait pas exprimer le défaut, DEUX FOIS, pour deux raisons différentes

**Le double d'`io` n'est pas chaînable.** Les deux suites du handler rendent
`{ emit, except }` sans `.to`, alors que le contrat réel est
`io.to(a).to(b).except(c).emit()`. Le `throw` du deuxième maillon est avalé par
le `try` du handler, qui rend alors une réponse d'ERREUR — donc le symptôme
n'est pas « la mauvaise room » mais « la mauvaise réponse », et les deux témoins
qui assertaient `io.to` avec la room du post seraient restés **VERTS**, puisque
le premier maillon, lui, est bien appelé. C'est la deuxième fois de ce run (voir
le cycle 294) qu'un double non chaînable rend un verdict d'une autre question.

**Et l'ACL est doublée sans sa colonne.** Dans
`socketio/handlers/__tests__/CommentReactionHandler.test.ts`,
`loadCommentPostAcl` est doublé en bloc et ne rend **pas** `authorId` ; dans
`__tests__/unit/socketio/CommentReactionHandler.test.ts`, le
`postComment.findFirst` par défaut l'omet aussi. **`thread.authorId` valait donc
`undefined` dans les deux suites**, si bien que ni l'adresse de ce lot ni la
séparation de l'AUTEUR (#20236) n'y étaient exerçables — alors que les deux
suites portent des témoins qui NOMMENT #20236.

> **Un double partiel ne cache pas seulement un défaut : il peut rendre
> inexerçable une loi que la suite croit garder.** Les témoins de séparation de
> l'auteur passaient sur un auteur `undefined` ; ils attestaient la branche
> « pas d'auteur », sous un titre qui dit « auteur séparé ».

### 3. Ce que ce lot NE fait pas, et pourquoi

L'audit proposait de rendre le ❤️ canonique quel que soit le transport, en
injectant `socialEvents` dans le handler comme `PostReactionHandler` le fait
pour les posts. **Écarté, et c'est une décision de rétrocompatibilité** : le web
ne déclare AUCUN des deux événements socket (`grep` sur `apps/web/src` : 0
occurrence), donc convertir le nom demande un changement du web dans le même
lot — et la directive du dépôt interdit la bascule sèche. La convergence des
noms est une décision produit à instruire, pas une ligne à ajouter.

Ce lot ferme donc **l'audience**, strictement additivement : même nom
d'événement, mêmes clients, plus de destinataires légitimes.

## L'implémentation

`commentActivityAudience(postId, commentAuthorId, separated)` remplace
`postRoom` (retiré — il n'avait plus d'appelant, et `tsc` l'a dit). Les deux
adresses partent dans **une seule émission** : Socket.IO ne dédoublonne par
socket que PAR ÉMISSION, donc l'auteur qui a aussi la publication à l'écran
recevrait deux copies si elles partaient séparément — c'est ce qui interdit de
recopier la forme du jumeau REST, qui émet son salon de fil à part et doit pour
cela poser un garde explicite. Ici l'`except` de la chaîne vaut pour toute la
chaîne, et l'acteur y est toujours (#20337) : « on aime son propre commentaire »
ne double pas non plus.

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| les DEUX suites du handler | **66 / 66 témoins verts** |
| `src/socketio/` + commentaires + émission sociale | voir le commentaire de clôture |
| témoins neufs | **4** |

### ROUGE prouvé deux fois

| mutation | ce qui tombe |
|---|---|
| l'adresse revient à la room du post SEULE (le défaut) | **2** — les deux sens du geste |
| le salon de fil part dans une émission SÉPARÉE | **1** — « les deux adresses partent dans UNE SEULE émission », et elle seule |

## Ce qui reste, nommé

- **La convergence des NOMS d'événement** entre les deux transports, qui exige
  que le web déclare `COMMENT_REACTION_ADDED` / `COMMENT_REACTION_REMOVED` ou
  que le ❤️ socket devienne `comment:liked`. L'issue le dit ; c'est une décision
  produit, et elle touche deux applications.
- **Un cliquet de PARITÉ DE TRANSPORT** n'existe pas dans le dépôt, et c'est
  l'instrument qui aurait attrapé ce défaut. Il se dérive d'une MUTATION, pas
  d'une famille d'événements — donc ni `voie-parite.mjs` ni
  `gates-transverses.mjs` ne le couvrent. Lot à part.
- **#20745** (le miroir Android : il ne collecte pas `comment:liked`) et
  **#20778** (la resynchronisation que personne ne demande) restent ouvertes.
