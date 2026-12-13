## Le dossier des films de stickers a un plafond : le moins récemment vu sort d'abord, favoris et récents jamais (#23108)

Décision prise par la session, à infirmer par le porteur. Elle applique sa
direction du 2026-12-09 (un noyau embarqué, le reste téléchargé à la vue et
gardé en cache) à la moitié « cache » de #23103.

### Contexte

Sur iOS, un sticker du catalogue se dessine par son film (`.lottie`). Les films
vus se gardaient dans `Caches/meeshy-sticker-films` et ceux des packs de
créateurs dans `Caches/meeshy-sticker-pack-films`, sans plafond propre : le
premier dossier ne perdait que les films que l'index n'annonce plus, le second
ne perdait jamais rien. Mesuré le 2026-12-09 (#23103) : environ 3 000 films par
lecteur, à peu près 26 Mo, et le catalogue grandit.

### Décision

- **Une loi, pure : `StickerFilmCeiling`.** Sous le plafond, rien ne sort.
  Au-delà, les films sortent du moins récemment vu au plus récent, jusqu'à
  repasser sous un cran (les neuf dixièmes du plafond par défaut), pour qu'un
  film de plus ne déclenche pas une sortie à chaque écriture. Un film épinglé ne
  sort jamais, même seul au-dessus du plafond. À date égale, le nom départage.
- **Deux plafonds** : 40 Mo pour les films du catalogue (`StickerFilmStore.ceiling`),
  10 Mo pour ceux des créateurs (`StickerPackFilmStore.ceiling`). 50 Mo en tout,
  l'ordre de grandeur de #23103.
- **La dernière vue est la date du fichier.** `StickerFilmLedger` relit le
  dossier une fois par lancement (taille et date de modification), compte chaque
  vue en mémoire, et n'avance la date sur le disque qu'une fois par heure : une
  bulle qui repasse à l'écran n'écrit rien. Aucun journal à part : rien à
  migrer, rien à corrompre.
- **L'hôte dit ce qu'il épingle, au moment de la sortie** (`StickerFilmPinning`,
  demandé seulement quand le dossier dépasse). Le magasin ne sait pas ce que
  quelqu'un aime (pureté du SDK) : l'application répond par les favoris et les
  récents du compte (`StickerFilmPins`, côté app, installé au lancement).
  **Tant que l'hôte n'a rien dit, rien ne sort** : un favori ne se perd pas à
  une course au lancement.
- **Une sortie n'ôte que la copie.** Un film sorti se retélécharge à la vue
  suivante, comme un film jamais vu. Ne sortent jamais le film qu'on vient
  d'écrire ni ceux qu'un téléchargement écrit en ce moment.
- Les films de créateurs n'ont pas d'épingles : aucun favori ni récent ne les
  désigne aujourd'hui.

### Conséquences

- Les deux dossiers ne dépassent plus leur plafond que du poids des épinglés
  (cinquante récents au plus, et les favoris : estimé à quelques centaines de
  Ko, non mesuré).
- Le plafond du catalogue ne mord pas encore : un lecteur qui a tout vu garde à
  peu près 26 Mo. Il borne la croissance du catalogue, pas l'usage d'aujourd'hui.
- Un fichier que le système a repris reste inscrit au registre jusqu'à sa
  sortie ou sa réécriture : le dossier paraît alors plus lourd qu'il n'est,
  jamais plus léger.
- La précision de l'ordre entre deux lancements est d'une heure.
- La première vue d'un lancement relit le dossier (une lecture de répertoire,
  hors du fil principal) : estimée à quelques dizaines de millisecondes pour
  3 000 films, non mesurée sur appareil.
- Non vérifié sur appareil (#23063). Le noyau embarqué, qui garde l'onglet plein
  après une purge du système, reste à #23103 et attend la liste de #23101.
