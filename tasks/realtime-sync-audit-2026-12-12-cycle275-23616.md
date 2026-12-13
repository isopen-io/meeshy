# Cycle 275 — un budget de témoin se CHOISIT, il ne s'hérite jamais (#23616)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-0esh4h` ·
**`dev` contenue** : `319fd552b` · **Issue** : #23616

## Pourquoi ce lot, et pas un lot de messagerie

`node scripts/ci/dev-verte.mjs` au démarrage : **`dev` ROUGE** à sa tête
(`02593b7d`, run 49020610657, `Tests · shared`). Le relevé des huit derniers runs
rouges de `dev` distingue deux rouges :

| rouge | occurrences | état |
|---|---|---|
| `Tests · gateway · tranche 2/3` (cliquet `caller-keyed-door-sweep`) | 3 runs consécutifs (16:26 → 18:29) | **déjà corrigé** entre 18:29 et 20:10 |
| `Tests · shared` (délai d'attente) | la tête | **vivant** |

Le second était le seul rouge vivant du dépôt, et il bloque tout lot.

## Le défaut : un rouge qui ressemble à un défaut de sticker

```
FAIL __tests__/sticker-ref.vectors.test.ts
  > un point de code seul fait une clé si et seulement s'il est un emoji, sur tout l'Unicode
  TestTimeoutError: Test timed out in 5000ms.
```

**13 587 témoins verts sur 13 588, et aucun défaut de sticker.** Deuxième
occurrence de ce rouge sur `dev` (la première au run 48856868778), sans qu'une
ligne de `packages/shared` ait changé entre les deux.

`packages/shared/vitest.config.ts` ne déclarait pas `testTimeout` : ses témoins
couraient sous le **défaut de vitest** — une valeur mesurée contre aucune suite
de ce dépôt. La passerelle, elle, choisit le sien depuis toujours
(`jest.setup.js:4`, `jest.setTimeout(10000)`).

## La mesure, et la correction que j'ai dû m'appliquer

Mon premier relevé citait « le témoin le plus lent coûte 2 164 ms au repos ». **Ce
chiffre venait du journal du run COMPLET : il portait déjà la contention qu'il
servait à mesurer.** Une mutation qui ne tombait pas me l'a appris — budget
resserré à 1 000 ms, ce témoin VERT quand même. Isolé, il coûte **185 ms**.

| témoin | isolé | en suite | facteur |
|---|---|---|---|
| `sticker-catalogue.test.ts` | **185 ms** | **2 164 ms** | **11,7×** |
| `ci/socket-event-emitter-gate.test.ts` | 1 232 ms | 1 391 ms | 1,1× |
| `glory-frames-generated.test.ts` | 589 ms | 724 ms | 1,2× |

**Le facteur n'est ni uniforme ni prévisible** : il dépend de ce qui tourne en
même temps, donc il se tire au sort à chaque run, et un runner plus étroit tire
plus haut. C'est pourquoi la suite reste VERTE en local (541/541) pendant que la
CI tombe — et pourquoi la contention locale ne reproduit pas le rouge : huit
boucles CPU sur quatre cœurs rendent le témoin visé à 1 140 ms, plus vite que la
mesure au repos.

## Ce que la lecture a ajouté à l'issue

**1. La classe était déjà nommée — et soldée site par site.** Le commentaire de
`__tests__/vectors/behaviour-matrix.test.ts:467` la décrit mot pour mot (cycle
61 bis, « piste n°3, restée ouverte quatre cycles ») et la qualifie de « bombe à
retardement pour tout lot un peu large ». Relevé par AST : **14 blocs sur 9 522
déclarent un budget** ; les 9 508 autres héritent.

**2. La démonstration est arrivée pendant le lot.** Une autre session a soldé le
**quatorzième site le même jour** (#23416, sur le témoin tombé, fusionné en
`319fd552b` — que ce lot contient). Deux remèdes au même défaut, le même jour,
l'un sur le SITE et l'autre sur la CLASSE. Rien de plus net pour dire qu'un site
soldé ne ferme rien.

**3. Le site de la DÉCISION n'est pas le fichier de configuration.** La
passerelle choisit dans son amorçage, pas dans sa configuration. Un cliquet qui
ne lirait que les configurations l'accuserait à tort — il résout l'EFFECTIF.

**4. Un second projet héritait sans le savoir.** `services/agent` (53 suites,
512 témoins, job CI `zone: toujours`) n'a ni `testTimeout` ni amorçage. Son
témoin le plus lent fait 439 ms : il n'était pas en danger, son budget n'était
simplement pas choisi.

**5. On ne borne pas le balayage.** Sa preuve porte « sur tout l'Unicode » :
1 114 112 appels au lecteur de clé. Le borner échangerait une preuve contre un
échantillon — et #23416 l'a mesuré de son côté : la boucle sans tableau
intermédiaire ne gagne que 13 %.

## La forme : un cliquet, parce qu'une énumération ne se ferme pas

| projet | budget | où il se décide |
|---|---|---|
| `packages/shared` (vitest, 541 fichiers) | **30 000 ms** (neuf) | `vitest.config.ts` |
| `services/agent` (jest, 53 suites) | **10 000 ms** (neuf) | `jest.config.json` |
| `services/gateway` (jest, 3 461 suites) | 10 000 ms | `jest.setup.js:4` (inchangé) |
| `services/gateway` · status-tests | 30 000 ms | `jest.config.status-tests.json` (inchangé) |

30 s = **21,6×** le témoin non déclaré le plus lent (1 391 ms en suite) — le
raisonnement déjà ratifié pour `behaviour-matrix` (60 s pour 4,2 s). Le cliquet
(`__tests__/ci/witness-budget-chosen-gate.test.ts`, 139 lignes, **5 ms**) découvre
les projets au lieu de les énumérer, et borne sa lecture à la racine et aux
répertoires de projet : **un cliquet qui parcourt tout le dépôt en synchrone est
précisément le témoin coûteux que ce lot existe pour nommer.**

## Preuve, rejouée sur l'arbre FUSIONNÉ

Préconditions rejouées après la fusion de `dev` : `prisma generate --generator
client` puis `bun run build` dans `packages/shared`.

| gate | résultat |
|---|---|
| `witness-budget-chosen-gate.test.ts` (neuf) | **2 pass**, 5 ms ; **RED d'abord**, nommant `packages/shared/vitest.config.ts` et `services/agent/jest.config.json` |
| suite `packages/shared` | **541/541 fichiers, 13 590/13 590 témoins verts, 64,4 s** |
| suite `services/agent` | **53/53 suites, 512/512 témoins verts, 18,5 s** |
| `tsc --noEmit` (shared) | vert |
| budget de lignes | cliquet neuf : 139 |

### Les trois mutations, chacune prouvée ROUGE

| mutation | ce qui tombe |
|---|---|
| `testTimeout` retiré de `vitest.config.ts` | le cliquet, nommant `packages/shared/vitest.config.ts` |
| `jest.setTimeout` retiré de l'amorçage de la passerelle | le cliquet, nommant **les deux** configurations de la passerelle — le crédit est bien rendu à l'amorçage |
| le relevé ne découvre plus aucun projet | le **premier** témoin (« un relevé vide verdirait pour rien ») |

### Ce que la quatrième mutation a APPRIS au lieu de prouver

Budget resserré à 1 000 ms sur le témoin que je croyais le plus lent
(`sticker-catalogue`) : **vert quand même**. C'est ce qui a révélé que ma mesure
venait du journal de la suite, pas d'un run isolé (voir ci-dessus). La preuve
« la configuration atteint bien un témoin non déclaré » a dû être refaite sur le
bon sujet.

## Trois suivis, chacun une issue, aucune ligne dans un fichier

1. **`isolate: false`** (#23617) — vitest annonce la suite 15,8 à 17,5 s plus rapide.
   Change le partage d'état entre fichiers : lot à part, avec sa validation.
2. **`services/agent` fuit un worker** (#23618) — « A worker process has failed to exit
   gracefully » à chaque run, sur un arbre vert. Dimension 3 (mémoire).
3. **Le numéro de cycle est un espace de noms qui ne s'alloue pas** : ce journal
   est né « cycle 274 » et deux sessions ont écrit ce numéro le même jour
   (`cycle274-23416`, le mien). Renommé en 275 ; le dépôt porte déjà deux
   `cycle269`. C'est la classe #5102 (« un identifiant qui ne s'alloue pas ne
   collisionne pas »).
