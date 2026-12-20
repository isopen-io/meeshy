## Un rouge de `dev` se réserve par son RUN, pas par le fichier qui rougit (cycle 309, #24715)

**Date** : 2026-12-19 · **Issue** : #24715 (cédée) · **Cycle** : 309

### Le fait

`node scripts/ci/dev-verte.mjs` rend ROUGE : `:feature:chat:compileDebugKotlin`
échoue sur deux `Unresolved reference 'using'`. Diagnostic fait, issue ouverte,
`lot-libre.mjs` interrogé **par l'issue ET par le chemin** à 23:44 :

```
#24715 : LIBRE — aucune PR ouverte ne la réclame…
Aucune branche vivante n'écrit : apps/android/…/ComposerFieldBand.kt
```

Les deux réponses étaient **exactes**. Quatre minutes plus tard, la branche
`claude/android-barre-compteur` a poussé `4d6deffc3` — le même correctif, le même
mécanisme (`ContentTransform` au lieu de `using`) — et l'a fusionné dans `dev`
avant que ma PR #24718 n'obtienne son premier run. Un cycle à jeter.

### Pourquoi le relevé ne pouvait pas le voir

Le protocole de réservation (`CLAUDE.md` § « La branche poussée tôt ») répond à
la question *« ce lot est-il pris ? »* par deux signaux : une **PR** qui cite
l'issue, et une **branche vivante** qui écrit les chemins. Pour un rouge de CI,
les deux arrivent **après** le diagnostic :

| instant | ce que l'autre session faisait | ce que mon relevé pouvait voir |
|---|---|---|
| 23:17 → 23:48 | pousse six fois, relance `android.yml`, cherche la cause | **rien** — sa branche ne touche pas encore le fichier fautif |
| 23:48 | pousse le correctif | la branche écrit le fichier (trop tard) |
| 23:49 | fusionne | une PR cite l'issue (trop tard) |

**Une session qui répare un rouge de CI passe l'essentiel de son temps à
diagnostiquer, donc sans avoir écrit le fichier coupable.** C'est exactement la
forme que le corollaire d'asymétrie déclare non négociable — *celui qui n'a rien
écrit cède* — sauf qu'ici les DEUX sessions n'avaient rien écrit, et qu'aucune ne
pouvait voir l'autre.

### La règle

**Pour un rouge de `dev`, le signal de réservation est le WORKFLOW qui rougit, pas
le fichier qui rougit.** Avant de prendre un rouge de CI, lire les runs récents du
workflow en défaut :

```bash
gh api "repos/isopen-io/meeshy/actions/workflows/<workflow>.yml/runs?per_page=15" \
  --jq '.workflow_runs[] | "\(.created_at) \(.status) \(.head_branch) \(.head_sha[0:9])"'
```

Une branche qui n'est ni `dev` ni `main` et qui relance ce workflow depuis une
demi-heure **est une session en train de réparer ce rouge**. Elle n'a peut-être
pas encore d'issue, pas encore de PR, pas encore touché le fichier — et c'est
précisément le cas où elle est invisible autrement.

### Ce qui reste vrai

`lot-libre.mjs` n'a pas failli : il a répondu juste à la question qu'on lui pose.
Ce n'est pas un outil à corriger, c'est une question de plus à poser — et elle ne
se pose que pour les lots dont le point de départ est un VERDICT, pas une issue.
