## Un code juste que la base n'inscrit pas dit le vrai délai (#26564)

**Date** : 2026-12-26

Un essai d'ouverture tient une place, deux minutes au plus. Quand le code est juste mais que la base refuse l'écriture qui ouvre, le serveur rend cette place pour que la personne recommence aussitôt. Si la base est encore en panne, la place reste prise : « réessaie dans 2 secondes » est alors faux.

- **On insiste, puis on répond.** Quatre tentatives, trois secondes en tout, même si la base ne répond plus du tout (`kernel-attempt-release.ts`). Au-delà, la personne attendrait pour rien.
- **Le délai rendu est celui que lira l'ouverture suivante.** C'est l'échéance de l'essai, plus la pause que cette ouverture perdue ajoutera si d'autres ont été interrompues avant elle (#26124). Il se calcule sur le compteur déjà lu : aucune lecture de plus dans une base en panne.
- **Le refus est `409 KERNEL_ATTEMPT_IN_PROGRESS { retryAt, reason? }`, pas `503` avec un délai plus long.** Les apps installées lisent tout `503` comme « indisponible » sans montrer de délai. Elles lisent déjà `retryAt` dans ce `409`, que l'ouverture suivante leur servirait de toute façon.
- **Un refus du Kernel reste le sien.** Coffre détruit, code changé, session absente : la place rendue ou non, la raison n'a pas changé.
- **Dès que la place est prise, tout ce qui manque avant que la réponse parte suit la même règle** : la réservation elle-même, la lecture du code en vigueur, l'inscription de la réponse. Rien n'est parti, donc rien n'a pu se deviner : la place se rend, sans compter d'interruption. Une réservation dont la base n'a pas confirmé l'écriture est tenue pour prise : le délai annoncé peut alors durer deux minutes de trop, jamais plus.
- **Une preuve qui arrive se lit avec la même insistance.** Coffre et registre se relisent pendant trois secondes au plus : une coupure brève ne se voit pas, le code juste ouvre. Au-delà, la réponse est `503 KERNEL_UNAVAILABLE` avec `Retry-After: 2`. La place n'est pas rendue, car rien ne dit encore si le code est juste ; la même demande, au même `loginId`, se refait telle quelle jusqu'à l'échéance de l'essai.
- **Un code faux que la base n'a pas compté se redemande aussi**, et se compte une seule fois. Cette écriture n'a pas de délai maximal : comptée après la réponse, elle perdrait son courriel et sa ligne au journal.

**Preuve.** `kernel-attempt-release.test.ts` et `kernel-interrupted-opening.test.ts`, panne simulée, une par écriture et par lecture.
