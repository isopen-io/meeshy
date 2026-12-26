## Un code juste que la base n'inscrit pas dit le vrai délai (#26564)

**Date** : 2026-12-26

Un essai d'ouverture tient une place, deux minutes au plus. Quand le code est juste mais que la base refuse l'écriture qui ouvre, le serveur rend cette place pour que la personne recommence aussitôt. Si la base est encore en panne, la place reste prise : « réessaie dans 2 secondes » est alors faux.

- **On insiste, puis on répond.** Quatre tentatives, trois secondes en tout, même si la base ne répond plus du tout (`kernel-attempt-release.ts`). Au-delà, la personne attendrait pour rien.
- **Le délai rendu est celui que lira l'ouverture suivante.** C'est l'échéance de l'essai, plus la pause que cette ouverture perdue ajoutera si d'autres ont été interrompues avant elle (#26124). Il se calcule sur le compteur déjà lu : aucune lecture de plus dans une base en panne.
- **Le refus est `409 KERNEL_ATTEMPT_IN_PROGRESS { retryAt, reason? }`, pas `503` avec un délai plus long.** Les apps installées lisent tout `503` comme « indisponible » sans montrer de délai. Elles lisent déjà `retryAt` dans ce `409`, que l'ouverture suivante leur servirait de toute façon.
- **Un refus du Kernel reste le sien.** Coffre détruit, code changé, session absente : la place rendue ou non, la raison n'a pas changé.
- **La réponse au premier message d'une ouverture suit la même règle.** Si la base ne peut pas l'inscrire, elle ne part pas, donc rien n'a pu se deviner : la place se rend, sans compter d'interruption.

**Preuve.** `kernel-attempt-release.test.ts` et `kernel-interrupted-opening.test.ts`, panne simulée. Aucune panne réelle de MongoDB n'a été jouée.
