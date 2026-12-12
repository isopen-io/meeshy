# Cycle 274 — un budget de témoin se CHOISIT, il ne s'hérite jamais (#23616)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-0esh4h` ·
**`dev` contenue** : `319fd552b` · **Issue** : #23616

## Pourquoi ce lot, et pas un lot de messagerie

`node scripts/ci/dev-verte.mjs` au démarrage : **`dev` ROUGE** à sa tête
(`02593b7d`, run 49020610657, `Tests · shared`). Le relevé des huit derniers
runs rouges de `dev` distingue deux rouges :

| rouge | occurrences | état |
|---|---|---|
| `Tests · gateway · tranche 2/3` (cliquet `caller-keyed-door-sweep`) | 3 runs consécutifs (16:26 → 18:29) | **déjà corrigé** entre 18:29 et 20:10 |
| `Tests · shared` (délai d'attente) | la tête | **vivant** |

Le second est donc le seul rouge vivant du dépôt, et il bloque tout lot.

## Le défaut : un rouge qui ressemble à un défaut de sticker

```
FAIL __tests__/sticker-ref.vectors.test.ts
  > un point de code seul fait une clé si et seulement s'il est un emoji, sur tout l'Unicode
  TestTimeoutError: Test timed out in 5000ms.
```

**Il n'y a aucun défaut de sticker.** Mesuré sur `dev` nu :

| mesure | valeur |
|---|---|
| le témoin, isolé, au repos | **1 462 ms** |
| la suite entière, au repos | **540/540 fichiers, 13 588/13 588 témoins, 73 s** |
| facteur de contention de la CI, déduit | **≥ 5 000 / 1 462 = 3,42×** |

`packages/shared/vitest.config.ts` ne déclarait pas `testTimeout` : les 13 588
témoins couraient sous le **défaut de vitest** — une valeur mesurée contre aucune
suite de ce dépôt. La passerelle, elle, choisit le sien depuis toujours
(`jest.setup.js:4`, `jest.setTimeout(10000)`) : `packages/shared` était le seul
projet du dépôt à hériter.

## Ce que la lecture a ajouté à l'issue

**1. La classe était déjà nommée — et soldée site par site.** Le commentaire de
`__tests__/vectors/behaviour-matrix.test.ts:467` la décrit mot pour mot (cycle
61 bis, « piste n°3, restée ouverte quatre cycles ») et la qualifie de « bombe à
retardement pour tout lot un peu large ». Treize témoins déclaraient leur budget
(30 s à 120 s) ; 9 506 héritaient.

**2. Le prochain rouge était déjà chargé.** Relevé AST croisé avec les durées :
**deux témoins non déclarés sont plus LENTS que celui qui est tombé** — 2 164 ms
(`sticker-catalogue.test.ts`) et 2 134 ms (`glory-frames-generated.test.ts`). Au
facteur mesuré, 2 164 × 3,42 = 7,4 s.

**3. Le site de la DÉCISION n'est pas le fichier de configuration.** La
passerelle choisit dans son amorçage, pas dans sa configuration. Un cliquet qui
ne lirait que les configurations l'accuserait à tort — il résout l'EFFECTIF.

**4. Un second projet héritait sans le savoir.** `services/agent` (53 suites,
512 témoins, job CI `zone: toujours`) n'a ni `testTimeout` ni amorçage. Son
témoin le plus lent fait 439 ms : il n'était pas en danger, son budget n'était
simplement pas choisi.

**5. On ne borne pas le balayage.** Sur les 1 462 ms, l'allocation du tableau de
1,1 M d'entrées pèse 38 ms et les bornes 83 ms ; le reste est les **1 114 112
appels** que la preuve « sur tout l'Unicode » exige. Le borner échangerait une
preuve contre un échantillon — c'est le budget qui est faux, pas le balayage.

## La forme : un cliquet, parce qu'une énumération ne se ferme pas

| projet | budget | où il se décide |
|---|---|---|
| `packages/shared` (vitest, 541 fichiers) | **30 000 ms** (neuf) | `vitest.config.ts` |
| `services/agent` (jest, 53 suites) | **10 000 ms** (neuf) | `jest.config.json` |
| `services/gateway` (jest, 3 461 suites) | 10 000 ms | `jest.setup.js:4` (inchangé) |
| `services/gateway` · status-tests | 30 000 ms | `jest.config.status-tests.json` (inchangé) |

30 s = **13,9×** le témoin non déclaré le plus lent — le raisonnement déjà
ratifié pour `behaviour-matrix` (60 s pour 4,2 s). Le cliquet
(`__tests__/ci/witness-budget-chosen-gate.test.ts`, 136 lignes, **5 ms**) découvre
les projets au lieu de les énumérer, et borne sa lecture à la racine et aux
répertoires de projet : **un cliquet qui parcourt tout le dépôt en synchrone est
précisément le témoin coûteux que ce lot existe pour nommer.**

## Preuve

| gate | résultat |
|---|---|
| `witness-budget-chosen-gate.test.ts` (neuf) | **2 pass** ; **RED d'abord**, nommant `packages/shared/vitest.config.ts` et `services/agent/jest.config.json` |
| suite `packages/shared` | **541/541 fichiers, 13 590/13 590 témoins verts, 72,4 s** (73,25 s avant — le budget ne coûte rien) |
| suite `services/agent` | **53/53 suites, 512/512 témoins verts, 18,5 s** |
| `tsc --noEmit` (shared) | vert |
| budget de lignes | cliquet neuf : 136 |

### Les trois mutations, chacune prouvée ROUGE

| mutation | ce qui tombe |
|---|---|
| `testTimeout` retiré de `vitest.config.ts` | le cliquet, nommant `packages/shared/vitest.config.ts` |
| `jest.setTimeout` retiré de l'amorçage de la passerelle | le cliquet, nommant **les deux** configurations de la passerelle — le crédit est bien rendu à l'amorçage |
| le relevé ne découvre plus aucun projet | le **premier** témoin (« un relevé vide verdirait pour rien ») |

### Et une preuve que la configuration ATTEINT bien le témoin tombé

Budget resserré à 1 000 ms ⇒ `TestTimeoutError: Test timed out in 1000ms`,
452 → 451 verts. Remis à 30 s ⇒ 452 verts. **Seul le budget a changé.**

## Ce qui n'a PAS été prouvé, et il faut le dire

**La contention locale ne reproduit pas le rouge.** Huit boucles CPU sur quatre
cœurs rendent le témoin à **1 140 ms** — plus rapide que la mesure au repos.
C'est précisément pourquoi la CI l'a trouvé et pas le poste : la preuve du
facteur de contention reste le run rouge lui-même, pas une simulation.

## Trois suivis, chacun une issue, aucune ligne dans un fichier

1. **`isolate: false`** — vitest annonce la suite 15,8 à 17,5 s plus rapide.
   Change le partage d'état entre fichiers : lot à part, avec sa validation.
2. **`services/agent` fuit un worker** — « A worker process has failed to exit
   gracefully » à chaque run, sur un arbre vert. Dimension 3 (mémoire).
3. **Les sept suites que les binaires absents font tomber** (§ CLAUDE.md) sont
   remesurées à **sept** ce cycle sur la suite entière de la passerelle, contre
   « six » le 2026-11-28 — le tableau du `CLAUDE.md` racine le dit déjà.
