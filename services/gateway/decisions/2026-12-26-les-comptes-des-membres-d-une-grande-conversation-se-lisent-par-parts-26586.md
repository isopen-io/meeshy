## Les comptes des membres d'une grande conversation se lisent par parts (#26586)

**Date** : 2026-12-26 · **Statut** : accepté

### Contexte

`participant.findMany({ select: { …, user: { select: … } } })` fait une jointure que Prisma écrit comme une égalité par compte. MongoDB l'évalue pour chaque document : le temps croît comme le carré du nombre de membres. Une quinzaine de lectures sont dans ce cas, dont celles de chaque message envoyé.

### Décision

Une extension posée au client de la passerelle (`utils/prisma-member-accounts.ts`), comme celle des listes vides (#26570) : les membres se lisent sans leur compte, puis les comptes par parts de cent, et chaque ligne retrouve le sien. Les sites n'ont pas changé.

Une petite conversation garde la jointure : une seconde requête lui coûtait 1 à 2 ms. Sa taille ne se sait qu'après l'avoir lue, donc une lecture qui s'est révélée courte (300 membres au plus) est retenue, dans une liste bornée à 5 000. L'oubli coûte deux millisecondes et ne change jamais le résultat.

### Mesure

Vrai MongoDB 8, Prisma 6.19.3, médianes de 30 passages :

| membres | lecture avant | lecture après | annonce d'un message avant | après |
|---|---|---|---|---|
| 10 | 2,5 ms | 3,2 ms | 6,2 ms | 5,6 ms |
| 50 | 4,7 ms | 5,0 ms | 8,7 ms | 7,8 ms |
| 300 | 19,3 ms | 19,4 ms | 32,3 ms | 29,3 ms |
| 5 000 | 2 123 ms | 240 ms | 2 172 ms | 290 ms |

Jusqu'à 300 membres les requêtes sont les mêmes qu'avant : l'écart est celui de la mesure.

Trois autres lectures, médianes de 3 passages :

| lecture | avant | après |
|---|---|---|
| les salons d'une communauté, page de 20 (100 membres chacun) | 447 ms | 201 ms |
| la même, page de 100 | 10 551 ms | 1 171 ms |
| renommer un groupe de 5 000 membres | 2 520 ms | 530 ms |
| « Vu par » d'un message, 5 000 personnes | 5 309 ms | 513 ms |

La dernière demandait aussi ses participants par une seule liste d'identifiants : elle passe par `readByIds`, comme le détail des réactions.

### Écarté

- **`QUERY_BATCH_SIZE`**, le découpage du moteur de Prisma : sans effet sur MongoDB (2 requêtes et 1 945 ms à 5 000, avec ou sans).
- **Un correctif par site** : une quinzaine d'endroits à tenir, et le suivant l'oublierait.
- **Une requête brute** : plus rapide encore (99 ms), mais sans types, sans dates converties et sans les colonnes calculées du client.

### Ce qui reste à Prisma

- Un compte demandé autrement que par `select` ou `include` (`omit`, `where`).
- Une page de 300 membres au plus, comptée sur toutes les conversations lues : 20 salons de 100 membres en font 2 000.
- Les membres demandés à la suite de leur conversation (`findUnique().participants()`).
- `conversation.create` : 250 invités au plus.
- Tout ce qui est dans une transaction : le client d'origine ne verrait pas ce qu'elle vient d'écrire.

Une transaction et une demande « à la suite » se reconnaissent dans `__internalParams`, que Prisma ne documente pas : un témoin sur vrai MongoDB rougit s'il disparaît.

`conversation.update` suit la règle : renommer un groupe de 5 000 membres rend tous ses membres. Ce qui s'écrit n'entre jamais dans la liste des lectures retenues.
