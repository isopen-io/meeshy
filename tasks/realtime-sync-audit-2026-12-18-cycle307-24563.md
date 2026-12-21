## Cycle 307 — une cible de 44 se mesure sur la boîte RENDUE, au repos (#24563)

**Date** : 2026-12-18 · **Branche** : `claude/exciting-planck-vdpv2k` ·
**Issue** : #24563 · **Lot précédent de la routine** : #24558 (cycle 306 bis)

**D'où vient le lot.** Il n'a pas été cherché : le cycle 306 bis l'a DÉPOSÉ. Deux
sessions avaient corrigé #24558 en parallèle, la résolution de fusion a gardé la
correction de `dev` (`5d0f6682d`), et l'auteur de la branche a écrit l'écart
plutôt que de le laisser se redécouvrir. #24563 est cette note, et ce cycle la
solde.

### La question, et pourquoi elle n'était pas tranchée

`check-communities.mjs` mesurait `getBoundingClientRect().height` sur une
pastille qui ENTRE en `pop` (`--layer-scale: 0.85`, #18318) : la boîte rendue est
la boîte TRANSFORMÉE, donc `44 × 0,85 = 37`, donc quatre invariants rompus sur
une cible qui EST à 44 au repos. Deux corrections possibles, et chacune règle le
défaut visé :

| mesure | une cible qui ENTRE | une cible DURABLEMENT réduite |
|---|---|---|
| boîte rendue, sans attendre | **rougit à tort** | rougit |
| `offsetHeight` (le choix de `dev`) | passe | **passe à tort** |
| boîte rendue, APRÈS `auRepos` | passe | rougit |

**La loi des 44 pt porte sur ce que le DOIGT atteint.** Un doigt ne touche pas
une boîte de mise en page : il touche des pixels. `transform: scale(.8)` posé en
CSS permanent fait d'une cible qui déclare 44 une cible de 35 à l'écran,
qu'`offsetHeight` continue de rapporter à 44 — et aucun témoin ne le dirait. La
troisième ligne est donc la seule qui pose la bonne question sans se tromper de
moment, et les deux moitiés existaient déjà dans le dépôt : `auRepos` (#18362,
élargi par #24558) et le rect. Il n'y avait qu'à les COMPOSER.

**Et c'est mesuré, dans un navigateur réel**, en posant la transformation
permanente que le critère de fin de l'issue demande :

| mesure, sur la MÊME pastille à `transform: scale(0.8)` | valeur | verdict |
|---|---|---|
| `offsetHeight` | **44** | passe — le défaut est blanchi |
| boîte rendue après `auRepos` | **35,2** | **rougit**, 4 couples sur 4 |

`35,2 = 44 × 0,8` exactement. Le gate sort 1, et son message NOMME la cause :
`["Retirer Bruno Laurent : 35 — réduite par une transformation",63]`.

### Ce que la composition doit porter, et qu'un gate oublie

Elle ne porte pas que l'attente. **La boîte rendue d'une cible qui déclare
exactement 44 FLAPPE sous le pixel** : `min-h-11` vaut 2,75 rem, et le rect rend
`44.000030517578125` en clair contre `43.999969482421875` en sombre, SUR LE MÊME
ARBRE (#18607). Un `>= 44` nu rougit une passe sur deux en accusant tantôt le
clair tantôt le sombre. `offsetHeight`, qui arrondit, n'a jamais eu ce défaut :
c'est le second prix du passage au rect, et il se paie une fois pour toutes dans
`TOLERANCE_SOUS_PIXEL`.

> **Un site unique ne vaut que par ce qu'il DISPENSE de se rappeler.** Trois
> choses décident si une cible de 44 est bien jugée — attendre le repos, mesurer
> la bonne boîte, absorber le bruit sous-pixel — et le dépôt les avait apprises
> SÉPARÉMENT, à trois dates, dans trois fichiers. Un gate qui n'en connaît que
> deux est vert à tort ou rouge à tort, sans qu'on sache lequel.

### Le verdict nomme la cause, parce qu'il le peut

Relever les DEUX boîtes ne coûte rien et change ce que le gate sait dire. Une
cible à 35 qui déclare 44 en mise en page n'est pas « trop courte » : elle est
RÉDUITE, par une transformation que son auteur a posée. Les deux défauts se
corrigent à des endroits différents — l'un dans la taille, l'autre dans le
`transform` —, donc le garde les distingue au lieu de rendre un nombre et de
laisser chercher.

Site : `apps/web/scripts/lib/reach-at-rest.mjs` — `TAP_FLOOR`,
`TOLERANCE_SOUS_PIXEL`, `classerCible` (pur, sans DOM, comme `classerAtteinte`
au-dessus), `ciblesAuRepos`, `resumeCibles`.

### L'inventaire que l'issue demandait — et ce qu'il a trouvé

| famille | compte | ce que ça vaut |
|---|---|---|
| mesure la boîte de MISE EN PAGE contre 44 | **1** (`check-communities.mjs:658`) | **soldé par ce lot** |
| mesure la boîte RENDUE **sans attendre le repos** | ~30 sites, 25 fichiers | latent : rouge à tort au hasard des passes |
| redéclare `const TAP_FLOOR = 44` | **19 fichiers**, plus `CIBLE_MIN = 44` (`check-join-first-screen.mjs:50`) | la règle n'a pas voyagé avec le nom |

Le site corrigé était donc le SEUL à mesurer la mauvaise boîte — mais la seconde
famille est bien plus large, et aucun gate du dépôt n'appelait `auRepos` par
lui-même avant ce lot (mesuré : `grep -rn 'auRepos' apps/web/scripts/` ne rendait
que la lib, le `auRepos` de `check-composer-band.mjs` étant une variable locale
homonyme). `ciblesAuRepos` en est le premier consommateur direct.

**La troisième ligne n'est pas une découverte de ce cycle** :
`lib/check-media-transport.mjs:140` l'écrit déjà — *« #18607 avait mesuré et
documenté exactement cela — dans UN fichier, et `TAP_FLOOR` est redéclaré par
chacun : la règle n'a pas voyagé avec le nom »* — et renvoie à **#21683**, qui
reste ouverte. Ce lot ne la double pas : il donne à cette issue le site qui lui
manquait pour être soldable, puisque `TAP_FLOOR` et sa tolérance sont désormais
importables.

### Preuve

| mesure | résultat |
|---|---|
| `bun test scripts/lib/reach-at-rest.test.ts` | **29 verts** (était 21 ; 8 témoins ajoutés) |
| mutation « le verdict mesure `offsetHeight` » | **4 rouges** |
| mutation « la tolérance sous-pixel retirée » | **3 rouges** |
| mutation « l'attente du repos retirée de `ciblesAuRepos` » | **1 rouge** (le témoin de couplage) |
| `node scripts/check-communities.mjs`, navigateur RÉEL | **VERT**, `[44,63]`, 4 couples thème × gabarit |
| mutation « `transform: scale(0.8)` permanent sur la pastille » | **ROUGE**, `35,2`, 4 couples, cause nommée |
| `bun run type-check` (`apps/web`) | **VERT** |
| `node scripts/ci/gates-transverses.mjs web` | **VERT** — 75 cliquets, 1 033 témoins |

Le témoin de couplage est la pièce qui manquait au cycle 306 bis et qui manquait
encore ici : `ciblesAuRepos` ne vaut que parce qu'elle attend AVANT de mesurer, et
rien n'empêchait cette attente de disparaître en silence. Elle est sous témoin.

**Dimensions.** **5** (facilité d'accès — la loi des 44 pt mesure enfin ce que le
doigt touche), **11** (maintenabilité — un site unique qui porte les trois règles
au lieu de dix-neuf copies d'un nombre), **13** (complétude — la cible
durablement transformée rejoint la classe).

**Ce qui reste**, et qui devient une issue plutôt qu'une ligne ici : la deuxième
famille du tableau (la boîte rendue mesurée sans attendre le repos), et #21683
qui tient déjà la troisième.

### Ce que la voie de parité a attrapé, et qui était bien de ce lot

Le premier verdict de CI a rendu **un** rouge imputable à ce lot, et il n'était
dans aucun des fichiers qu'il vient de corriger : le fichier de LEÇON lui-même.
`journal-one-file-per-entry-guard.test.ts` exige qu'une entrée de journal commence
par `## ` et ne porte **qu'un seul** titre hors bloc de code ; la leçon était
écrite avec un `# ` et trois sous-titres.

> **On écrit un document d'après la forme qu'on croit qu'il a, pas d'après son
> voisin.** La leçon de ce cycle dit qu'une règle ne voyage pas avec un nom — et
> elle a été rédigée en ignorant la règle de format de son propre dossier, qu'un
> `head -1` sur le fichier d'à côté aurait donnée. Le remède tient en une
> habitude : avant d'ajouter un fichier à un dossier qui en contient déjà
> cinquante, en lire un.

C'est aussi la démonstration de ce que la **voie de parité** sert à attraper : le
témoin qui a rougi est une suite de la PASSERELLE qui lit `tasks/`. Aucun gate du
web ne l'aurait vu, et la suite entière de `apps/web` était verte.

**Le reste du verdict est INHÉRITÉ, et c'est prouvé sur `dev` nu** : `Qualité TS`
rougit sur `check-test-singleton-restoration` (trois écritures de magasin non
rendues dans `src/components/call-screen.test.tsx`, lignes 292 / 897 / 901), avec
un exit 1 **identique** sur un export de `origin/dev` sans un octet de ce lot. Ce
rouge est suivi par **#24607** et corrigé par la **PR #24590**, qui écrit déjà ce
fichier — donc ce lot CÈDE, par le corollaire d'asymétrie : celui qui n'a rien
écrit cède. Conséquence à connaître : `test` et `build` déclarent
`needs: [quality, changes]`, donc ce rouge-là **saute** toute la matrice des
suites en aval, sur chaque branche du dépôt.

### CORRECTION (même jour) — le vert local ne venait PAS du clone shallow

**Ce paragraphe remplace une analyse FAUSSE, écrite plus tôt dans ce même rapport
et fusionnée dans `dev` par la PR #24636.** Elle affirmait que le clone shallow
d'un conteneur de session faisait rendre `null` à `readBase`, et que la moitié
« plafond » du gate des mots visibles ne s'exécutait donc pas. **C'est faux, et
cela se vérifie en une commande** :

```
$ git show origin/dev:apps/web/verbosity-socle.json   # dans un clone SHALLOW
{ "settings-confidentialite": { "total": 149, "firstScreen": 99 }, … }
```

`readBase` lit `git show origin/dev:<chemin>` — une lecture de REF, pas de
l'historique —, et un clone shallow la sert parfaitement. Le repli `--depth=1`
sous `CI !== 'true'` n'était même pas atteint. L'erreur a consisté à prendre une
cause plausible (le dépôt EST shallow, c'est mesuré) pour la cause réelle, sans
exécuter la lecture qu'elle prétendait impossible.

**La vraie cause, reproduite sur la fonction PURE, sans navigateur :**

| | arbre | base lue | verdict |
|---|---|---|---|
| ce que la CI a fait | `6deb998a8` → **145/99** | `origin/dev` **frais** → **149/99** | `« le budget d'avant l'épure (149/99) ne se réécrit pas »` — **le message EXACT de la CI** |
| ce que le local a fait | 145/99 | `origin/dev` **de mon fetch** → 145/99 | **vert** — l'arbre se compare à lui-même |

`31cb598e8` (#11507) a relevé le plafond de 145 à 149 **après** que cette branche
avait fusionné `dev`. La branche était donc EN RETARD sur ce fichier, et le gate
disait exactement cela.

> **Un cliquet qui compare à une RÉF VIVANTE rougit quand la branche est en
> retard — et il est vert en local pour la MÊME raison qu'il est rouge en CI.**
> En local, la base est ce que votre dernier `fetch` a ramené : une branche qui a
> fusionné `dev` il y a une heure se compare à ce `dev` d'il y a une heure, et
> tombe d'accord avec elle-même. La CI, elle, relit la base à l'instant du run.
> La directive #18654 — *fusionner `dev` dans sa branche avant de proposer une
> PR* — n'est pas de l'hygiène pour ce gate : c'est la **précondition de la
> mesure**, au même titre que `bun run build` dans `packages/shared`.

C'est la septième espèce de désaccord local/CI, et elle tombe du côté que le
`CLAUDE.md` racine appelle le pire des deux : **un rouge pose une question, un
vert n'en pose aucune.**

**Et la conclusion qui en découlait était fausse aussi.** Ce rapport et la PR
#24636 imputaient ce rouge à `dev` et le renvoyaient à **#21879**. Non : sur la
tête de `dev`, l'arbre et la base portent tous deux 149/99, donc le cliquet du
plafond **passe**. Le rouge était celui d'une branche en retard — le mien. #21879
reste ouverte sur SES propres dépassements, mesurés en novembre, qui sont une
autre affaire et se remesurent avant d'être cités (leçon 261).
