## 2026-12-13 : Une zone écrit dans la police de son dessin, choisie dans une liste fermée de polices servies, et la loi de mise en page mesure avec ses chasses (#23530)

**Date** : 2026-12-13 · **Issue** : #23530 · **Statut** : appliqué

### Contexte

Une zone de texte d'un item de pack (`StickerTextZone`, `types/sticker-pack.ts`)
ne portait qu'une graisse. Les Instants du catalogue sont dessinés dans 33
polices (Baloo, Bungee, Orbitron, Permanent Marker…) que le relevé d'iOS
(`apps/web/public/stickers/catalogue/instants-lignes.json`) nomme ligne par
ligne, et dont les fichiers sont servis tels quels depuis
`apps/web/public/stickers/catalogue/fonts/` (#23589, licences OFL et Apache
dans `NOTICE.md`). Le texte écrit par l'appareil perdait donc le style du
dessin, et la loi de mise en page mesurait une police système, trop étroite
pour Bungee et trop large pour Bebas Neue.

### Décision

1. **`font` optionnel sur la zone, pris dans une liste FERMÉE**
   (`STICKER_ZONE_FONTS`, `types/sticker-zone-fonts.ts`) : les 33 polices du
   relevé, chacune avec son fichier et sa graisse (`wght`) quand elle est
   variable. Le schéma d'écriture refuse un identifiant hors de la liste ; le
   schéma de lecture d'une révision accepte tout identifiant au bon motif
   (`[a-z0-9]+(-[a-z0-9]+)*`, 40 caractères au plus), et un identifiant inconnu
   se lit comme une zone sans police. Une liste qui grandit n'est donc pas une
   bascule pour les clients livrés.
2. **La loi mesure avec les chasses de la police.** Chaque police déclare six
   classes de glyphes (espace, étroit, large, capitale, minuscule et chiffre,
   symbole) ; la valeur d'une classe est la plus grande chasse de ses glyphes
   dans la police, arrondie au millième supérieur, donc un MAJORANT : un texte
   que la loi déclare tenir tient. Un glyphe hors de ces classes garde la chasse
   de la loi par défaut. Une police connue n'applique pas le facteur de graisse.
   La table est écrite par `apps/web/scripts/sticker-zone-fonts/run.ts` (fontkit)
   dans `types/sticker-zone-fonts.ts`, dans les vecteurs partagés et dans le
   miroir Swift `StickerZoneFonts.swift` ; `--check` refuse une sortie périmée.
3. **Les polices sont SERVIES, pas embarquées.** Les fichiers existent déjà sur
   l'origine web (5,7 Mo à eux tous) ; iOS les lit par
   `StickerCatalogueInstantStore.fontData` et les garde sur l'appareil, le web
   les déclare en `@font-face` dans le SVG de l'item. Le temps de les lire, la
   zone s'écrit dans la police système à sa graisse, aux mêmes taille et lignes.
4. **Les zones des Instants du catalogue reçoivent la police de leur ligne**
   (`catalogueInstantZones`) : 717 des 844 zones. Les 16 packs du catalogue qui
   en portent changent de version ; l'ancienne reste servie (`retained.json`).

### Conséquences

- Un client livré ignore `font` (`z.object` et le lecteur Swift laissent passer
  une clé inconnue) et écrit dans la police système : la loi ayant mesuré avec
  des chasses plus larges ou plus étroites, son texte peut être un peu plus
  petit ou un peu plus serré que le dessin, jamais coupé hors de sa boîte.
- Ajouter une police : le fichier et sa ligne dans `NOTICE.md`, sa ligne dans
  le relevé, puis `bun scripts/sticker-zone-fonts/run.ts`.
- Android n'a pas encore de lecteur de zones : il recevra la table générée avec
  lui. Les majuscules forcées, le halo et l'interlettrage ne voyagent pas
  encore.
