# Vecteurs des jauges d'un Instant (#23532)

`sticker-gauge.vectors.json` fixe la loi de `packages/shared/types/sticker-gauge.ts` pour ses deux lecteurs :
`__tests__/sticker-gauge.vectors.test.ts` (TypeScript) et `StickerGaugeVectorTests` (MeeshySDK, Swift).

- `values` : le nombre qu'un texte dit selon la lecture de la jauge (pourcentage, nombre, fraction, durée en
  minutes, heure en minutes depuis minuit, distance en kilomètres), chiffres arabes-indiens, signe moins
  typographique et espaces insécables compris ;
- `fractions` : la fraction peinte, bornes, échelle logarithmique, retournement, plancher et plafond ;
- `shapes` : les pièces posées à une fraction (arc, barre, aiguille, bouton au bout de sa pièce, bandes de
  peinture).

Chaque attendu est calculé à part, d'après la loi décrite, jamais en exécutant le code TypeScript. Les jauges
des manifestes (lecture indulgente, au plus deux, une zone de l'item) sont dans
`fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json`.
