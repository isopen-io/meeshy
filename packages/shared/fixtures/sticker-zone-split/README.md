# Vecteurs des morceaux d'une zone (#23531)

`sticker-zone-split.vectors.json` fixe la loi de `packages/shared/types/sticker-zone-pieces.ts` pour ses deux
lecteurs : `__tests__/sticker-zone-split.vectors.test.ts` (TypeScript) et `StickerZoneSplitVectorTests`
(MeeshySDK, Swift).

- `read` : la répartition lue à côté d'une zone (`mots`, `parts`, `heure`), ou retirée : genre inconnu, moins de
  deux ou plus de trois morceaux, morceau hors de la boîte de la zone, plus étroit que 32 ou sur une coordonnée
  non entière, sous la plus petite taille de la zone ou au-dessus de 192, séparateur vide, blanc ou trop long,
  gabarit qui nomme autre chose que `{h}`, `{hh}`, `{mm}` ou qui laisse une accolade orpheline ;
- `texts` : les parts d'une valeur, une par morceau, dans l'ordre (coupe des mots au plus près des largeurs,
  coupe au séparateur, gabarits remplis des chiffres de l'heure, heures à 12 h comprises) ; `null` quand la
  valeur s'écrit entière dans la zone (aucune heure, trop peu de parts, valeur blanche) ;
- `written` : ce que la zone écrit, boîte par boîte, avec sa plus grande taille, ses lignes et son texte.

Chaque attendu est calculé à part, d'après la loi décrite, jamais en exécutant le code TypeScript. La lecture
indulgente d'un manifeste (des morceaux illisibles se retirent sans refuser la zone ni le manifeste) est dans
`fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json`.
