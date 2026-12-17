## Le rail de la carte commence toujours par moi et nomme chacun du nom que je lui donne (#24115)

**Date** : 2026-12-15 · **Statut** : adoptée · **Issue** : #24115 (milestone « La carte et les profils se lisent par des signaux, pas par des phrases »)

**Contexte.** Le rail de la carte unifiée ne se montait que s'il avait une personne à montrer : sans ami localisé, mon profil disparaissait avec lui, et la fiche d'une personne retirait le rail. On ne pouvait donc ni rouvrir sa propre fiche depuis le rail ni passer d'une personne à l'autre sans fermer la fiche. Les avatars n'avaient pas de nom ; la batterie de mon épingle pendait sous elle, avec son pourcentage, pendant que celle d'un ami se posait en haut à gauche ; le mouvement d'un ami occupait ce même coin. Le porteur a demandé (2026-12-15) : mon profil toujours en tête du rail, toucher un ami ouvre sa fiche et toucher son icône de cercle ouvre la fiche d'amitié, le nom en petit dans le rail et sur la carte, la batterie en haut à gauche de chaque avatar, le pourcentage sur la fiche.

**Décision.**

1. **Le rail se monte toujours, moi en tête** (`UnifiedMapStage.showsRail`). Toucher ma pastille ouvre ma fiche, toucher un ami ouvre la sienne ; ma pastille est marquée choisie quand ma fiche est ouverte (`UnifiedMapRailModel.entries(…, selected: meId)`). La fiche d'une personne GARDE le rail (loi du chrome, `UnifiedMapChrome.absent(in: .personCard)`) : on change de personne, ou on revient à soi, sans fermer.
2. **La pastille de cercle d'un ami se touche dans le rail** et ouvre « Notre cercle » (`OurCircleChipPresenter`, par `avatarCircleTap`), le reste de la cellule ouvrant sa fiche ; VoiceOver a l'action « Voir notre cercle ».
3. **Le nom, en petit.** Sous chaque avatar du rail (10 pt, une ligne, coupé), et sous chaque épingle de la carte (11 pt, 120 pt au plus, l'âge d'une dernière position connue à sa suite : « Lina · il y a 7 min ») ; « Moi » sous ma pastille. Le nom est celui que JE donne à la personne dans mon carnet d'adresses, sinon son nom affiché, sinon son pseudo (`UnifiedMapConfiguredNames`, `UnifiedMapConfiguredPeople`). Le carnet est lu dans son cache chiffré sur l'appareil (`phonebook:all`), jamais demandé au réseau pour la carte ; la première fiche d'un même inscrit gagne, une fiche sans nom ne nomme personne. Le même annuaire renommé nourrit les épingles, le rail, les fiches, « qui me voit » et les dernières positions connues : une personne a un seul nom sur la carte.
4. **La batterie en haut à gauche de chaque avatar**, sur la carte et dans le rail : celle d'un ami pendant un épisode (`AvatarBatteryOverlay`, inchangé), la mienne toujours (`UnifiedMapSelfBatteryGlyph`, le même dessin que celle d'un ami, le niveau écrit dans l'icône quand elle est assez grande). Le pourcentage ne s'écrit plus sous mon épingle : il est sur la fiche (après le nom pour un ami, #24045 ; sur ma fiche, #24113). Sur l'avatar complet, le mouvement passe en haut à droite (`LocationMapPinsLayer.motionCorner`) : la batterie tient le haut gauche, la pastille de cercle le bas gauche, la présence le bas droit.

**Conséquences.**
- Le rail montre six entrées avant de défiler (sept avant), chaque entrée gagnant la hauteur de son nom.
- `SharedLocationsMapViewModel.init(people:)` accepte un annuaire ; les autres cartes gardent celui des cercles.
- Aucune clé de catalogue ajoutée : « Moi » est `common.me`.
- Témoins : `UnifiedMapStageTests`, `UnifiedMapChromeTests`, `UnifiedMapRailModelTests`.
