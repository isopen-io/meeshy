## Cycle 308 — `dev` était rouge deux fois, et la seconde rendait le champ de saisie inutilisable (#24647, #24607, #24670)

**Date** : 2026-12-18 · **Branche** : `claude/exciting-planck-frs343` ·
**Issues** : #24647, #24607 (soldées), #24670 (ouverte et soldée) ·
**Lot précédent de la routine** : #24563 (cycle 307)

**D'où vient le lot.** Du relevé d'entrée, pas d'une recherche : `node scripts/ci/dev-verte.mjs`
rend ROUGE, et nomme deux jobs. Le cycle 307 avait laissé le premier à la PR
#24590 par le corollaire d'asymétrie ; cette PR a fusionné, et le rouge a changé
de forme au lieu de disparaître.

### Le premier rouge — trois lots ont réparé le même défaut, la fusion a tout gardé

`#24607` (« le témoin de l'écran d'appel rend les singletons qu'il écrit ») a été
corrigé **trois fois** : `939a823c0c`, `570b80c07e`, `25c12eb70a`. La fusion
`fd3eb20b7` a gardé **deux fois** le bloc de capture et de rendu, et `tsc` rendait
six `TS2451` sur `apps/web/src/components/call-screen.test.tsx`.

**La conséquence passait loin du fichier.** `test` et `build` déclarent
`needs: [quality, changes]` : tant que « Qualité TS (bun) » est rouge, **toute la
matrice des suites saute, sur chaque branche du dépôt**. Un doublon de huit
lignes dans un fichier de témoins privait donc le dépôt entier de son verdict.

Le bloc gardé est celui du bord haut — la forme que le remède du cliquet donne
lui-même en exemple (`const avant` puis les hooks). Les deux copies étaient
sémantiquement identiques (un `const` de module s'évalue avant tout `beforeAll`),
donc le choix se fait sur la lisibilité, pas sur le comportement.

### Le second rouge — le champ où l'on écrit un message mesurait 14 px

`check-phone-frame.mjs` § 3 (#8418) exige qu'un champ visible fasse au moins
44 px de large. Sur `/c/c-salon-riviere` à **320 × 568**, le champ du composer en
mesurait **14**.

La cause tient en une phrase : **`linePlacement()` ne connaissait que le TEXTE,
jamais la LARGEUR.** Ses trois paliers se comptent en graphèmes ; au repos le
texte est vide, donc le palier est `short`, donc les cinq portes sont dans le
champ — micro, baguette, emoji, `@`, photo. Cinq fois 44 font 220 px dans une
capsule de 234.

C'est une régression du JOUR MÊME : `d79245e44` (13:17) a retiré la rangée
d'outils du haut et posé ses portes DANS le champ. La planche
(`docs/product/barre-de-saisie-une-ligne/README.md` § A) arrête cet ordre au
repos et ne dit rien de 320 px — son silence n'est pas une prescription, et la
loi des 44 pt est une dimension 5.

**Mesuré dans un Chromium réel, avant et après, aux quatre largeurs :**

| largeur | champ AVANT | portes | champ APRÈS | portes |
|---|---|---|---|---|
| **320 px** | **14 px** ✗ | 5 | **102 px** ✓ | 2 |
| 375 px | 69 px ✓ | 5 | **69 px** ✓ | 5 |
| 390 px | 84 px ✓ | 5 | **84 px** ✓ | 5 |
| 430 px | 124 px ✓ | 5 | **124 px** ✓ | 5 |

**Rien ne change sur aucun appareil courant** — les iPhone sont tous ≥ 375 px, et
le jumeau `ComposerOneLineLayout.swift`, qui n'a pas non plus de dimension de
largeur, ne rend donc le défaut sur aucun d'eux. Le web, à 320 px, le payait
seul : c'est pourquoi le correctif reste au web et ne crée pas de divergence de
miroir.

### Ce que le correctif NE fait pas

Il ne dessine aucune disposition nouvelle. La loi savait déjà se délester — à
`long` le micro part, la baguette monte au-dessus de `(+)`, l'emoji devient le
sticker de droite ; à `veryLong` le `@` monte à son tour. Il ne manquait qu'une
seconde RAISON de déclencher cet ordre. Le palier retenu est donc le plus haut
des deux, celui du texte et celui de la place
(`RANK[byWidth] > RANK[context.stage] ? byWidth : context.stage`) : la largeur
déleste, elle ne recharge jamais une ligne que le texte a dépouillée.

Et **le besoin se compte sur les portes OFFERTES**, jamais sur un littéral
« cinq portes » : la loi interroge le placement qu'elle POSERAIT à ce palier et
compte ses portes, se servant d'elle-même comme oracle. Une conversation sans
caméra ni mention tient au repos à 320 px — sous témoin.

Une largeur de `0` (pas encore mesurée) ne déleste rien : un délestage à tort
coûte une porte que la planche met au repos.

### La constante qui n'était gardée qu'à moitié

L'arithmétique repose sur `LINE_ROW_CHROME` — ce que la rangée prend autour de la
capsule (la porte `(+)` et deux `gap-2`, soit 60 px de boîte de contenu). Les
deux sens de sa dérive n'ont pas le même garde :

| dérive | effet | qui le voit |
|---|---|---|
| le coût GROSSIT | le champ rétrécit | `check-phone-frame.mjs` § 3 |
| le coût RÉTRÉCIT | la loi déleste **alors qu'il y avait la place** | **personne** — le champ reste au-dessus de son plancher, tout est vert |

Le second sens est le plus silencieux : l'utilisateur perd une porte au repos
sans que personne l'ait décidé. D'où le témoin ajouté à
`check-composer-band.mjs`, qui mesure le coût RENDU et l'épingle contre celui que
la loi suppose, lu dans la source de la loi.

### Preuve

| mesure | résultat |
|---|---|
| `npx tsc --noEmit -p .` (`apps/web`), avant | **2** — six `TS2451`, les seules erreurs de l'app |
| `npx tsc --noEmit -p .` (`apps/web`), après | **0** |
| `node scripts/check-test-singleton-restoration.mjs` | **0** — 45 fuites toutes au cliquet, 0 sur `ZERO_ABSOLU` |
| `bun test src/components/call-screen.test.tsx` | **95 verts** |
| `bun test src/lib/send/composer-one-line.test.ts` | **28 verts** (était 20 ; 8 témoins ajoutés) |
| mutation « la largeur ne déleste plus » | **3 rouges** |
| mutation « le plancher du texte passe à 0 » | **2 rouges** |
| mutation « la largeur fait DESCENDRE le palier » | **4 rouges** |
| `bun test src/components/composer*` | **308 verts**, 41 fichiers |
| `node scripts/ci/gates-transverses.mjs web` | **VERT** — 75 cliquets, 1 033 témoins |
| navigateur réel, 320 / 375 / 390 / 430 px | champ **102 / 69 / 84 / 124 px**, tous ≥ 44 |

**Dimensions.** **5** (facilité d'accès — un champ de 14 px n'est pas une cible),
**7** (facilité d'usage — écrire un message est LE chemin nominal), **9**
(compatibilité — 320 px est sous garde depuis #8418), **13** (complétude — la loi
gagne la dimension qui lui manquait).

**Ce qui reste.** Le jumeau iOS n'a pas de dimension de largeur non plus. Aucun
iPhone ne descend sous 375 px, donc aucun défaut mesurable aujourd'hui ; la
dette se consigne ici et ne se solde pas par ce lot, qui ne touche pas iOS.
