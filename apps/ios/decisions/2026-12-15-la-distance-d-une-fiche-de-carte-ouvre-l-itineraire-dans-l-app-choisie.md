## 2026-12-15 : la distance d'une fiche de carte ouvre l'itinéraire dans l'app choisie, et la fiche se lit par des signaux (#24045)

**Contexte.** Demande porteur du 2026-12-15 (épure, #17584) : la fiche d'une personne sur la carte disait « Position en direct · mise à jour il y a 12 s », répétait le cercle que l'avatar porte déjà, écrivait « 1,2 km de moi » sans que ce soit un bouton, et rangeait l'itinéraire derrière ⋯, vers Plans seulement, à pied.

**Décision.**
1. **Sous le nom, l'âge seul** (« il y a 11 min »), précédé du lieu quand il est NOMMÉ. La précision générique et le cercle ne sont plus que parlés (VoiceOver).
2. **La distance est le bouton d'itinéraire** : « (flèche) 1,2 km », 44 pt. `DirectionsLauncher` n'offre que les apps que l'appareil confirme (Plans, Google Maps, Waze — `LSApplicationQueriesSchemes`) : une seule ouvre aussitôt, plusieurs se choisissent. Plans s'ouvre dans le mode de transport réglé par la personne, plus à pied d'office.
3. **« Itinéraire » ne reste derrière ⋯ que sans distance affichée** (ma position inconnue) : sans cela l'itinéraire n'aurait plus aucun chemin.
4. **La batterie servie se pose juste après le nom** ; rien de servi, rien d'affiché. Elle n'est jamais montrée deux fois (précision porteur : « après le nom, ou à sa place sur l'avatar »).
5. **La minicarte et le bandeau hors ligne perdent « dernière position »** : l'horodatage le dit, VoiceOver garde la phrase.

**Conséquences.**
- Clés retirées des 7 langues : `unifiedMap.zone.fromMe`, `unifiedMap.zone.fromMeApprox`, `profile.where.hero.lastKnown`. Clé ajoutée : `locationMap.directions.appleMaps`.
- Les familles `unifiedMap` et `locationMap` entrent au cliquet de verbosité natif.
- `PersonLocationMapScreen.openDirections` (ancien écran de repli) garde la marche forcée : il part avec les écrans de repli.
- Témoins : `DirectionsLauncherTests`, `UnifiedMapPersonCardModelTests`, `ProfileWhereHeroTests`, `EpureCarteTests`, photos `MapScreensPhotoTests`.

**Mise à jour du 2026-12-15 (#24114, retour porteur : « la flèche de direction doit être un bouton en bas, à côté de call, message, wk, bring ; la fiche réduite de moitié »).**
- La distance n'a plus sa ligne : elle LIBELLE le premier bouton de la rangée du bas (`location.north.fill`, « 1,2 km »), avant Appeler, Écrire, Talkie et Bring (`UnifiedMapPersonCardModel.buttons`). VoiceOver garde « Itinéraire, 1,2 km ».
- Sans ma position, la même place porte l'invite (« Itinéraire », `location.slash`, VoiceOver : « Voir la distance : autoriser ma position ») ; « Itinéraire » reste derrière ⋯.
- Le temps restant du partage (sablier) suit l'âge du relevé sur la même ligne, puis le déplacement et l'écoute en glyphes (`UnifiedMapCardLineSignal`) ; le lecteur d'écran dit le temps restant dans la phrase de la fiche.
- La fiche tient en deux rangées : hauteur minimale de la rangée 98 pt (196 avant), marges verticales de 8 pt.
