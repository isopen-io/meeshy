## Un double qui ROUTE sur une projection parie que personne d'autre ne la demandera

**Date** : 2026-11-29 · **Lot** : #20855 · **Trouvé** : quatre témoins tombés
sur un lot qui ne touchait pas leur sujet

### Le cas

`liveAudienceSharedBound.test.ts` compte les lectures de participants pour
prouver qu'une audience est lue UNE fois et remise à la file. Pour ne compter
que ce qui l'intéresse, son double ROUTE : toute lecture dont le `select` porte
`joinedAt`, `historyVisibleFrom` **ou `shareLinkId`** est une lecture de
*lectorat*, donc servie par une table vide et non comptée.

Le lot a fait projeter `shareLinkId` à la lecture d'**audience** — la porte des
liens en a besoin. Le discriminant de routage s'est donc mis à reconnaître la
lecture qu'il devait compter : quatre témoins ont rougi en annonçant **« zéro
lecture d'audience »** alors que la lecture avait bien eu lieu.

### Pourquoi c'est pire qu'un faux rouge

Le verdict ment dans le sens qui inquiète le moins. « Zéro lecture » ressemble à
un chemin qui n'a pas été pris — on cherche dans le code qu'on vient d'écrire, et
on y trouve une garde neuve, plausible coupable. Le vrai coupable est un
`const` de harnais, trois cents lignes plus haut, dans un fichier dont le sujet
n'a rien à voir.

> **Un double qui ROUTE sur une projection parie que personne d'autre ne la
> demandera.** Le pari n'est écrit nulle part comme un pari : il a la forme d'une
> liste de marqueurs, et elle se périme au premier élargissement de projection.

### Ce qui rend le pari tenable, quand il l'est

Les deux marqueurs restants sont sûrs pour une raison **vérifiable** :
`historyVisibleFrom` et `joinedAt` n'appartiennent qu'au plancher d'historique,
et aucune lecture d'audience ne les demande. Un relevé l'établit ; la liste le
DIT désormais, avec le contre-exemple qu'elle a dû retirer.

C'est la différence entre un discriminant choisi et un discriminant **instruit** :
le second porte sa raison, donc le prochain lot sait quoi re-vérifier.

### Le jumeau, dans le même lot et dans l'autre sens

Le même défaut de double a coûté une mutation NON DÉTECTÉE ailleurs : le double
d'audience partagé est **aveugle au `select`** (il rend la ligne entière), donc
retirer la projection `shareLinkId` laissait tous les témoins verts pendant qu'en
production Prisma ne rendrait pas la colonne et que la garde deviendrait un
no-op silencieux.

> Un double **route** sur une projection qu'il ne devrait pas lire ; un autre
> **ignore** une projection qu'il devrait appliquer. Les deux viennent de la
> même absence de question : **que fait mon double du `select` ?** Et les deux
> réponses sont des défauts — l'une fabrique un rouge, l'autre efface un rouge.

La réparation du second n'est pas d'asserter la requête : « un `select` porte
`shareLinkId` » est satisfait par une AUTRE lecture (celle du plan signé), donc
le témoin mesurerait la popularité d'une colonne. Elle est de faire APPLIQUER la
projection au double, et de laisser les témoins de comportement tomber.
