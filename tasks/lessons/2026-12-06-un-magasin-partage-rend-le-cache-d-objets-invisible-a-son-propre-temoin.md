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
