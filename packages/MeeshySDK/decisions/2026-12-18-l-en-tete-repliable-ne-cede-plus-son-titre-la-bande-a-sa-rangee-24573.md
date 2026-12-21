## 2026-12-18 : L'en-tête repliable ne cède plus son titre — la bande a sa rangée sous la barre, et un contenu remonté repose à 0 (#24573)

**Statut** : adoptée · **Issue** : #24573 · **Décision produit** : `apps/ios/decisions/2026-12-18-l-en-tete-chats-et-feed-reste-toujours-visible-le-rail-se-reduit-en-bande-24573.md`

### Contexte

`CollapsibleHeader` avait deux fentes d'accessoire. `accessory` rendait une rangée
permanente sous la barre (les sous-onglets de la découverte). `titleAccessory`,
ajoutée le 2026-08-13, ÉCHANGEAIT le titre contre la bande compacte de stories :
au défilement le titre s'effaçait (opacité, arbre d'accessibilité, geste) sur la
courbe qui faisait paraître la bande, et la barre grandissait de 44 à 60 pt pour
la loger.

La directive porteur du 2026-12-18 retourne cet échange : le titre et les boutons
restent visibles, c'est le rail de stories qui se réduit.

### Décision

- **Une seule fente, `accessory`, rendue sous la barre.** Elle sert les deux
  usages : une rangée permanente, ou une rangée qui porte elle-même sa hauteur
  révélée. `titleAccessory` est retirée, avec la courbe qui effaçait le titre
  (`inlineAccessoryReveal`), la hauteur de barre élargie
  (`accessoryCollapsedHeight`) et le dégagement de fin de piste
  (`accessoryTrailingClearance`).
- **La barre ne module rien sur la bande.** Le titre garde son opacité, son trait
  d'en-tête pour VoiceOver et son geste ; la barre repliée fait 44 pt.
- **Le catalogue nomme la bande.** `pinnedBandRevealStart` (78),
  `pinnedBandRevealEnd` (148), `pinnedBandHeight` (48),
  `pinnedBandReveal(scrollOffset:)`, et `pinnedChromeHeight` = barre repliée +
  bande (92). C'est la cote sous laquelle une ligne d'épinglage se pose.
- **Le chrome épinglé dépasse l'en-tête au repos (92 > 64), et c'est assumé.** Un
  hôte qui réserve cette cote en `safeAreaInset` remonte son contenu d'un
  `topPadding` négatif pour qu'il repose sous l'en-tête déployé.
  `MeeshyRefreshableScroll` le sert par une loi pure, `MeeshyScrollRestGeometry` :
  le repos d'un contenu remonté est rapporté à 0, et la remontée ne compte pas
  comme un tirage. Pour un `topPadding` nul ou positif, rien ne change.

### Alternatives écartées

- **Un `safeAreaInset` dont la hauteur suit la révélation.** La ligne d'épinglage
  bougerait pendant le geste qui la mesure ; risque de boucle et de saccade.
- **La bande entre le titre et les boutons.** Trois disques de 40 pt et un titre
  ne lui laissent pas de place sur un iPhone.
- **Garder la cote d'épinglage à 60 et laisser la bande recouvrir les en-têtes de
  section.** C'est le défaut corrigé le 2026-08-21.

### Conséquences

- Un écran qui posait la bande dans le titre la passe par `accessory:`.
- Gardes : `CollapsibleHeaderPinnedBandGuardTests` (la fente unique, le titre et
  les actions qui ne cèdent rien, le chrome épinglé), `CollapsibleHeaderRevealTests`
  (la courbe), `MeeshyScrollRestGeometryTests` (le repos d'un contenu remonté).
- La surface de verre de l'en-tête s'estompe sur sa moitié basse, quelle que soit
  sa hauteur. À 92 pt, la bande se tient donc dans la partie qui s'estompe. À
  juger sur appareil ; borner l'estompe à une longueur fixe est la piste si la
  bande manque de fond.
- Chemin iOS 16–17 (préférence de la sentinelle) : la loi garde le comportement
  d'avant pour le tirage. Il n'a pas été mesuré sur un appareil de cette tranche.
