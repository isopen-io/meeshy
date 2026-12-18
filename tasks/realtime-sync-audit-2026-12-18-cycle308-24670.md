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

| largeur | champ AVANT | champ APRÈS | portes | rangée | verdict |
|---|---|---|---|---|---|
| **320 px** | **14 px** ✗ | **58 px** | 5 → 4 | 68 px | ✓ |
| 375 px | 69 px | **69 px** | 5 → 5 | 68 px | inchangé |
| 390 px | 84 px | **84 px** | 5 → 5 | 68 px | inchangé |

**Rien ne change sur aucun appareil courant** — les iPhone sont tous ≥ 375 px, et
le jumeau `ComposerOneLineLayout.swift`, qui n'a pas non plus de dimension de
largeur, ne rend donc le défaut sur aucun d'eux. Le web, à 320 px, le payait
seul : c'est pourquoi le correctif reste au web et ne crée pas de divergence de
miroir.

### Le premier correctif était faux, et c'est la CI qui l'a dit

La loi sait se délester — à `long` le micro part, **la baguette monte au-dessus
de `(+)`**, l'emoji devient le sticker de droite. Faire de la largeur une
seconde raison de monter d'un palier paraissait donc gratuit : aucun arrangement
nouveau, aucun vocabulaire nouveau. Les 29 témoins étaient verts, et le champ
passait de 14 à 102 px dans un navigateur réel.

**`check-thread-chrome` a rendu 110 px là où il en autorise 72.** Promouvoir la
baguette lui donne une COLONNE, et une colonne est une seconde rangée : la barre
ne tenait plus sur une ligne au repos (§ A). Le correctif réparait une loi en
cassant l'autre, en réutilisant un état parfaitement dessiné — simplement
dessiné pour une AUTRE cause.

> **Un ordre de délestage encode la raison pour laquelle il a été écrit.** Celui
> du texte peut monter une porte en colonne, parce qu'un texte long a déjà
> libéré la hauteur en faisant grandir le champ. La PLACE n'a pas cette
> contrepartie : elle doit soulager à hauteur CONSTANTE.

### Ce que le correctif retenu fait

Il soulage à hauteur constante, par des crans qui ne montent RIEN et que la
planche dessine déjà : **le micro quitte la barre** (ce que `long` fait), puis
**la fin du champ se vide** (ce que `veryLong` fait). À 320 px, un seul cran
suffit au repos — le micro part, et la porte emoji, le `@` et la photo restent
exactement où ils sont.

La place SOULAGE après que le texte a placé ; elle ne recharge jamais une ligne
que le texte a dépouillée. Et **le besoin se compte sur les portes réellement
POSÉES**, donc sur le jeu OFFERT : une conversation sans caméra ni mention garde
son micro à 320 px — sous témoin. Une largeur de `0` (pas encore mesurée) ne
soulage rien.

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
| `bun test src/lib/send/composer-one-line.test.ts` | **29 verts** (était 20 ; 9 témoins ajoutés) |
| mutation « la place ne soulage plus » | **3 rouges** |
| mutation « un soulagement monte la baguette » | **3 rouges** |
| mutation « le plancher du texte passe à 0 » | **2 rouges** |
| mutation « la place recharge la ligne » | **4 rouges** |
| `node scripts/check-thread-chrome.mjs` | **VERT** — le gate qui avait attrapé le premier correctif |
| `bun test src/components/composer*` | **308 verts**, 41 fichiers |
| `node scripts/ci/gates-transverses.mjs web` | **VERT** — 75 cliquets, 1 033 témoins |
| navigateur réel, 320 / 375 / 390 px, 2 adresses | champ **58 / 69 / 84 px** (≥ 44), rangée **68 px** (≤ 72), aucune colonne, porte emoji présente |

**Dimensions.** **5** (facilité d'accès — un champ de 14 px n'est pas une cible),
**7** (facilité d'usage — écrire un message est LE chemin nominal), **9**
(compatibilité — 320 px est sous garde depuis #8418), **13** (complétude — la loi
gagne la dimension qui lui manquait).

**Ce qui reste.** Le jumeau iOS n'a pas de dimension de largeur non plus. Aucun
iPhone ne descend sous 375 px, donc aucun défaut mesurable aujourd'hui ; la
dette se consigne ici et ne se solde pas par ce lot, qui ne touche pas iOS.
