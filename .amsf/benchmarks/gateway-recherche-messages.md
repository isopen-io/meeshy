# Passerelle : chercher un mot dans ses messages (#26911)

Mesuré le 2026-12-31. « Avant » = `dev` à `4e43f42f20d` (#26907 livré). « Après » = la désignation native, relecture gardée par Prisma. Mêmes données, même poste.

## Matériel et charge

- MacBook Apple M3 Pro, 18 Go, Node 22.19.0 (`tsx`), MongoDB 8.0.15 local en jeu de réplicas d'un nœud. Poste partagé avec d'autres sessions.
- Un lecteur « scellé » : 2 100 messages chiffrés au repos, 1 200 en clair dans deux autres fils, 130 pièces dont la moitié transcrites. Un lecteur « traduit » : 12 000 messages en clair, trois traductions chacun.
- Les vrais modules (`searchMessagesForReader`, `resolveSearchMessageIds`), sans HTTP. 2 passages de chauffe, 20 mesurés. « Blocage » : le plus long retard de la boucle d'événements (`monitorEventLoopDelay`).

## Commande

Le banc ÉCRIT : il refuse toute autre adresse que `127.0.0.1`, et une base non vide. Une base neuve par passage.

```bash
export DATABASE_URL='mongodb://127.0.0.1:27017/banc-recherche?replicaSet=rs0&directConnection=true'
(cd packages/shared && npx prisma db push --skip-generate --schema prisma/schema.prisma)
cd services/gateway && LOG_LEVEL=error TRANSLATIONS=3 npx tsx ../../.amsf/benchmarks/gateway-recherche-messages/bench.ts
```

`TRANSLATIONS` : traductions scellées par message scellé (0 ou 3).

## Avant / après, en local (p50 / p95, ms)

| recherche | avant, 0 trad. | après, 0 trad. | avant, 3 trad. | après, 3 trad. |
|---|---|---|---|---|
| globale, 2 100 scellés, mot absent | 149 / 152 | **42 / 45** | 193 / 196 | **82 / 86** |
| fil, 2 100 scellés, mot absent | 54 / 55 | **36 / 38** | 93 / 95 | **78 / 84** |
| globale, 2 100 scellés, mot fréquent | 96 / 98 | **24 / 25** | 109 / 111 | **34 / 35** |
| fil, 2 100 scellés, mot fréquent | 47 / 50 | **15 / 16** | 48 / 50 | **25 / 25** |
| globale, 12 000 traduits en clair, mot absent | 489 / 498 | **145 / 148** | 487 / 507 | **145 / 147** |
| fil, 12 000 traduits en clair, mot absent | 273 / 282 | **78 / 95** | 274 / 282 | **77 / 93** |
| globale, 12 000 traduits en clair, mot fréquent | 259 / 263 | **17 / 18** | 256 / 267 | **17 / 18** |
| fil, 12 000 traduits en clair, mot fréquent | 281 / 284 | **81 / 83** | 276 / 282 | **82 / 83** |

Le blocage le plus long reste de 2 à 12 ms (10 avant).

## Avant / après, sur les données du staging

Serveur à 8 cœurs, 11 296 messages, une conversation de 2 106 scellés. Les deux codes joués en alternance dans le même processus, en lecture seule (toute écriture neutralisée), temps passé dans le service, sans HTTP. « Avant » : 12 passages, donc son p95 est son maximum. « Après » : 40 passages. À chaque recherche, les deux codes rendent la même page, le même curseur et le même `hasMore`.

| recherche | avant p50 / p95 | après p50 / p95 |
|---|---|---|
| globale, mot absent | 1 437 / 1 550 | **265 / 294** |
| globale, mot fréquent | 1 443 / 1 627 | **272 / 288** |
| globale, mot court | 1 137 / 1 246 | **276 / 335** |
| fil, mot absent | 558 / 624 | **173 / 189** |
| fil, mot fréquent | 569 / 586 | **160 / 186** |

D'une série à l'autre, la médiane globale varie de 241 à 276 ms.

## Mémoire, cinq recherches globales à la fois

6 000 messages scellés de 4 000 caractères, trois traductions scellées, mot absent. Un processus neuf par passage, cinq passages en alternance. « Lots de 1 500 » : `34305a2c105`, la première version de ce lot.

```bash
export DATABASE_URL='mongodb://127.0.0.1:27017/banc-memoire?replicaSet=rs0&directConnection=true' LOG_LEVEL=error
(cd packages/shared && npx prisma db push --skip-generate --schema prisma/schema.prisma)
cd services/gateway && npx tsx ../../.amsf/benchmarks/gateway-recherche-messages/memoire.ts remplir   # une fois
npx tsx ../../.amsf/benchmarks/gateway-recherche-messages/memoire.ts
```

| version | mémoire résidente maximale (Mo) | blocage le plus long (ms) | durée des cinq (ms) |
|---|---|---|---|
| avant (`4e43f42f20d`) | 1 503 à 1 547 | 163 à 188 | 2 232 à 2 946 |
| lots de 1 500 (série précédente, même poste) | 2 447 à 2 572 | 205 à 268 | 1 906 à 2 127 |
| **places, puis textes par 250** | **957 à 1 151** | **70 à 126** | **1 564 à 1 876** |

Le même changement, sur les données du premier tableau (p50 / p95 en ms, 20 passages en alternance dans un même processus, mêmes pages) :

| recherche, 2 100 scellés | lots de 1 500, 0 trad. | places puis textes, 0 trad. | lots de 1 500, 3 trad. | places puis textes, 3 trad. |
|---|---|---|---|---|
| globale, mot absent | 47 / 49 | 53 / 57 | 89 / 96 | 80 / 87 |
| fil, mot absent | 40 / 41 | 47 / 50 | 84 / 85 | 75 / 77 |
| globale, mot fréquent | 27 / 30 | 31 / 33 | 36 / 38 | 37 / 41 |
| fil, mot fréquent | 17 / 19 | 22 / 24 | 27 / 28 | 27 / 27 |

Les lignes « traduits en clair » ne bougent pas.

## Essayé, non retenu

- **De simples lots de 250, texte compris** : même mémoire, mais la recherche globale d'un mot absent passe de 45 à 85 ms. Plusieurs conversations ne se suivent pas dans un index : à chaque lot, la base triait tout ce qui restait.

- **Des tours de 3 000 messages traduits au lieu de 1 000** : 145 → 133 ms. Trop peu pour changer une borne.
- **Une borne `createdAt` de plus à côté du curseur** : `explain` lit déjà autant de clés sans elle.
- **Lire le premier lot scellé sans attendre les lectures en clair, à tous les tours** : gagne 25 ms au staging, mais fait passer le lecteur sans message scellé de 145 à 237 ms. Gardé au premier tour, pour un lecteur qui a une conversation chiffrée au repos.

## Seuil

Stable en local (p50/p95 à moins de 10 %, sauf le fil traduit), mais dépendant du poste : pas de seuil de CI. Les témoins de régression sont structurels : `src/__tests__/unit/search/native-search-on-mongod.test.ts` rougit si le nombre de lectures d'une page se met à dépendre du nombre de messages, de pièces, ou d'un message protégé.
