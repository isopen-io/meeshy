## Un code juste que la base n'inscrit pas dit le vrai délai (#26564)

**Date** : 2026-12-26

Un essai d'ouverture tient une place, deux minutes au plus. Quand le code est juste mais que la base refuse l'écriture qui ouvre, le serveur rend cette place pour que la personne recommence aussitôt. Si la base est encore en panne, la place reste prise : « réessaie dans 2 secondes » est alors faux.

- **On insiste, puis on répond.** Quatre tentatives, trois secondes en tout, même si la base ne répond plus du tout (`kernel-attempt-release.ts`). Au-delà, la personne attendrait pour rien.
- **Le délai rendu est celui que lira l'ouverture suivante.** C'est l'échéance de l'essai, plus la pause que cette ouverture perdue ajoutera si d'autres ont été interrompues avant elle (#26124). Il se calcule sur le compteur déjà lu : aucune lecture de plus dans une base en panne.
- **Le refus est `409 KERNEL_ATTEMPT_IN_PROGRESS { retryAt, reason? }`, pas `503` avec un délai plus long.** Les apps lisent tout `503` comme « indisponible ». Elles connaissent déjà ce `409`, que l'ouverture suivante leur servirait de toute façon.
- **Seul l'iPhone montre ce délai aujourd'hui.** Le web ne lit pas `retryAt`. Android le lit, mais ne le montre que pour `reason: interrupted`. Tous deux disent « une autre ouverture est déjà en cours, réessaie un peu plus tard » : c'est juste, sans la durée. L'afficher est un travail de ces deux apps, le serveur envoie déjà ce qu'il faut.
- **Un refus du Kernel reste le sien.** Coffre détruit, code changé, session absente : la place rendue ou non, la raison n'a pas changé.
- **Dès que la place est prise, tout ce qui manque avant que la réponse parte suit la même règle** : la réservation elle-même, la lecture du code en vigueur, l'inscription de la réponse. Rien n'est parti, donc rien n'a pu se deviner : la place se rend, sans compter d'interruption. Une réservation dont la base n'a pas confirmé l'écriture est tenue pour prise : le délai annoncé peut alors durer deux minutes de trop, jamais plus.
- **Une preuve qui arrive se lit avec la même insistance.** Coffre et registre se relisent pendant trois secondes au plus : une coupure brève ne se voit pas, le code juste ouvre. Au-delà, la réponse est `503 KERNEL_UNAVAILABLE` avec `Retry-After: 2`. La place n'est pas rendue, car rien ne dit encore si le code est juste ; la même demande, au même `loginId`, se refait telle quelle jusqu'à l'échéance de l'essai.
- **Un code faux que la base n'a pas compté se redemande aussi**, et se compte une seule fois. Cette écriture n'a pas de délai maximal : comptée après la réponse, elle perdrait son courriel et sa ligne au journal.

**Limite acceptée.** La base inscrit la réponse sans avoir le temps de le confirmer, puis ne rend pas la place. L'appareil lit l'échéance de l'essai ; or l'interruption se comptera, et si deux autres l'ont précédée, une pause s'ajoute. L'ouverture suivante dit alors la durée exacte. Annoncer d'avance cette pause serait pire : le plus souvent rien n'a été écrit, et l'iPhone comme Android fermeraient la saisie du code, parfois une journée entière, pour rien.

**Preuve.** `kernel-attempt-release.test.ts` et `kernel-interrupted-opening.test.ts`, panne simulée, une par écriture et par lecture. Puis, hors des tests gardés, 120 ouvertures au code juste sur un vrai MongoDB dont la connexion se coupait au hasard (346 coupures) : aucune erreur serveur une fois la place prise, aucun essai compté à tort, et quand la place restait prise, le délai était donné.
