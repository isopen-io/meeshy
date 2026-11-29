## 2026-11-29 — Une PR verte à sa tête se reprouve sur l'arbre fusionné avant de quitter le brouillon (#20878, #20927)

### Ce qui s'est passé

La PR #20878 (la bannière Android « immortaliser », #20755) avait ses trois preuves vertes à sa tête `00c35b500`. Cette
tête contenait `dev` `24a17f99b`. La boucle du Jeu l'a sortie du brouillon environ une heure et demie plus tard, sans
refusionner `dev`, qui avait pris 48 commits d'avance. Le guichet a fusionné la PR (`2572bab0c`). `android.yml` a
aussitôt rougi sur `dev`, et sur toute branche partie de `dev` après la fusion (#20922) :

- `SheetExitRatchetTest` : 19 `AnimatedVisibility(visible = x != null)` pour un plafond de 18 ;
- `ReduceMotionRatchetTest` : 104 mouvements dans des fichiers qui ne lisent pas la réduction, pour un plafond de 102.

Le lot n'ajoutait qu'une occurrence et deux mouvements. Les plafonds avaient été atteints entre-temps par d'autres lots
fusionnés dans `dev`. Aucun des deux arbres n'était rouge seul : seule leur réunion franchissait les plafonds.
Correctif : #20927 (`MeeshyAnimatedVisibility`, `meeshyEnter` / `meeshyExit`).

### Pourquoi

Un cliquet compte sur TOUT le dépôt. Il ne dit rien d'un diff, il dit quelque chose d'un arbre. Une preuve verte
à la tête d'une branche n'atteste que l'arbre de cette tête. Dès que `dev` bouge, l'arbre que la fusion va produire
est un autre arbre, que personne n'a mesuré.

### La règle

1. Juste avant de sortir une PR du brouillon, `git fetch origin dev` puis `git rev-list --count HEAD..origin/dev`.
   S'il y a du nouveau, fusionner `origin/dev` dans la branche, pousser et relancer les trois preuves. On ne sort la
   PR du brouillon qu'une fois ces preuves vertes, jamais sur celles d'avant la fusion.
2. Exception lisible : si `git diff --name-only HEAD...origin/dev` ne touche aucun répertoire que mesurent les
   cliquets de la plateforme du lot (`apps/android` pour SheetExit, ReduceMotion et les autres cliquets `:sdk-ui`),
   leurs compteurs ne bougent pas. Le dire alors dans le commentaire de livraison, avec le nombre de commits d'écart.
3. Un lot qui ajoute une occurrence d'un motif plafonné est fragile par construction. Le préférer au motif du kit
   (`MeeshyAnimatedVisibility`, `meeshyEnter`) dès l'écriture, plutôt que de compter sur la marge du plafond.
