## Une éviction périodique ne rend aucune VALEUR, donc aucune valeur ne l'atteste

**Date** : 2026-12-18 · **Lot** : #24541 / #24542 (cycle 306) ·
**Famille** : témoin qui ne peut pas tomber

**Ce qui s'est passé.** En sortant le cache d'identité de frappe de
`StatusHandler` (#24542), trois de ses témoins ont dû être portés sur la porte de
l'unité neuve : ils atteignaient `(handler as any).identityCache` **comme une
`Map` nue**, ce que le dépôt interdit (« tester à travers l'API publique,
exclusivement »).

Deux se sont portés sans peine — la borne FIFO et les deux espaces de noms de
l'invalidation s'observent par les RELECTURES de base qu'elles provoquent.

Le troisième, « le balayage périodique retire ce que le terme a périmé », **ne
s'écrit pas par la porte**, et la raison n'est pas un manque d'imagination :

- `BoundedTtlCache.get` périme l'entrée qu'il lit, donc une entrée périmée rend
  déjà `undefined` sans aucun balayage ;
- `BoundedTtlCache.set` **appelle `evictExpired()` lui-même** avant d'évincer en
  FIFO, donc la pression de capacité ne distingue rien non plus.

Il n'existe donc **aucune réponse servie** qui diffère entre une minuterie
branchée et une minuterie débranchée. Ce que l'éviction périodique rend n'est pas
de la fraîcheur — elle est déjà tenue par deux autres mécanismes — c'est de la
**MÉMOIRE**.

**La règle.**

> **Avant d'écrire le témoin d'un mécanisme, demander ce que ce mécanisme REND.**
> Un mécanisme qui rend une valeur s'atteste par une valeur. Un mécanisme qui
> rend une RESSOURCE — de la mémoire, des descripteurs, des connexions, de la
> place dans un seau — ne s'atteste par aucune valeur, et un témoin qui
> n'interroge que des valeurs y est **structurellement incapable de tomber**.

Le piège est que ce témoin-là a toutes les apparences d'un bon témoin : il
exerce le vrai code, il traverse la vraie porte, il nomme la vraie propriété
dans son titre. Seule la question « sous quelle mutation tombe-t-il ? » le
démasque — et elle se pose avant de l'écrire, pas après.

**Ce qu'il faut faire à la place.** Deux moitiés, chacune chez celui qui décide,
et aucune ne subsume l'autre :

1. **Un diagnostic sur l'unité qui détient la ressource**, dont le doc-comment
   écrit *pourquoi il existe* — sans quoi le prochain lot le prendra pour une
   fuite d'encapsulation et le retirera. Ici `TypingIdentityCache.size`, au même
   titre que `SocketRateLimiter.getTrackedCount`.
2. **Une couture d'injection chez celui qui DÉCLENCHE le balayage**, pour que
   l'APPEL soit observable là où il est décidé. Ici `identityCache?` dans
   `StatusHandlerDependencies` — la minuterie étant restée chez le handler parce
   qu'elle sert aussi l'étranglement (#23991), c'est là, et nulle part ailleurs,
   que se prouve qu'elle balaie bien les deux.

Les deux ont été prouvées rouges sous leur mutation. Sans la première, le
balayage ne retire rien et tout reste vert ; sans la seconde, la minuterie se
débranche et tout reste vert.

**Le fil qui relie cette leçon au reste du lot.** Le lot entier tourne autour de
la même polarité, et c'est ce qui rend la leçon généralisable au-delà des caches.
Le défaut corrigé par #24541 a **deux** conséquences :

| conséquence | ce qu'elle rend | bornée ? |
|---|---|---|
| une pastille « écrit… » dans une room quittée | une VALEUR servie | oui — 15 s, le filet client |
| une entrée d'`activeTypers` orpheline | une RESSOURCE | **non** — la vie du processus |

Le témoin spontané — celui qui décrit ce qu'un utilisateur VOIT — ne garde que
la première. Mesuré : sous la mutation « la garde posée APRÈS l'écriture », il
reste **VERT** pendant que la rétention est intacte.

> **La conséquence la plus chère d'un défaut est souvent celle qui ne se voit
> pas, et c'est exactement celle que le témoin qu'on écrit d'instinct ne garde
> pas.** Devant tout correctif, séparer ce qu'il rend en VALEURS et en
> RESSOURCES, et vérifier qu'un témoin couvre chaque colonne.

**Voisinage.**

- `services/gateway/CLAUDE.md` § « Tests — un témoin qui ne peut pas tomber n'est
  pas un témoin » : la forme générale. Celle-ci en est l'espèce *ressource*.
- `tasks/lessons/2026-12-15-un-temoin-d-appartenance-est-aveugle-au-comptage-de-son-instrument.md`
  (cycle 305) : même famille, autre angle — là c'était l'INSTRUMENT qui n'était
  pas sous témoin, ici c'est la propriété qui n'a pas de valeur à offrir.
