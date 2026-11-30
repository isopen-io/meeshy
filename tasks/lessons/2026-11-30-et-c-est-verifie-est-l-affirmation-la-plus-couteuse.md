## « Et c'est vérifié » est l'affirmation la plus coûteuse qu'un lot puisse écrire

**2026-11-30** · mesuré par l'audit adversarial de #21078 · `services/gateway/src/services/notifications/pair-notification-budget.ts`

### Le cas

Un lot portait un compteur de débit d'une `Map` mémoire vers Redis. Une subtilité
d'arithmétique y décide de tout : le limiteur du dépôt ne pose `retryAfter`
qu'AU-DESSUS du plafond (`count > max`), si bien qu'une lecture faite sur un seau
exactement plein (`count === max`) répondrait « ça passe » là où un débit refuse.
La question pure doit donc lire `remaining`, jamais `retryAfter`.

Le lot l'avait vu, l'avait bien implémenté, et l'avait écrit dans deux
doc-comments — en majuscules, et suivi de trois mots :

> « Les deux rendent le même verdict sur le même état, **et c'est vérifié** »

L'audit a muté `remaining` en `retryAfter` et joué **1 842 témoins sur 127
suites : tout vert.** Aucun témoin ne gardait la phrase la plus mise en avant du
lot.

### Pourquoi aucun témoin ne pouvait tomber

Deux raisons qui se cumulent, et la seconde est la vraie leçon.

**Le rang.** Les témoins existants partaient tous d'un seau NEUF. Au rang 1, la
lecture juste et la lecture fausse rendent le même verdict ; seul le rang
`count === max` les sépare. C'est la règle déjà écrite dans le dépôt — « un
témoin de RANG s'écrit sur un rang AUTRE que le premier » — mais elle était ici
appliquée à une frontière, pas à un rang ordinaire, et personne ne l'a cherchée.

**L'observabilité.** Même en se plaçant au bon rang, le défaut est **invisible de
l'extérieur** : sous la mutation, la question répond « ça passe », l'appelant
invoque donc le créateur, lequel débite ET refuse. Le lot rend `0` dans les deux
cas. Le seul endroit où les deux mondes diffèrent est le **COMPTEUR** — un jeton
consommé pour rien.

> Un témoin qui assert sur ce que l'unité REND ne peut pas voir un défaut dont
> la seule trace est ce qu'elle a DÉPENSÉ.

### La règle

**Avant d'écrire « et c'est vérifié », muter la propriété et regarder ce qui
tombe.** Ces trois mots ne décrivent pas le code : ils dispensent le prochain
lecteur de chercher le témoin. Une propriété fausse sans eux sera réinstruite ;
avec eux, elle sera crue.

Et le corollaire de méthode, qui vaut au-delà de ce cas : **quand une propriété
est vraie dans le code mais sans témoin, le lot n'a pas une dette de test, il a
une affirmation fausse.** La phrase « c'est vérifié » est un livrable comme un
autre, et elle se livre avec sa preuve — ici un témoin posé à `count === max`
qui assert sur le compteur, et qui tombe.

### La variante du même cycle : un témoin qui ne distingue pas ce qu'il gèle

En réparant le constat ci-dessus, le même lot a écrit un second témoin, pour
geler le fait que la fenêtre de débit est FIXE et non glissante. Il reproduisait
l'exemple de l'audit — cinq jetons, puis la frontière nue des soixante secondes —
et **il ne tombait pas** sous la mutation qui rend la fenêtre glissante : à cette
frontière, les deux sémantiques s'accordent (les cinq premiers jetons sont sortis
des deux fenêtres). Il fallait ÉTALER les débits pour que le jeton pris TARD,
seul encore dans la fenêtre glissante suivante, sépare les deux.

> **Un témoin qui ne distingue pas ce qu'il prétend geler est une décoration,
> même quand la propriété qu'il nomme est VRAIE.** Le seul contrôle qui le dit
> est la mutation — et il faut la choisir dans la sémantique qu'on gèle, pas dans
> la ligne qu'on vient d'écrire.
