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
