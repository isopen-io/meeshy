## Les badges d'un avatar se posent hors de sa décoration (#20532)

### Contexte

La décision du 2026-12-07 (#22622) posait les badges AU-DESSUS de la décoration, à
une place qui ne dépendait pas du cadre. La décision du porteur du 2026-11-24
(#20532) dit l'inverse : un badge ne se pose jamais sur la décoration. La demande
du 2026-12-07 (#22621) ne portait que sur la TAILLE des badges ; le « au-dessus »
était un choix technique. La décision du porteur l'emporte.

### Décision

- **La taille ne bouge pas, la place si.** `AvatarAdornments` rend les mêmes tailles
  avec et sans cadre. Avec `outerRadius`, le rayon de ce que la décoration peint,
  chaque badge glisse sur la diagonale de SON coin jusqu'à être entier hors de ce
  cercle, au liseré près. L'orbite s'en écarte comme avant. Sans décoration, rien
  ne change ; l'anneau de story n'est pas une décoration.
- **L'hôte donne le contour, jamais un décalage.** `AvatarBadgeLayout.wearing(_:footprint:)`
  pour un contour servi, `decoratedOuterRadius(ring:footprint:)` pour un dessin
  résolu. Un overlay posé par l'app reçoit `outerRadius` et ne calcule rien.
- **La batterie n'est pas un disque.** Son fond est une capsule : elle s'écarte moins
  qu'un glyphe d'état. Son hôte le dit par `holding: .battery`.
- **Un hôte serré réserve `decoratedSpill`.** Le rail de stories garde la même réserve
  haute et basse pour toute la rangée dès qu'un cadre s'y montre, pour que les
  visages et les noms restent alignés. La bande épinglée passe de 48 à 54 pt.
- **Sang et Proche ont leur couleur.** `CircleLevelPaint` est la seule source : la
  goutte est rouge sang, la flamme va du jaune au rouge. L'indigo n'y revient pas.

### Conséquences

- La ligne « Les badges sont une couche AU-DESSUS de la décoration » de la décision du
  2026-12-07 ne s'applique plus. Le reste de cette décision tient.
- Un contour de pack chargé après coup écarte tout de suite les badges de
  `MeeshyAvatar` ; les couches posées par l'app suivent au rendu suivant.
