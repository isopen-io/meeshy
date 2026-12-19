## Un événement qui ANNONCE la CI n'est pas un verdict (cycle 309, #24737)

**Date** : 2026-12-19 · **Issue** : #24737 · **Cycle** : 309

### Le fait

`PR_CI_GEL` étant à `true`, `ci.yml` est sauté sur chaque PR du dépôt. Sur la tête
`1702d9bc4` de la branche de #24749, le harnais de session a reçu :

```
check_suite.completed — « No third-party check suite on the PR's head_sha is
still running or failed. If you were waiting on CI, continue with the next step. »
```

L'état réel du même SHA, une commande plus loin :

```
$ gh api repos/isopen-io/meeshy/commits/1702d9bc43.../check-runs
{"skipped": 18}
```

**Dix-huit checks, tous sautés, zéro exécuté.** La phrase est littéralement vraie
— rien ne tourne, rien n'a échoué — et elle invite à passer à l'étape suivante,
c'est-à-dire à fusionner.

### La règle

> **Sous un gel, un `check_suite.completed` est indiscernable d'un verdict vert
> pour qui ne relit pas les check runs.**

C'est la leçon #21126 — *une suite sautée est VERTE* — remontée d'un cran : elle
ne porte plus sur un job sauté à l'intérieur d'un run, mais sur l'**événement qui
annonce le run**. Et ce cran-là est le plus dangereux, parce qu'un événement
arrive seul, sans la liste des jobs à côté de lui.

Ne jamais conclure d'un événement de CI. Conclure du **code de sortie de
l'outil** :

```bash
node scripts/ci/pr-verte.mjs <n>            # 0 vert · 1 rouge · 3 en cours · 2 lecture impossible
node scripts/ci/pr-verte.mjs --rest <json>  # en session distante, GraphQL étant refusé
```

`pr-verte.mjs` rend `3` sur ces SHA, parce qu'il exige que « Verdict CI » ait
**CONCLU** et traite `SKIPPED` comme « je n'ai pas jugé » (#18045). L'événement,
lui, n'exige rien.

### Le remède n'était pas un outil à écrire

Le dépôt avait déjà l'instrument qui résiste au piège. Ce qui manquait est la
phrase qui dit de ne se fier qu'à lui — même forme que #22200 (*« ce lot est-il
pris ? » se lit par une commande*) et #21661 (*« `dev` est-elle verte ? » aussi*) :
le défaut n'est pas l'absence d'outil, c'est qu'une étape soit formulée en prose
là où la voisine est une commande.
