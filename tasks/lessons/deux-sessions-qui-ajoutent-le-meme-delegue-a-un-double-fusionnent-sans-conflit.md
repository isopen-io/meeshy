## Deux sessions qui ajoutent le MÊME délégué à un double fusionnent sans conflit, et la seconde gagne en silence (cycle 231, #21498)

Deux lots parallèles ont fermé la même famille de portes (#21495–#21501). Les
deux ont dû compléter le MÊME double Prisma — `makeRepostPrisma` de
`comments-audience.test.ts` — avec le MÊME délégué `post.findMany`, parce que la
loi des auteurs PORTÉS est fail-closed et qu'un délégué absent fait refuser le
fil.

Git a fusionné les deux sans broncher : deux insertions à deux endroits
différents du même objet littéral, aucun conflit. Le résultat est un objet avec
**deux clés `findMany`**, dont la seconde écrase la première.

Ce qui l'a vu n'est **aucun témoin** : la suite est restée verte (39/39), parce
que le transpileur de jest ne typecheck pas. C'est le **cliquet de typecheck des
tests** (`tsc-never-loaded-tests-ratchet`) qui a bougé — 76 → 77 erreurs
tolérées — sur un `TS1117` (« An object literal cannot have multiple properties
with the same name »). Le porteur l'a nettoyé en gardant celui de `dev`.

> **Un conflit de fusion signale deux écritures au même ENDROIT, jamais deux
> écritures de la même CHOSE.** Deux sessions qui corrigent le même défaut dans
> le même fichier produisent, au mieux, du code en double que rien ne refuse ;
> et quand ce double est un objet littéral, la duplication est silencieuse par
> construction — la dernière clé gagne, et le reste est mort.

### Pourquoi c'est pire sur un DOUBLE que sur du code de production

Un doublon dans une fonction de production se voit : deux appels, deux effets,
ou un `tsc` rouge. Dans un double de test, la clé écrasée **ne change rien au
résultat** tant que les deux délégués font la même chose — ce qui est
précisément le cas quand deux sessions comblent le même manque. Le symptôme est
donc nul jusqu'au jour où quelqu'un modifie l'un des deux, et croit modifier
celui qui s'exécute.

### Ce qu'il faut en faire

- **Un cliquet qui COMPTE est un instrument de fusion**, pas seulement de dette.
  Celui du typecheck des tests a attrapé ce qu'aucune suite ne pouvait voir ; un
  cliquet dont le plafond monte de 1 après une fusion mérite qu'on regarde la
  fusion, pas le plafond.
- **Après une fusion qui a touché un double, relire l'objet littéral en entier**,
  pas le diff : le diff montre deux ajouts légitimes, l'objet montre la clé en
  double. C'est la même règle que « lire l'objet remis ligne à ligne » (leçon 275
  de la famille des protections), appliquée à un harnais.
- Et quand on complète un double parce qu'une loi fail-closed l'exige, préférer
  le **helper partagé** (`separation-double.ts` et ses pareils) à une insertion
  locale : deux sessions qui appellent le même helper produisent le même appel,
  et un appel en double se voit.
