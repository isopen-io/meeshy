## Un correctif INCIDENT se réserve comme un lot — et c'est celui qui collisionne le plus (cycle 282, #23668 ↔ #23663)

**Date** : 2026-12-13 · **Issues** : #23668 (doublon), #23663 (livré) · **Cycle** : 282

### Le fait

En livrant #23598, la suite `Tests · shared` de ma PR est tombée. Confrontée à la
base, elle était **déjà rouge sur `dev`** : une entrée manquait aux filtres de
`sdk-tests.yml`. J'ai ouvert #23668, écrit le correctif, poussé.

Une autre session faisait exactement la même chose au même moment, sous **#23663**
(PR #23664, puis `7cbecd2cc` qui l'a consolidé en glob). À la fusion de `dev`, les
deux correctifs étaient là — **sémantiquement identiques**, même glob, mêmes deux
filtres.

### Ce que j'ai sauté, et la raison exacte

J'ai joué `scripts/ci/lot-libre.mjs` consciencieusement pour **#23598, #23599 et
#23600** avant d'écrire la première ligne. Pour #23668, **non**.

La raison n'est pas l'oubli : c'est que je venais d'**ouvrir l'issue moi-même**
quelques minutes plus tôt. « Ce lot est-il déjà pris ? » ne ressemblait pas à une
question — une issue que je crée à l'instant ne peut pas être réclamée par une PR
ouverte, et `lot-libre` aurait effectivement répondu LIBRE sur son numéro.

> La règle que j'appliquais était **« on vérifie la réservation des lots qu'on est
> venu faire »**. La bonne est **« on la vérifie de tout ce qu'on va ÉCRIRE »**.
> Un correctif trouvé en chemin n'a pas de numéro d'issue préexistant à
> interroger — il a des CHEMINS, et c'est par eux qu'il se réserve :
> `node scripts/ci/lot-libre.mjs <issue> --chemins <a> <b>`, la forme que la
> doctrine prévoit précisément pour ce cas.

### Pourquoi cette classe de lot est la PIRE

Un correctif incident qui répare **un rouge de `dev`** a la probabilité de
collision la plus haute du dépôt, pour une raison structurelle :

- `dev` rouge est un signal **PUBLIC et SIMULTANÉ** — `scripts/ci/dev-verte.mjs`
  le rend à toute session qui le lance, et le protocole de démarrage le fait
  lancer ;
- il est **petit et évident**, donc personne ne le planifie : chacun le corrige
  en passant ;
- et il **bloque** celui qui le trouve, donc chacun le corrige TOUT DE SUITE.

Trois propriétés qui, ensemble, font converger plusieurs sessions sur le même
fichier dans la même minute. **C'est exactement la classe de lot où j'ai sauté le
relevé**, et ce n'est pas un hasard : c'est celle où il ne ressemble pas à une
étape, parce qu'on ne se vit pas comme « démarrant un lot ».

C'est la leçon #22200 d'un cran plus haut. Elle disait : *une étape sautée est
indiscernable d'une étape propre, donc ce qui est écrit comme commande se joue.*
Celle-ci ajoute : **une commande ne se joue que si l'on se reconnaît dans la
situation qu'elle garde.** « Avant d'écrire la première ligne d'une feature » ne
m'a pas décrit, parce que je ne faisais pas une feature — je débloquais ma propre
PR.

### Et un auto-merge PROPRE peut rendre un fichier FAUX

`git merge` n'a signalé **aucun conflit**. Il a gardé les deux versions, soit un
glob **dupliqué** dans chacun des deux filtres — 4 entrées pour 2 règles.

La duplication ne cassait rien ici (un filtre de chemins est idempotent, et le
garde `sdk-tests-shared-inputs` ne compte pas les doublons). **Rien ne le
garantissait**, et c'est le point : la vérification ne pouvait pas être « le merge
est-il passé ? ».

> Après une fusion où un fichier a été touché des DEUX côtés, la question n'est
> pas « y a-t-il eu conflit ? » mais **« à quoi ressemble maintenant la règle que
> ce fichier porte ? »** — et elle se répond en relisant le fichier, pas le
> rapport de merge. Le discriminant qui tranche vite :
> `git diff origin/dev -- <fichier>` — vide veut dire « j'ai cédé entièrement »,
> ce qui est la bonne issue quand la correction de `dev` est déjà juste.

### La règle de résolution, qui ne se négocie pas

La directive de fusion (#18654) la donne : **« là où les deux côtés ont touché le
même endroit, la correction DÉJÀ SUR `dev` se garde et le lot s'y adapte. »**

Elle est plus forte que le corollaire d'asymétrie de #5243 (« celui qui n'a rien
écrit cède »), qui ne tranche pas quand les deux ont écrit. Ici le tie-break est
l'ANTÉRIORITÉ SUR `dev`, pas l'antériorité d'écriture — et c'est la bonne, parce
qu'elle est la seule que les deux sessions peuvent LIRE au même endroit.
