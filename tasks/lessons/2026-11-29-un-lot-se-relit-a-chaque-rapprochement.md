## Un lot se relit à chaque RAPPROCHEMENT, pas une fois (#20846)

### Le fait, mesuré DEUX fois sur le même lot

Le lot #20846 a vécu plusieurs heures entre son premier commit et sa fusion, le
temps que la CI — gelée sur les PR, donc déclenchée à la main — sorte d'une file
d'attente. Pendant ce temps, `dev` a avancé deux fois de vingt commits, et les
deux fois avec la même structure :

| rapprochement | ce que `dev` avait fermé | la phrase du lot que ça a rendue FAUSSE |
|---|---|---|
| premier | `withoutExpiredShareLinks` dans la composition d'audience (#20868) | « l'écart est inoffensif par une propriété de `guestLinkWatch`, pas du site » |
| second | la moitié `blocked` de la composition (#20855) | « l'adresse suffit » |

Dans les deux cas, `dev` avait fermé **sur l'événement d'à côté** un écart que
le lot avait relevé sans le fermer. Et dans les deux cas, la phrase devenue
fausse était la plus **affirmative** de celles que le lot venait d'écrire.

### La règle

> **Un lot qui vit plusieurs heures dans un dépôt actif ne se relit pas une
> fois : il se relit à chaque rapprochement** — et ce qu'il faut relire en
> premier est ce qu'il a écrit de plus affirmatif, parce que c'est exactement ce
> qu'un lot voisin peut périmer.

Ce n'est pas la même chose que « fusionner `dev` avant d'ouvrir la PR » : cette
règle-là porte sur le CODE (compile-t-il, les témoins passent-ils). Celle-ci
porte sur la PROSE, que rien ne compile et qu'aucun témoin ne garde.

### La manœuvre, quand le fichier est en conflit

**Reprendre le fichier de `dev` EN ENTIER, puis réappliquer par-dessus la seule
généralisation du lot.** Hand-merger deux doc-comments rivaux coûte plus cher et
perd, en silence, la raison de l'un des deux — ici la mesure de l'adaptateur
Redis à deux instances, qui n'était que dans la version de `dev`.

C'est la directive du 2026-11-15 appliquée à la lettre (« la correction déjà sur
`dev` se garde »), et sa forme opératoire : la direction de la reprise va de
`dev` vers la branche, jamais l'inverse.

### Le corollaire de forme : un paramètre REQUIS est un relevé d'appelants

C'est la leçon de #20824 vue depuis l'autre bout. `dev` a rendu `readerBlocked`
**requis** sur la composition d'audience ; à la fusion, `tsc` a nommé le site de
la TRADUCTION — qui portait le même défaut que l'édition, et que personne
n'avait relié à #20855 bien que son titre le nomme.

> Derrière un paramètre optionnel à repli « comme avant », ce site serait resté
> en angle mort **et vert**. La forme d'un correctif décide de ce qu'il attrape,
> et elle décide aussi de ce que les lots SUIVANTS attraperont.
