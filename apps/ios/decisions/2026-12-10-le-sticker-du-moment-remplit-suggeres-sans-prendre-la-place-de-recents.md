## 2026-12-10 : le sticker du moment remplit « Suggérés » quand le texte n'appelle rien, sans prendre la place de Récents (#23125)

**Contexte.** Cinquante-huit stickers du catalogue savent QUAND ils sont justes (clé `q` de `core.json`) : un jour de la semaine (7), une heure pile (12), un mois (12), une saison (4), un moment de la journée (6), une météo (12), une fête datée (5). L'issue demande que, la feuille ouverte sans rien chercher, ce que le moment appelle vienne en tête. La loi est UNE fonction pure partagée (`packages/shared/utils/sticker-moment.ts`), son miroir Swift `StickerMoment` (MeeshySDK) rejoue les vecteurs écrits à la main de `packages/shared/fixtures/sticker-moment/`.

**Décision** (prise par la session, à infirmer par le porteur).
1. **Le moment remplit « Suggérés » quand le texte n'appelle rien.** Quand le texte appelle un sticker, « Suggérés » reste au texte, sans mélange : son titre peut dire « Suggérés pour « mot » », et y glisser « Mardi » le rendrait faux. Le moment ne crée aucune puce nouvelle et aucune section : la puce existante reçoit du contenu.
2. **La feuille s'ouvre sur le moment seulement quand il n'y a pas de Récents.** L'ordre d'ouverture devient : le texte, la moitié qui attend, Récents, le moment, Normal. Récents est le raccourci de l'habitude ; le moment passe devant Normal (ce qui revient à « en tête » pour qui commence), jamais devant ce qu'on vient d'envoyer. `StickerFlatHost.suggestedFromText` dit à la vue si « Suggérés » vient du texte.
3. **L'ordre du moment** : la fête du jour, puis le jour et le moment de la journée (ce par quoi on nomme le moment en parlant), l'heure pile, le mois, la saison, la météo. Le catalogue départage deux faces d'une même dimension. Un mardi 8 h de décembre : Mardi, Le matin, Huit heures pile, Décembre, Hiver.
4. **Une « heure pile » ne se propose qu'à moins d'une demi-heure d'elle** : 8 h 29 appelle « Huit heures pile », 8 h 30 appelle neuf heures. Les dessins disent « pile » ; les proposer à 8 h 55 les rendrait faux.
5. **La saison suit l'hémisphère du FUSEAU de l'appareil**, pas la région de la langue : le fuseau suit l'appareil quand il voyage. Les saisons sont météorologiques (décembre à février). Une liste de fuseaux australs, la même dans les deux lois ; un fuseau inconnu se lit au nord.
6. **La météo n'entre pas** : aucun service de l'app ne la fournit. Ses douze faces restent dans le catalogue, proposées par la recherche et les puces, jamais par le moment. La loi est prête : elle les propose dès qu'on lui remet une météo.

**Conséquences.**
- La matière entre au dépôt avec son premier lecteur : `q` sur les 58 entrées de `core.json`. Rétrocompatible : un iOS livré ignore une clé inconnue, le web projette ses champs un par un, Android ne lit pas ce fichier.
- Le moment se lit à chaque passe de la feuille (`ComposerStickerShelf.momentNow`), sur les seules entrées offertes qui ont une face (`StickerCatalogueSource.faced`) : 58 entrées, pas 3 400.
- Le web lit la même loi dans un second temps, sous la même issue ; Android par #22811.
- Témoins : `packages/shared/__tests__/sticker-moment.test.ts`, `StickerMomentVectorTests` et `StickerCatalogueTests` (SDK), `StickerFlatShelfTests.openingOnTheMoment` (MeeshyUI), `ComposerStickerShelfCatalogueTests` (app).
