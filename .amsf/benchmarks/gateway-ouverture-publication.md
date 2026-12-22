# Passerelle : l'ouverture d'une publication visible (`getPostById`, #21499)

Mesuré le 2026-12-21 sur `dev` à `83e4ad2b7`, en session cloud.

## Matériel et charge

- Conteneur Linux à 4 vCPU, bun 1.4.4 (le runner du banc ; la passerelle de production tourne sous Node 22).
- **Pas de MongoDB** : la base est un double dont chaque appel coûte un aller-retour fixe (`RTT_MS`, par `setTimeout`). Le banc mesure donc la latence imposée par la FORME des lectures — combien d'allers-retours en série — et compte exactement les lectures par modèle. Il ne mesure ni un plan de requête ni le coût réel d'un aller-retour Mongo.
- Lecteur inscrit, publication `PUBLIC` d'un autre auteur, rendue par la lecture FILTRÉE (le chemin nominal). 30 tours de chauffe, puis 400 ouvertures en série.

## Commande

```bash
bun install --ignore-scripts --no-save
(cd packages/shared && npx prisma generate --generator client && bun run build)
for r in 1 2 5; do RTT_MS=$r RUNS=400 bun .amsf/benchmarks/gateway-ouverture-publication/bench.ts; done
```

## Avant / après

| aller-retour simulé | p50 avant | p50 après | p95 avant | p95 après | p99 avant | p99 après |
|---|---|---|---|---|---|---|
| 1 ms | 5,64 ms | **4,47 ms** | 5,91 ms | **4,86 ms** | 7,98 ms | **5,77 ms** |
| 2 ms | 10,83 ms | **8,68 ms** | 11,16 ms | **9,29 ms** | 13,14 ms | **10,84 ms** |
| 5 ms | 25,96 ms | **20,85 ms** | 26,73 ms | **21,37 ms** | 28,97 ms | **23,79 ms** |

- Lectures par ouverture : **18 → 17** (`user.findFirst` de `isBlockedBetween` disparaît).
- Allers-retours en série (p50 / RTT, à 5 ms) : **5,19 → 4,17**. Le gain est d'un aller-retour Mongo entier par ouverture, soit ~19 % du temps de base de cette route à latence égale.

## Seuil

Le banc est stable (écart p50/p95 < 10 %) mais synthétique : il ne pose pas de seuil de CI. Le témoin de régression est structurel — `src/__tests__/unit/services/posts/visibleOpenReadsNoBlock-21499.test.ts` rougit si une lecture de blocage revient sur l'ouverture d'une publication visible (`getPostById`, `recordView`).
