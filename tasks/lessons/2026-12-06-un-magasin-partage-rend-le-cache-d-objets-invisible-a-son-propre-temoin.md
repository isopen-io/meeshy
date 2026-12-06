## Un magasin partagé rend le cache d'objets INVISIBLE au témoin qui passe par ce magasin

**Date** : 2026-12-06 · **Lot** : #21946 (la fenêtre des budgets Socket.IO passe
dans Redis) · **Cycle** : 240

### Le fait

Le lot remplace une `Map` d'INSTANCE par des seaux `RateLimiter` tenus dans un
cache de **module**, construits contre un Redis hôte. Deux mécaniques portent
donc la correction, et elles sont **indépendantes** :

1. les **clés Redis**, partagées par toutes les passerelles ;
2. le **cache de seaux au module**, qui empêche deux `new SocketRateLimiter()`
   du même processus de repartir d'un magasin neuf.

Le témoin principal du lot est le plus coûteux et le plus convaincant : un vrai
`redis-server`, deux registres de modules isolés, deux clients `ioredis` — « deux
passerelles ». Il prouve (1) sans discussion.

**Il ne prouve RIEN de (2).** Mesuré par mutation : en rendant `seau()` incapable
de réutiliser son cache — *un seau NEUF à chaque appel*, c'est-à-dire exactement
le défaut d'instance que le lot existe pour fermer — la suite inter-instances
reste **VERTE à 6/6**.

La raison est structurelle : deux `RateLimiter` distincts, construits contre le
même Redis avec le même `keyPrefix`, visent les **mêmes clés**. L'objet est
neuf, le magasin est le même, donc la fenêtre reste partagée. Le cache d'objets
n'est une mécanique de correction **que pour le repli mémoire**, où chaque
`MemoryStore` est sa propre `Map`.

Ce sont les témoins unitaires, qui tournent **sans hôte** (donc sur le repli
mémoire), qui attrapent la mutation — **32 rouges**.

### La règle

> La question à poser à un témoin n'est pas « couvre-t-il le chemin ? » mais
> **« quelle COUCHE traverse-t-il, et laquelle rend donc le défaut indolore ? »**

Un magasin partagé est *tolérant* : il absorbe les fautes des couches au-dessus de
lui. Un témoin qui le traverse mesure donc le magasin, pas ce qui y mène. C'est
une forme de la leçon 261 déplacée du PÉRIMÈTRE vers la PROFONDEUR : une
énumération de sites se trompe sur *ce qu'elle couvre*, un témoin d'intégration se
trompe sur *ce qu'il isole*.

**Corollaire opérationnel — une unité à REPLI demande un témoin par repli.**
`createCustomRateLimiter(config, redis?)` a deux magasins ; une propriété vraie
sous l'un peut être vide de sens sous l'autre, dans les deux sens :

| mécanique | prouvée par | invisible à |
|---|---|---|
| clés partagées entre passerelles | le témoin à vrai Redis | le témoin mémoire (un seul processus) |
| cache de seaux au module | le témoin mémoire | le témoin à vrai Redis |

Aucun des deux ne subsume l'autre, et le plus cher des deux n'est pas le plus
couvrant. **Écrire le témoin le plus impressionnant d'abord invite à s'arrêter
là.**

### Comment on l'a trouvé

Pas par relecture : par **mutation systématique**, en passant trois mutations sur
le lot une fois vert. Les deux premières (un budget sous la seconde, un `giveBack`
qui ignore l'identité de fenêtre) sont tombées comme prévu. La troisième — la plus
proche du défaut d'origine — a rendu un vert, et c'est ce vert qui a appris
quelque chose.

> **Une mutation qui ne fait pas rougir est le seul instrument qui mesure la
> PORTÉE d'un témoin.** La mutation qu'il faut écrire est celle qui ressemble le
> plus au défaut qu'on vient de corriger : si elle passe, c'est que le témoin
> prouve autre chose que ce qu'on croit.

### Deux observations annexes du même lot

- **Un instrument de mesure qui débite change l'état mesuré.** Le premier jet du
  témoin de rendu lisait le seau par `checkLimit` « pour voir si ça passe » — un
  refus coûte une unité (#20795), donc la lecture laissait le seau un jeton
  au-dessus du plafond et faisait échouer le rendu qu'elle mesurait. La question
  pure (`getRateLimitInfo`, sur `peek`) est le seul instrument admissible. C'est
  la forme « une garde conditionnée à ce qu'elle garde est un no-op » appliquée à
  un témoin.
- **Un témoin qui modélise mal l'ÉVÉNEMENT accuse le code à tort.** Pour montrer
  qu'un rendu sur une fenêtre ROULÉE est un no-op, le premier jet détruisait la
  fenêtre par `flushall` — or une fenêtre ne disparaît que par sa durée de vie, et
  détruite en avance sa successeure démarre dans la **même seconde**, donc porte
  la même identité. Le témoin rougissait, et le coupable désigné était l'identité
  de fenêtre, qui est juste. Il a fallu **laisser la fenêtre expirer** (1 300 ms
  de vraie attente) pour modéliser le fait. *Avant d'accuser le code, vérifier que
  le témoin reproduit le mécanisme et pas seulement le symptôme.*

### Deux fois dans le même cycle, le défaut était dans le TÉMOIN — et il se présentait en VERT

La mutation systématique n'a pas seulement mesuré la portée du témoin
inter-instances. Elle a trouvé **deux défauts du cliquet d'identité de fenêtre**,
écrit par le même lot, le même jour.

#### 1. La TABLE n'est pas la POPULATION

Le cliquet balayait `SOCKET_RATE_LIMITS`. Il portait donc les deux affirmations
de la leçon 261 : « ces budgets tiennent l'invariant » (vérifiable) et « ce sont
les budgets du dépôt » — **faux**. **Huit** budgets de production vivent hors de
la table, déclarés chez leur handler (`socket:comment:*`, `socket:post:*`,
`socket:e2ee:*`), et ils passent par le MÊME `spend`.

> **J'ai écrit le cliquet d'un lot sur la table que le lot avait sous les yeux,
> pas sur la population que le lot gouverne.** Le code porté était juste ; la
> garde était trop étroite — et une garde trop étroite est VERTE.

#### 2. L'instrument dédoublonnait par la clé dont il testait l'unicité

Une fois élargi au balayage du source, le cliquet a reçu deux mutations. « Un
budget hors table sous la seconde » l'a fait rougir. « Un budget hors table qui
reprend le préfixe d'un budget de la table » **est passée VERTE** : le relevé
était une `Map` clé par `keyPrefix`, donc la collision **écrasait** l'entrée
qu'elle devait révéler, et le survivant appartenait au fichier que le filtre
excluait.

> **Un instrument qui NORMALISE la propriété qu'il mesure ne la mesure plus.**
> Un relevé qui cherche des doublons est une LISTE dédoublonnée par SITE, jamais
> une carte clé par la propriété cherchée.

C'est l'argument le plus concret pour la mutation systématique : **elle est le
seul instrument qui interroge l'instrument.** Les deux défauts ci-dessus étaient
invisibles à la relecture — ils rendaient des verts sur un code juste, ce qui est
exactement ce qu'on espère voir.

### Et l'audit adversarial a trouvé la couche que mes DEUX témoins laissaient passer

La section ci-dessus dit « une unité à REPLI demande un témoin par repli ». Je
l'ai écrite, j'ai posé les deux témoins — et il en manquait un **troisième**, que
l'agent `auditeur-adversarial` a trouvé et que j'ai confirmé sous vrai Redis.

`RedisStore.increment` posait sa durée de vie sur `count === amount || ttl === -1`.
La première moitié voulait dire « premier jeton, donc fenêtre neuve » ; elle est
FAUSSE dès qu'un rendu existe, `decrement` ramenant le compte à zéro **en
gardant** la durée de vie. Mesuré : `pexpire` **rallongeait** la fenêtre
(58 797 → 60 000 ms) pendant que `resetAt` restait calculé sur l'ancien `ttl`.
L'identité rendue par `spend` ne décrivait donc pas la fenêtre armée, `giveBack`
la trouvait périmée et **se taisait** : le jeton d'un rejeu était perdu sur le
chemin **NOMINAL** de #21945.

Trois raisons de l'avoir manqué, et aucune n'est de l'inattention :

1. **mon cliquet gelait le mauvais invariant.** `windowMs >= 1000` est juste, et
   insuffisant : il compare deux fenêtres VIVANTES entre elles, quand le défaut
   était entre une fenêtre et **son propre nom** ;
2. mes deux suites unitaires tournent sur le magasin **mémoire**, qui n'effleure
   pas l'échéance d'une entrée vivante ;
3. mes témoins à vrai Redis ne descendaient **jamais le compte à zéro** — ils
   dépensent trois jetons et en rendent un.

> **La combinaison non exercée était le chemin NOMINAL de la feature voisine.**
> Un témoin de rendu qui ne rend qu'une fois sur un seau plein n'exerce pas le
> rendu : il exerce la soustraction. Le cas qui compte est la SÉQUENCE que le
> contrat prescrit — ici `spend → giveBack → spend → giveBack` — et il faut
> l'écrire comme telle, pas en espérer la couverture d'un assemblage de cas.

Et un quatrième acteur entretenait la fiction : le double Redis de
`rate-limiter.test.ts` créait une clé neuve **déjà pourvue** d'une échéance, si
bien que `pttl` ne rendait jamais `-1` — l'état exact sur lequel le magasin
reconnaît une fenêtre neuve. **Soixante-douze témoins verts** au-dessus d'un
`INCR` qui, dans le vrai Redis, ne pose aucune durée de vie.

> **Un double se construit depuis la sortie RÉELLE du collaborateur, pas depuis
> celle qu'on lui prête** (règle déjà écrite pour `MagicMock`, cycle 90). Ici la
> fiction tenait en un champ, et c'est ce champ qui a rendu un défaut de
> production inatteignable par une suite entière.

**Enfin, le trou intra-fichier.** L'audit a prouvé que le cliquet élargi de la
section précédente — dédoublonné par `fichier + préfixe` — fermait la collision
ENTRE fichiers et laissait grande ouverte celle d'un MÊME fichier : un second
`socket:post:room` dans `PostReactionHandler.ts`, donc un plafond de 1 imposé en
silence, laissait **8 témoins sur 8 verts**. C'est le défaut de la section
précédente, rejoué **un cran plus bas** par sa propre correction.

> **Corriger un défaut à un niveau ne le corrige pas au niveau du dessous**, et
> c'est la troisième fois dans ce seul cycle. Le dédoublonnage neutre est la
> POSITION : elle ne sert qu'à ne pas compter deux fois le même littéral et ne
> peut confondre aucun des deux.
