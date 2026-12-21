## 2026-12-15 : les profils et les amis disent moins — l'avatar porte le cercle et la batterie, l'icône porte le mot (#24049)

**Contexte.** Demande porteur du 2026-12-15 (épure, #17584), jumelles Android ADR-043 (#24050) et web (#24048) : sur mon profil, le profil d'un autre et les amis, une icône explicite ou un mot simple remplace une phrase ; le niveau de cercle ne s'écrit pas à côté d'un avatar qui le porte ; la batterie se montre une seule fois ; rien n'est fabriqué côté client.

**Décision.**
1. **La ligne d'un ami** (`FriendRowDetail.shown`) n'écrit plus le cercle : la pastille de l'avatar le porte. Restent « (flèche) 3,2 km » d'un Sang (`BloodDistanceWording.figure`, la distance nue) et « (horloge) il y a 2 h » (`lastSeenShown`). VoiceOver garde tout (`FriendRowSpeech`) : le cercle, « à 3,2 km », « Vu il y a 2 h ».
2. **L'aperçu d'un ami** (`FriendPreviewFacts`) : plus de cercle écrit, plus de pastille de batterie — la capsule de l'avatar la montre et la dit, une seule fois ; la distance d'un Sang s'écrit nue derrière son glyphe.
3. **« Ma position »** (face Actions de ma fiche) : son état est une icône et un mot derrière le titre — « (œil barré) Personne », « (œil) 3 », « (masques) En pause » (`ProfileActionsCopy.positionStatus`). VoiceOver dit les phrases de la carte (`locationMap.nearby.nobody`, `locationMap.nearby.seenBy`) ; la rangée du fantôme, juste dessous, garde « Masque ma position pour tous, Sang compris ».
4. **Ma ville, au repos** : « (œil) Ami », « (œil barré) Toi seul » au bout de la rangée ; VoiceOver garde « Visible dès Ami » et « Toi seul la vois tant que tu ne choisis pas de cercle. ».
5. **La Vitrine d'un autre ne redit pas la batterie** : l'avatar de l'en-tête la porte (`ProfileHeroBatteryBadge`), « En direct » ne pose plus sa tuile. La jauge reste à « Son téléphone », face Actions.
6. **« Dernières infos »** (bloc hors ligne de la Vitrine, `ProfileLiveTileWords`) : l'en-tête date le relevé une fois ; les tuiles n'écrivent plus « Dernière position connue », « relevé il y a 3 h » ni « Peut avoir changé », que VoiceOver dit toujours. « Son téléphone », qui n'a pas d'en-tête daté, écrit encore « Peut avoir changé ».
7. **« Itinéraire » part partout dans l'app choisie** : `PersonLocationMapScreen`, `ProfileWhereCard` et l'aperçu d'un ami passent par `DirectionsLauncher.start(to:)` et `DirectionsRequestChooser`. La marche forcée dans Plans a quitté le dépôt (elle restait après #24045).

**Ce qui reste, et pourquoi** (règle 7 de l'épure, les repères propres à Meeshy ; même choix qu'Android ADR-043) : `circles.intro`, `circles.ours.lowest`, `circles.ours.commonSince`, `circles.ours.missing.*`, `circles.ours.silent`, `circles.sheet.settings.title`, `profile.nextCircles.*.how`, `profile.actions.ghost.subtitle`, `profile.actions.sharing` (le web porte le même titre), `profile.actions.notifyReturn`. L'en-tête de `CircleLinkSheet` garde le niveau écrit : son avatar ne porte pas de pastille de cercle.

**Conséquences.**
- Valeurs raccourcies dans les 7 langues : `profile.actions.position.off`, `profile.actions.position.ghost`, `profile.city.seenBy.onlyMe`. Aucune clé retirée : chaque phrase quittant l'écran reste dite par VoiceOver.
- Témoins : `EpureProfilsTests`, `FriendRowContentTests`, `FriendPreviewTests`, `ProfileActionsFaceTests`, `DirectionsLauncherTests`, `ProfileLiveTileWordsTests` (SDK), photos `ProfileScreensPhotoTests`.
