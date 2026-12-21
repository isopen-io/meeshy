## 2026-12-13 : Une zone répartit sa valeur entre deux ou trois morceaux (mots, parts, heure) ; un client qui ignore `split` écrit la valeur entière dans la boîte de la zone (#23531)

**Date** : 2026-12-13 · **Issue** : #23531 · **Statut** : appliqué

### Contexte

Le relevé des Instants du catalogue (`instants-lignes.json`) décrit des lignes
qui partagent un emplacement : « Touche pas à / mon frère » sur deux lignes
(`flow`), « 12 » et « 00 » sur les deux volets d'une horloge (`part`),
« Déjà 02 / h 13 ?! » dans une bulle (`form`). Le client natif du catalogue les
écrit depuis #23591, mais la loi des zones (#23796) refusait ces dessins : une
zone n'avait qu'une boîte. Ils restaient figés sur leur exemple chez tout lecteur
d'une référence de pack.

### Décision

1. **La valeur d'une zone reste UNE ; ses morceaux la répartissent.** Une zone
   peut porter `split` (`types/sticker-zone-split.ts`) : `{ by: 'mots' }` coupe
   le texte entre deux mots au plus près de la largeur de chaque morceau (la loi
   de `catalogueInstantFlow`), `{ by: 'parts', separator }` le coupe à son
   séparateur, `{ by: 'heure' }` remplit le gabarit de chaque morceau des
   chiffres de l'heure saisie (12 heures comprises, `catalogueInstantClockTime`).
   Deux ou trois morceaux, chacun `{ box, maxFontSize }`, écrits sur une ligne
   dans le style de la zone (couleur, police, graisse, inclinaison autour de son
   propre centre). La loi est une : `readStickerZoneSplit`,
   `stickerZonePieceTexts`, `stickerZoneWritten` (`types/sticker-zone-pieces.ts`),
   miroir Swift `StickerZoneSplit.swift`, vecteurs écrits à la main dans
   `fixtures/sticker-zone-split/`.
2. **La boîte de la zone est l'union de ses morceaux.** Un client livré ignore
   `split` et écrit la valeur entière dans cette boîte : le texte reste juste et
   lisible, seule la mise en forme du dessin manque. Une valeur que les morceaux
   ne savent pas couper (« midi » pour une horloge, un seul mot pour deux
   lignes) s'écrit de même, entière dans la zone.
3. **Un morceau écrit plus grand qu'une zone : jusqu'à 192.** Les volets d'une
   horloge portent des chiffres de 150 à 171 px, au-dessus du plafond de 96 des
   zones. Seuls les lecteurs de `split` lisent ce plafond ; la zone garde le sien.
4. **Les gabarits ne nomment que des chiffres** (`{h}`, `{hh}`, `{mm}`) : ils
   s'écrivent pareil dans toutes les langues, et les mots du gabarit sont ceux du
   dessin, dans sa langue, comme son film.
5. **La lecture est indulgente** : une répartition illisible (genre inconnu,
   morceau hors de la zone ou sous sa plus petite taille, gabarit invalide) se
   retire, la zone et le manifeste restent.
6. **La loi des zones du catalogue gagne deux corrections.** Une séparation de
   deux boîtes qui se chevauchent laisse à chacune au moins `minZoneEdge` quand
   l'autre peut céder (une étiquette et sa valeur serrées) ; une boîte d'une
   ligne s'élargit pour tenir sa longueur à la plus petite taille (« respire »
   du pomodoro). Aucune zone déjà publiée ne change par ces corrections.

### Conséquences

- 24 Instants de plus écrivent par zones dans les manifestes publiés (608 → 632
  items à zones), dont 12 à morceaux : 8 textes sur deux lignes, 2 horloges à
  volets, 2 heures dans une phrase. Dix packs changent de version (fait-main et
  neuf thèmes d'Instants) ; l'ancienne reste servie (`retained.json`).
- Restent figés : les cadrans et montres (4) et les afficheurs à segments (2),
  qui ne s'écrivent pas par boîtes ; les heures en toutes lettres (3), dont la
  forme n'est pas un gabarit de chiffres ; `amour-pour-toujours`, qui n'a pas de
  film. Le suivi des horloges et des afficheurs est #23839.
- Le web (`render.ts`) et iOS (`StickerRefResolution`) écrivent les morceaux ;
  Android n'a pas encore de lecteur de zones et les recevra avec lui.
- Un genre de répartition nouveau s'ajoute au schéma, au miroir Swift et aux
  vecteurs ; un client qui ne le connaît pas écrit la valeur entière.
