# Aucun hôte ne rogne un badge poussé hors d'un contour (#20532, jumelle iOS `1fdf5f3103d`)

**Contexte.** Le porteur veut les badges HORS de la décoration d'un avatar. La loi commune place chacun d'eux sur la diagonale de son coin, hors du rayon peint (décision `packages/MeeshySDK/decisions/2026-12-30-les-badges-d-un-avatar-se-posent-hors-de-sa-decoration-20532.md`). Ils débordent alors l'empreinte de l'avatar : le point de 5 à 9 dp selon la taille, l'humeur de 6 à 15 dp. Sur Android, un `clip`, une `Surface`, le verre du kit, une ombre à forme et `Modifier.alpha` découpent ce qui dépasse.

**Décision.**
- **L'hôte donne le contour, jamais un décalage.** `AvatarBadgeLayer(outerRadius = avatarPaintedRadius(...))` place tout ; l'avatar du profil le passe désormais comme les autres.
- **L'hôte ne découpe pas une rangée qui porte un avatar.** Pied de bulle, puce du focus, en-tête de la Rivière, cellules du rail de la carte : le fond garde sa forme (`background(couleur, forme)`), l'onde de toucher est ronde et non bornée, ou suit la rangée. L'en-tête focal garde sa découpe : sa rangée de 34 dp laisse 6 dp autour d'un avatar de 22, où rien ne déborde davantage.
- **Un verre se pose derrière.** Le rail de la carte et sa poignée posent `MeeshyGlass` en fond (`matchParentSize`), leur contenu par-dessus.
- **Une estompe passe par `Modifier.avatarFade`.** Même opacité, calque agrandi : la place chez l'hôte ne change pas.
- **Une épingle a une place non découpée**, `MeeshyMapPin(dress = …)`. L'avatar complet y tient au diamètre du disque sans son liseré (42 dp, 50 choisie) au lieu de 50 rognés à 42. Le mouvement passe en haut côté fin, au point de 👀, comme sur iPhone : le bas côté fin est au point de présence.
- **Un hôte serré réserve `avatarDecoratedSpill(contour, taille)`** : sous l'avatar du profil, sous l'épingle (âge de la position), dans le verre d'une suggestion. Nul sans contour : rien ne bouge.

**L'anneau de story ne déplace aucun badge.** La loi le dit : ce n'est pas une décoration, le point et l'humeur se posent sur son cercle.

**Écarté.** Réduire l'avatar ou ses badges pour les faire tenir : leurs tailles sont la loi. Un `zIndex` : il ne lève aucune découpe.

**Preuve.** `AvatarAdornmentsVectorsTest`, `AvatarBadgeLayoutTest`, `PresenceStyleTest`, garde de source `AvatarBadgesAboveDecorationSourceGuardTest` (`:core:model`) ; `AvatarBadgesClearOfHostsTest`, `ProfileAvatarBadgesTest` (`:sdk-ui`) ; `AvatarBadgesClearOfHostsTest` (`:feature:contacts`) ; `RiverIdentityBadgesTest` (`:feature:chat`).
