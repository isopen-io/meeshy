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
3. **Et quand les deux sens coûtent cher, c'est le TYPE qui garde l'autre
   moitié.** Ici le risque symétrique — un `select` qui oublie la colonne et
   fait éjecter des membres légitimes — n'est pas gardé au runtime (il y serait
   indistinguable du cas « sans compte ») mais par un champ REQUIS dans le type
   de la porte : un appelant qui ne projette pas `userId` ne compile pas.

### La question à poser

Devant tout `x === null` / `x !== null` sur une colonne lue de Mongo :
**« cette colonne est-elle ÉCRITE par tous ses créateurs ? »** — et la réponse
se cherche chez les créateurs, pas dans le type, qui dit `string | null` dans
les deux cas.
