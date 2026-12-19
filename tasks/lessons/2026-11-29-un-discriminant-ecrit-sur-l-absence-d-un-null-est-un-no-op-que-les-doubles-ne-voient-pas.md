## Un discriminant écrit sur l'absence d'un `null` est un no-op que les doubles ne voient pas

**2026-11-29** · trouvé en livrant #20896, sur le lot lui-même, avant sa fusion.

### Le défaut, dans mon propre code

La porte d'admission d'un lien de partage devait appliquer trois morts du lien
aux porteurs SANS COMPTE, et l'échéance seule aux inscrits. Écrit :

```ts
return participant.userId !== null;   // true ⇒ inscrit ⇒ régime léger
```

**Faux, et faux dans le sens qui annule le lot.** `link-admission-guest.ts` crée
l'invité sans `userId`, et Prisma **n'écrit pas** une colonne optionnelle qu'on
ne lui donne pas : la colonne est ABSENTE du document, exactement comme
`bannedAt` l'est de tout participant jamais banni. La valeur lue n'est donc pas
forcément `null`, et sur un `undefined` ce discriminant rend `true` — **tout
invité sans compte traité en inscrit, le correctif réduit à un no-op en
production.**

### Pourquoi aucun témoin ne pouvait le voir

Les trois suites du lot passent `userId: null` explicitement, parce qu'un double
Prisma rend ce qu'on lui dit. **Un double qui fournit la forme EXPLICITE d'une
absence à deux états ne peut pas voir un discriminant qui n'en gère qu'un.**
C'est la jumelle de la leçon du même jour (« un double qui route sur une
projection parie ») : là, le double inventait une projection que la production
ne demandait pas ; ici, il invente la forme d'une valeur que la production ne
produit pas.

Le dépôt a déjà payé ce piège quatre fois en production sur des `where`
(`packages/shared/utils/prisma-unset.ts` les énumère), et il n'avait jamais été
écrit pour une LECTURE.

### La règle

1. **Sur une colonne Mongo optionnelle, lire en égalité LÂCHE** (`== null`,
   `!= null`). C'est l'orthographe que la loi d'appartenance emploie déjà, pour
   cette raison précise : `participationEstVivante` → `row.bannedAt == null`.
   `unsetOrNull()` est la moitié ÉCRITURE/REQUÊTE de la même règle ; la moitié
   LECTURE n'a pas d'utilitaire, seulement cette discipline.
2. **Un discriminant de population s'écrit sur la PREUVE, jamais sur l'absence
   de preuve du contraire.** « Il a un compte » se prouve (`userId != null`) ;
   « il n'a pas de compte » ne se prouve pas par `userId === null`, qui ne
   couvre qu'un des deux états de l'absence. La polarité d'une porte de
   confidentialité suit la même règle : le régime le plus LARGE s'ouvre sur une
   preuve.
3. **Et quand les deux sens coûtent cher, le runtime ne peut pas garder l'autre
   moitié — mais le TYPE non plus, pas toujours, et c'est la suite de cette
   leçon.** Le risque symétrique est un `select` qui oublie la colonne : sous
   l'égalité lâche, ses lignes passent pour des porteurs sans compte, et le
   resserrement **éjecte des membres légitimes**. Au runtime c'est
   indistinguable du cas « sans compte ». J'ai donc écrit, sur trois supports,
   que le champ REQUIS dans le type de la porte le garde — « un appelant qui ne
   projette pas `userId` ne compile pas ».

   **Mesuré par l'audit adversarial : vrai de DEUX appelants sur quatre.** Les
   deux autres passent par un scan partagé dont la signature est
   `select: Record<string, unknown>` et qui rend `as Row[]` : le `select` n'est
   pas lié au type, `Row` est DÉCLARÉ par l'appelant, et retirer la colonne
   compile à zéro erreur. Les deux appelants non gardés sont ceux dont la liste
   décide d'une DIFFUSION.

   > **Une garde ANNONCÉE par un doc-comment n'est pas une garde**, et un
   > `as Row[]` est l'endroit exact où une garantie de type cesse sans qu'une
   > ligne ne le dise. Avant d'écrire « le type l'empêche », suivre la valeur
   > jusqu'au `select` : s'il y a un cast entre les deux, la phrase est fausse.

   Ce qui les garde est un TÉMOIN dont le double **APPLIQUE la projection** —
   un double aveugle au `select` reste vert pendant qu'en production Prisma ne
   rend pas la colonne. Et les témoins qui existaient déjà attrapaient la
   mutation par le NOMMAGE des rooms (`user:p-…` au lieu de `user:u-…`), jamais
   par la loi d'admission : ils auraient laissé passer un chemin futur dont le
   nom de room ne dépend pas de `userId`.

### La question à poser

Devant tout `x === null` / `x !== null` sur une colonne lue de Mongo :
**« cette colonne est-elle ÉCRITE par tous ses créateurs ? »** — et la réponse
se cherche chez les créateurs, pas dans le type, qui dit `string | null` dans
les deux cas.

Puis, dès que le discriminant décide d'une population : **« qui garantit que la
colonne ARRIVE, et y a-t-il un cast entre le `select` et le type ? »**

### Le même défaut a une troisième forme, sur la colonne voisine

La date d'admission (`joinedAt`) a été lue `?? null` par le même site, ce qui
confond « ABSENTE d'une ligne abîmée » et « NON PROJETÉE par cet appelant ». La
première mérite un fail-closed, la seconde est un fait sur l'appelant — et comme
aucun des trois `select` d'audience ne porte cette colonne, le fail-closed
s'exécutait sur le chemin NOMINAL et éjectait des porteurs légitimes.

> **Une branche de sûreté qui s'exécute sur le chemin nominal n'est pas une
> sûreté.** Et une phrase juste chez un appelant qui LIT la ligne change de sens,
> sans changer de mots, chez un appelant qui ne la lit pas.

Le remède est le même dans les deux cas et il est structurel : **un état à trois
valeurs, dont la troisième nomme l'ignorance** (`Date | null | 'unknown'`), et
c'est la PRÉSENCE DE LA CLÉ qui l'établit (`'joinedAt' in row`), jamais la
valeur.
