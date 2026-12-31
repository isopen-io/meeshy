## Ce que porte un avatar se projette de la loi générée `AvatarAdornments` (#22622)

### Contexte

Chaque badge d'avatar gardait sa cote : le point de présence tenait ses ratios dans
`PresenceStyle`, la pastille de cercle les siens dans `AvatarCircleBadge`, la
batterie une table par taille d'avatar, l'orbite « en écoute » son propre débord
d'anneau de story, le point d'une épingle de carte une cote fixe, l'export de
story deux fractions de sa boîte. Le même avatar portait donc des badges de
proportions différentes selon l'écran, et aucun des trois clients ne tombait
d'accord avec les deux autres.

La loi vit désormais dans `packages/shared/utils/avatar-adornments.ts`, et son
miroir Swift `Sources/MeeshySDK/Appearance/AvatarAdornments.swift` est GÉNÉRÉ
(#22621) : il ne s'édite pas, il se régénère.

### Décision

- **Une seule projection en points : `AvatarBadgeLayout`**
  (`Sources/MeeshyUI/Primitives/AvatarBadgeLayout.swift`). Elle prend l'EMPREINTE
  de l'avatar, la taille que l'hôte demande, et rend la taille et l'ancre de
  chaque badge : liseré, point de présence et point « ici », humeur, pastille de
  cercle, batterie, glyphe d'état, orbite. `AvatarContext.badgeLayout` la donne
  pour un contexte. Aucun composant ne garde de ratio ni de cote à lui.
- **Une seule pose.** `avatarBadge(centeredAt:footprint:)` centre un badge sur un
  point de l'empreinte, `avatarBadge(in:of:)` le pose dans un coin avec le débord
  de la loi. Le miroir RTL se fait là, une fois.
- **(REMPLACÉ le 2026-12-30 par #20532 : les badges se posent hors de la décoration.)**
  **Les badges sont une couche AU-DESSUS de la décoration.** Un anneau de story,
  un contour ou un cadre illustré ne changent ni leur taille ni leur place. Seule
  l'orbite s'écarte de ce que la décoration peint : elle reçoit `outerRadius`
  (`AvatarBadgeLayout.decoratedOuterRadius`, `MeeshyAvatar.paintedOuterRadius`).
- **Ce qui ne se dessine pas se DIT.** Sous les seuils de la loi (pastille de
  cercle 28, batterie et glyphe d'état 36, orbite 40), le badge n'est pas peint
  mais reste monté pour VoiceOver (`AvatarUndrawnBadge`).
- **Hors d'un avatar, le plafond.** Une carte de détail qui montre une batterie
  ou un téléphone injoignable lit `AvatarBadgeLayout.legend`, la plus petite
  empreinte où chaque badge borné a atteint sa taille maximale.
- **iOS garde sa répartition des coins.** La batterie est en haut côté début, le
  téléphone injoignable en bas côté début, l'inactivité en haut côté fin, l'appel
  et la chute en bas côté fin. La loi donne les tailles et le débord ; les quatre
  coins en sont le miroir (`AvatarBadgeCorner`).
- **Tenu par construction.** `AvatarBadgeLawSourceGuardTests`
  (`Tests/MeeshySDKTests/Guards`) lit `Sources/MeeshyUI` et `apps/ios/Meeshy`,
  DÉRIVE par motif les fichiers qui posent un avatar ou dessinent un badge, et
  rougit sur une taille multipliée par un littéral décimal, une taille en dur
  dans un fichier de badge, la couleur de présence lue hors de l'atome, un
  symbole retiré qui revient, ou une cote nommée dans le rail de stories. Chaque
  exemption est une ligne nommée avec sa raison ; une exemption morte rougit.

### Conséquences

- Changer une taille ou une ancre, c'est changer la loi TS puis régénérer les
  miroirs. Les trois clients bougent ensemble.
- Un fichier neuf qui pose un badge entre dans la garde sans y être inscrit.
- La garde lit du texte : un ratio rangé dans une constante nommée lui échappe.
  Le seul connu est `AvatarCircleBadge.touchRatio`, qui règle la cible tactile de
  la pastille de cercle et non son dessin.
- La pastille d'écoute de la fiche de profil (`ProfileListeningLive`, seuil 64)
  est une autre forme que l'orbite. Elle reste hors de la loi.
