## 2026-12-22 — Une couche de profondeur dérive à SA vitesse sur la source de la TUILE (#25917, parent #25915)

**Contexte**

Le contrat partagé (`packages/shared/types/appearance-design.ts`, bloc `depth`)
donne à un fond un dégradé de fond (`backdrop`) et jusqu'à deux couches de
tuile, chacune avec sa DÉRIVE dans `[0 ; 0,5]` — la fraction du défilement du
fil qu'elle suit. La tuile du motif, elle, suit à 0,25 (#24363), et la source
de l'app (`ConversationStateStore.backdropDrift`, écrite par
`MessageListViewController.scrollViewDidScroll`) transportait déjà une course
MULTIPLIÉE par 0,25.

**Ce qui a été décidé**

1. **Une seule source, et elle garde sa forme** : la course de la TUILE.
   Chaque couche s'y rapporte par `AppearanceTileDrift.relativeRate(ofDrift:)`
   = `dérive / 0,25`, posé sur sa grille (`AppearanceDriftingTileView.rate`).
   Transporter la distance BRUTE aurait obligé à réécrire la source, la tuile
   et leurs témoins pour le même résultat ; la forme retenue ne change rien à
   ce qui existe. Le 0,25 n'est écrit qu'une fois, `AppearanceTileDrift.tileRate`
   (la dérive du contrat) ; `ThreadBackdropDepth.factor` le lit.
2. **Rien ne se redessine au défilement** : une couche droite passe par la même
   couche UIKit que le motif (`CAReplicatorLayer` + transformée sans action
   implicite). Couche tournée, dérive nulle, ou pas de source (Réduire les
   animations, aperçus, feuille d'apparence) : fixe.
3. **Une tuile posée sur une profondeur est TRANSPARENTE.** Sans profondeur,
   la tuile garde son aplat (bitmap opaque, inchangée) ; avec, elle se pose sur
   le dégradé et les couches sans les recouvrir. Chaque couche est rendue par
   `AppearanceTileRenderer` (cache borné, plafond @2x).
4. **Le décodage est TOLÉRANT, la surface resserre au rendu.** Un bloc
   illisible (plus de deux couches, budget de chemins dépassé, `layers` absent)
   coûte la profondeur, jamais le fond ; une couche hors bornes coûte la couche
   seule ; un `backdrop` hors bornes ou sous un style `gradient` est ignoré.
   L'encre d'une couche est admise au plafond du SCHÉMA (0,32) parce qu'un même
   `AppearanceDesign` sert les bannières ; `AppearanceDepth.layersByDistance(for:)`
   écarte au rendu une couche trop encrée pour sa surface (0,12 sous un fil),
   et `BannerDesignView` peint en `.banner`.

**Conséquences**

L'ordre de peinture est celui de la référence (`designToSvg`) : motif ou scène
— `backdrop` à la place de l'aplat, couches de la plus lente à la plus rapide,
puis la forme ; dégradé — la forme, puis les couches ; Lottie au-dessus, posée
par l'hôte. Témoins : `AppearanceDepthDecodingTests` (SDK),
`AppearanceDepthRenderingTests` (UI), `ConversationBackgroundResolutionTests`
(app).
