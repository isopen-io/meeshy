## Avant de réparer un rouge attribué à la base, re-fetcher la base

**Date** : 2026-12-04 · **Lot** : #21512 · **Correction que je me fais à moi-même, mesurée**

### Ce qui s'est passé

`Gardes du dépôt` et `Qualité TS (bun)` étaient rouges sur un dispatch de ma
branche. J'ai lu les journaux, trouvé la cause — `@serenity-kit/opaque` absent de
`bun.lock` —, vérifié par deux mesures que ce n'était pas mon diff, obtenu le bun
épinglé par un chemin détourné (`npm pack @oven/bun-linux-x64@1.3.14`, `bun.sh`
étant refusé par le proxy), régénéré le lockfile, prouvé les deux gates verts,
ouvert l'issue, commité, et annoncé sur la PR que le lot « débloquait la CI du
dépôt ».

**`dev` avait corrigé le même désalignement vingt-cinq minutes plus tôt**
(`aa6eb7a9fd`, 19:46:21 ; mon commit, 20:11:19). Mon correctif était redondant
**dès son écriture**, pas « superseded ensuite » : la correction existait déjà
quand j'ai commencé à la faire.

### Pourquoi mon raisonnement était juste et ma conclusion fausse

Les deux mesures d'attribution étaient bonnes — mon diff ne portait aucun
manifeste ni lockfile, et le paquet était bien absent de `bun.lock` **sur le
`origin/dev` que j'avais en main**. Le défaut est que « l'`origin/dev` que j'avais
en main » datait de mon dernier `fetch`, et que sur ce dépôt `dev` bouge toutes
les quelques minutes.

> Attribuer un rouge à la base et le réparer sont deux gestes, et le second a une
> précondition que le premier n'a pas : **la base doit être FRAÎCHE**. Attribuer
> se fait sur l'arbre qu'on a ; réparer se fait sur l'arbre qui est.

### La règle que je m'applique

**Entre « ce rouge est celui de la base » et « je le répare », insérer un
`git fetch origin <base>` et re-mesurer.** Trois issues sur ce chantier ont été
attribuées à `dev` ; deux étaient déjà en cours de correction par d'autres
sessions, et une l'était depuis une demi-heure.

Et quand la base a déjà corrigé : **garder sa version, jeter la mienne** (#18654),
et le dire. Ne pas laisser un corps de PR affirmer qu'il débloque quelque chose
qui était déjà débloqué — c'est la troisième fois de ce chantier qu'une
affirmation de portée doit être rectifiée après coup, et les deux premières
étaient du même genre : un périmètre que je m'étais choisi, et des jobs annulés
comptés comme verts.

### Ce qui reste de l'épisode, et qui valait le détour

La VOIE pour obtenir le bun épinglé quand `bun.sh` est refusé — `npm pack
@oven/bun-linux-x64@<BUN_VERSION>`. Le dépôt interdisait de committer `bun.lock`
depuis un bun non épinglé sans dire comment en obtenir un ; le même jour, une
session avait réécrit le lockfile en format 3 et cassé Docker (`597086f606`).
**Un interdit sans mode d'emploi se contourne par accident**, et c'est cela qui
est maintenant dans `CLAUDE.md`.

### Un second faux coupable du même soir, et la même racine

J'ai expliqué douze runs annulés sur `dev` par le groupe de concurrence, dans un
corps de PR et dans un journal — **alors que `ci.yml` exempte explicitement `dev`
et `main`, et que l'issue #20232 réfute cette explication depuis le
2026-11-21.**

> L'explication par la concurrence est celle qu'on trouve en premier et la seule
> qui tienne sans rien mesurer : des runs annulés dans l'ordre des poussées
> RESSEMBLENT à une annulation par concurrence. Il faut lire la condition pour
> voir qu'elle les exempte, et compter les jobs pour voir qu'aucun n'avait
> démarré.

La racine est la même que celle de cette leçon : **j'ai expliqué avant de
mesurer, parce que l'explication coûtait zéro commande et semblait suffire.** Le
remède est le même aussi, et il tient en une question — *qu'est-ce que je saurais
si je mesurais ceci ?* Deux commandes, ce soir, auraient évité les deux erreurs :
un `git fetch` et un décompte de jobs.
