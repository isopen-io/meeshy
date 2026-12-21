## Sous `PR_CI_GEL`, un dispatch est le SEUL verdict — et chaque poussée qui le suit le détruit

**Date** : 2026-12-19 · **Lot** : #24770 · **Mesuré** : 4 runs mis en file, 3 jetés, 3 croix rouges sur une PR saine.

### Ce qui s'est passé

La CI des PR de ce dépôt est gelée (`vars.PR_CI_GEL`), donc `CI / skipped` n'est
pas un verdict et la preuve d'une branche passe par un `workflow_dispatch` sur sa
tête. Le dépôt le sait et l'écrit en quatre endroits.

Ce qu'aucun de ces quatre endroits ne dit : **le groupe de concurrence
`ci-${{ github.ref }}` porte `cancel-in-progress` hors de `dev` et `main`.** Une
poussée postérieure au dispatch évince donc le run — et `Verdict CI`, l'agrégateur
de fin de chaîne, rend `failure` quand son run est annulé.

J'ai dispatché, puis poussé quatre correctifs réels (trois sites qui perdaient
leur ligne de journal, un journal en double, une fusion de `dev`), en
redispatchant à chaque fois. Résultat :

| runs | jobs allés au bout | croix rouges laissées sur la PR |
|---|---|---|
| 4 mis en file, 3 annulés | **zéro** dans les trois | **3** |

Les trois rouges ne nommaient aucun test. Ils disaient exactement ce que dit un
run dont rien n'a commencé.

### La leçon

> **Quand la CI des PR est gelée, un dispatch n'est pas une commodité qu'on
> relance : c'est le seul verdict qui existe, et il est DESTRUCTIBLE par la
> poussée suivante.** L'ordre n'est donc pas « dispatcher puis finir le lot »
> mais **« arrêter l'arbre, rejouer les gardes localement sur l'arbre final,
> dispatcher une fois »**.

Le signe qu'on est en train de le payer : on se surprend à dispatcher une
deuxième fois. À ce moment, la bonne question n'est pas « quel SHA tester ? »
mais **« qu'est-ce qui, dans mon lot, n'est pas encore arrêté ? »**.

### Corollaire sur le COÛT, qui décide du remède

Annuler un run jeune ne coûte presque rien ; annuler un run de quarante minutes
coûte quarante minutes de runner et retarde la fusion d'autant. Quand on
découvre, dispatch lancé, qu'il reste une chose à écrire, le coût du remède
dépend donc de l'ÂGE du run, pas de la taille du changement : une addition d'un
fichier vaut mieux d'être poussée tout de suite, pendant que le run est encore en
file, que gardée pour « après le vert » — où elle exigera un second verdict
complet.

### Et un rouge de cette forme se dit UNE fois sur la PR

Trois croix rouges sur une PR saine, ce n'est pas un détail d'hygiène : la
personne qui l'ouvre lit « rouge ». Le remède n'est pas de les cacher mais de
dire, en un commentaire, ce que chaque run a RÉELLEMENT fait — *17 jobs
`cancelled` plus l'agrégateur* se vérifie en une commande — et de nommer la
cause quand elle est à soi.
