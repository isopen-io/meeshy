## `lt` et `lte` apparient un `null` EXPLICITE sous MongoDB

**2026-12-25, #26469.** `PATCH /links/:linkId` avec `expiresAt: null` rend un lien permanent. Le nettoyage quotidien filtrait `{ expiresAt: { lt: now } }` : la nuit suivante, le lien était supprimé et ses invités exclus.

MongoDB range `null` avant toute valeur. Mesuré avec Prisma 6.19 et MongoDB 8, sur dates, nombres, chaînes et identifiants :

| filtre | `null` explicite | clé absente |
|---|---|---|
| `{ lt }`, `{ lte }` | **apparié** | non |
| `{ gt }`, `{ gte }` | non | non |
| `{ not: null, lt }` | non | non |

### Pourquoi les tests étaient verts

Le double partagé `helpers/mongo-where.ts` rendait `false` pour `null` : il décrivait la base qu'on imaginait. Un double de base se mesure contre la vraie base, opérateur par opérateur.

### La règle

Toute borne haute sur une colonne nullable dit le sort de `null` : `{ not: null, lt: x }`. Le cliquet `__tests__/upper-bound-on-nullable-guard.test.ts` l'exige. Le même tri touche l'ordre : `orderBy: { purgeAfter: 'asc' }` met les `null` en tête, si bien que vingt lignes déjà traitées suffisaient à bloquer la file de purge des conversations obsolètes.
