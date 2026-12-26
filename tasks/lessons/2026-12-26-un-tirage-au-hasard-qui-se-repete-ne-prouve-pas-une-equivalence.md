## Un tirage au hasard qui se répète ne prouve pas une équivalence

**Fait (#26570).** Une règle réécrit les filtres Prisma. Son témoin comparait « 400 filtres tirés au
hasard » avec et sans elle, et il était vert. Deux relectures ont trouvé des filtres où les deux
versions ne rendent pas la même chose.

**Pourquoi le témoin était vert.**
- Le générateur (`state * 1_103_515_245`) dépasse 2^53 : les bits bas se perdent, la suite se répète.
  400 tirages ne donnaient que 96 filtres distincts. Avec un générateur correct, 13 écarts sur 400.
- Les formes tirées ne comptaient pas celles que Prisma traite à part : `{ champ: undefined }`, `{}`,
  `mode` seul, `Prisma.skip`.

**La règle de Prisma à connaître.** Prisma ignore une branche sans condition. Un `OR` qui n'en a plus
d'autre ne trouve rien au premier niveau d'un filtre, et laisse TOUT passer une fois imbriqué. Retirer
« une branche qui ne peut rien trouver » d'un `OR` peut donc élargir le résultat.

**À faire.**
1. Un témoin tiré au hasard utilise `Math.imul` (mulberry32), pas une multiplication ordinaire.
2. Il compte ce qu'il a VRAIMENT éprouvé : combien de cas la règle a réécrits, pas seulement combien
   de cas il a tirés.
3. Il tire aussi les formes que le code d'en face traite à part, pas seulement les formes courantes.
4. Une réécriture qui n'est pas sûre rend l'original.
