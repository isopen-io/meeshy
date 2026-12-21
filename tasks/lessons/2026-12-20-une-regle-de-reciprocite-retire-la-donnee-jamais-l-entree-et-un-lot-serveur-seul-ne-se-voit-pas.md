## 2026-12-20 — Une règle de réciprocité retire la DONNÉE, jamais l'ENTRÉE, et un lot serveur seul ne se voit pas

**Date** : 2026-12-20 · **Lots** : #25120, #25170, #25125 (milestone 379, mode
fantôme) · **Correction du porteur**, après la recette au simulateur du lot 1 :
« Qui a vu doit être affiché mais les compteurs ne doivent pas lui parvenir. […]
je ne vois pas le bloc fantôme qui active toutes les options. »

### Ce qui s'est passé

Le lot 1 était un lot SERVEUR : la passerelle cessait de servir les accusés des
autres à qui tait les siens. Il a été recetté au simulateur, et la recette a
montré deux choses que le porteur n'attendait pas.

1. **L'entrée « Qui a vu » avait perdu son contenu sans dire pourquoi.** La
   règle retirait les lignes ET les compteurs, et l'écran, privé de tout, ne
   distinguait plus « personne n'a vu » de « vous ne partagez pas vos accusés ».
   Le porteur voulait l'inverse : l'entrée reste, la fiche s'ouvre, elle dit la
   cause, et aucun compteur n'arrive.
2. **Les réglages n'existaient pas.** Le lot livrait la LOI ; l'interrupteur
   « Mode fantôme » et ses rangées relevaient de trois issues clientes
   (#25125, #25126, #25127) que le compte rendu citait sans dire, en clair,
   « vous ne verrez AUCUN réglage nouveau dans l'app ».

### La leçon

> **Une règle qui retire une donnée ne retire pas l'écran qui la montrait.**
> L'entrée reste à sa place et l'écran dit ce qui manque et pourquoi. Un écran
> vide sans cause se lit comme une panne, et une entrée disparue se lit comme
> une fonction supprimée.

> **Un compte rendu de lot serveur commence par ce que le porteur ne VERRA
> pas.** « Livré » veut dire, pour lui, visible dans l'app. Quand la moitié
> cliente est dans d'autres issues, la première phrase le dit, avec leurs
> numéros, avant toute preuve.

### Comment l'appliquer

- Devant une règle de visibilité, écrire la matrice **entrée / écran / lignes /
  compteurs** avant la première ligne de code, et la faire valider si une case
  n'est pas tranchée par l'issue.
- Un compteur est une donnée comme une autre : le masquer à zéro ou le servir
  « partiel » le fait mentir. Il ne part pas, et le client n'affiche rien à sa
  place.
- Avant une recette au simulateur d'un lot serveur, lister ce que la recette ne
  pourra pas montrer, et le dire au porteur en même temps que le résultat.
