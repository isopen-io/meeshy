## 2026-12-06 — Une classe utilitaire neuve se paie dans la première peinture, et `scrollWidth` ne voit pas un débord logé dans la marge (#22164)

### Ce qui s'est passé

Le lot #22164 resserrait quatre pièces communes des listes d'administration
pour qu'elles tiennent à 195 px. Deux erreurs, chacune attrapée par une mesure
et non par la relecture.

1. **Le premier vert était faux.** La recette mesurait `#contenu.scrollWidth -
   clientWidth`. La capture montrait pourtant la recherche et « Rôle » rognés au
   bord : ils débordaient de 8 à 20 px **dans la marge intérieure** de
   `#contenu`, que `scrollWidth` ne compte pas. La recette mesure désormais
   chaque élément de l'en-tête et de la liste contre la colonne du titre.
2. **Le correctif a fait rougir le budget de poids.** Il ajoutait cinq
   utilitaires que le dépôt n'employait nulle part (`basis-48`,
   `*:whitespace-normal`, `sm:p-8`, `sm:px-5`…). Tailwind les émet dans la
   feuille GLOBALE, chargée avant le premier pixel : 19,55 → 19,58 Ko, et la
   première peinture passait de 105,00 à 105,04 Ko pour un plafond de 105.
   Pourtant aucun écran d'administration n'est dans le socle.

### La règle

- Une géométrie se prouve contre la COLONNE où le contenu doit tenir, jamais par
  le seul défilement d'un ancêtre. Et la capture se regarde avant de croire un
  vert.
- Un utilitaire NEUF (classe absente du dépôt, variante de point de rupture
  comprise) coûte des octets à la première peinture, quel que soit l'écran qui
  l'emploie. Avant d'en ajouter un : `git grep -- '<classe>' origin/dev -- 'apps/web/src'`.
  S'il est absent, préférer un style en ligne (`flexBasis`, `padding: clamp(…)`)
  ou un utilitaire existant, puis rejouer `bun run build && node
  scripts/measure-weight.mjs` avant de pousser.
