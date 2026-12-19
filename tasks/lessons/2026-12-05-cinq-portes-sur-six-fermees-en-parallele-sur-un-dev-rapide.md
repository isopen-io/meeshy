## Cinq portes sur six fermées en parallèle : la question « quelqu'un le fait-il déjà ? » se pose AVANT d'écrire

- **Date** : 2026-12-05
- **Lot** : PR #21500 · issues #21492, #21495, #21496, #21497, #21498, #21501

### Ce qui s'est passé

Six portes de séparation trouvées par un audit, six issues ouvertes, six gardes écrites en TDD, chaque ROUGE prouvé par mutation. À la fusion de `dev` avant de proposer la fusion (#18654), **cinq des six étaient déjà livrées** — et deux par un instrument strictement meilleur :

| porte | ce que j'avais écrit | ce que `dev` avait |
|---|---|---|
| #21492 | 4 témoins qui lisent la SOURCE du fichier | un cliquet de **TYPE** dans le module : `postId` optionnel ne compile plus |
| #21495 · #21496 · #21498 | TROIS gardes nommées, trois sites | **UN** site, trois modes (`admitCommentThread`) |
| #21497 | refus délégué au service | refusé sur place, fail-closed, témoin de ROUTE |

Seule #21501 — le même geste sur une PUBLICATION, que le gate des commentaires ne peut pas atteindre — a survécu.

### Ce n'était pas la première fois du même cycle

Trois fois avant, la même nuit : `bun.lock` réparé sur `dev` vingt-cinq minutes avant mon commit, le budget de poids remesuré en parallèle, les `any` du coffre corrigés exactement comme je l'avais proposé. J'avais corrigé la ligne `Closes` **trois fois** avant de comprendre que c'était un motif et non une série de coïncidences.

### Pourquoi la doctrine existante ne suffit pas

La branche poussée tôt (#5243) règle le cas où **un seul** a écrit : « celui qui n'a rien écrit cède ». Elle réduit la fenêtre de collision ; elle ne la ferme pas, et elle ne dit **rien** du cas où les deux ont écrit — qui est précisément celui-ci, six fois.

### La règle

1. **Avant d'écrire une garde, chercher le SYMPTÔME, pas l'issue.** Les issues n'avaient pas de doublon ; les branches vivantes et les PR ouvertes, si. `git ls-remote --heads origin 'claude/*'` et la liste des PR ouvertes coûtent deux commandes.
2. **À la fusion, comparer FONCTION par fonction, pas fichier par fichier.** Un `diff` des deux versions dépouillées de leur prose a montré en UNE commande que `dev` avait ma loi **plus** un cliquet que je n'avais pas :
   ```bash
   diff <(git show origin/dev:$f | grep -vE '^\s*(\*|//|/\*)' | grep -v '^\s*$') \
        <(git show HEAD:$f      | grep -vE '^\s*(\*|//|/\*)' | grep -v '^\s*$')
   ```
   Sans ce dépouillement, les deux versions se ressemblent assez pour qu'on résolve le conflit au jugé et qu'on garde la sienne par inertie.
3. **Quand les deux ont écrit, la question n'est pas « qui était là d'abord » mais « quelle forme est la plus forte ».** #18654 tranche en faveur de `dev`, et deux fois sur trois ici `dev` était objectivement meilleur — un cliquet de compilateur bat un témoin de texte, un site bat trois.
4. **Un témoin qui contredit la décision de `dev` se RETOURNE, il ne se défend pas.** Le mien gelait « un parent ABSENT n'est pas refusé ici » ; `dev` refuse, ce qui rend l'absent et le bloqué indiscernables — un oracle d'existence de moins. La frontière que mon témoin voulait geler était la mauvaise.

### Le coût réel

Ce n'est pas le travail perdu — les gardes de `dev` sont là, le dépôt est protégé, et c'est le résultat qui compte. C'est le temps passé à **défendre une forme moins bonne** : écrire la prose de trois gates, les extraire pour tenir un budget de taille, geler une frontière erronée en témoin. Tout cela se jette, et une commande au début l'aurait évité.
