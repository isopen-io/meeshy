## 2026-12-26 : La rangée plate d'iOS suit #25144 — une suite que 3 minutes de silence rompent, un rythme par densité, le filet de mes messages, des grilles qui suivent les ratios (#26598)

**Statut** : adoptée · **Issues** : #26598 (iOS), #25144 (décision du porteur), #26599 (web), #26600 (Android) · **Décision partagée** : `packages/shared/decisions/2026-12-26-la-rangee-plate-se-lit-dense-en-script-aeree-en-focal-un-silence-de-3-minutes-rompt-la-suite-les-grilles-suivent-les-ratios-25144.md`

### Décision

- **Une suite se rompt après 3 minutes de silence.** `MessageDayGrouping.silenceWindow`
  (180 s, `nonisolated`) et `isWithinSilenceWindow(gapMilliseconds:)` sont le SITE
  UNIQUE de la fenêtre : la rangée plate et la bulle (`MessageDayGrouping.continues`)
  comme la Rivière (`RiverLaneResolver.continues`) les lisent. Deux constantes feraient
  deux têtes de suite pour un même message. L'écart se compare en millisecondes
  entières (`Date` porte des fractions de seconde), de voisin à voisin, borne EXCLUE ;
  un écart négatif (horloge locale en avance) ne rompt pas. La fenêtre de BRANCHE de la
  Rivière (30 min, `silenceWindowMs`) est une autre loi et ne bouge pas.
- **La densité fixe le rythme vertical, et rien d'autre.** `FocalMetrics.Rhythm`
  (`script`, `focal`, `of(_:)`) rend la marge d'une rangée, l'air de tête de suite et le
  retour de la ligne de drapeaux : Script 2 · 4 · 2 pt (les cotes de `Row`, inchangées),
  Focal 3 · 8 · 3 pt (`AiredRow`). `FocalRow` lit `input.density` en UN endroit
  (`rhythm`). `FocalScrollPerspective`, qui n'existe qu'en Focal, lit `Rhythm.focal` ;
  `focusCardInnerMargin` reste la cote dense (`Row.paddingVertical`, 2 pt, miroir du
  jeton `glassVerticalInset`), donc le verre de l'élu tient sous la marge des deux
  rythmes.
- **Mes messages gardent leur repère dans la rangée plate.** `FocalOwnMarker` : un
  filet vertical carré de 2,5 pt (`FocalMetrics.OwnMarker.width`) au bord de tête, à
  l'accent de la conversation (`input.accentHex`, jamais une couleur écrite), décoratif
  (`accessibilityHidden`, `allowsHitTesting(false)`). `FocalRow` le pose en
  `overlay(alignment: .leading)` APRÈS les marges verticales et AVANT la respiration de
  tête de suite : il traverse la marge entre deux rangées d'une suite et se coupe entre
  deux suites. L'opacité 0,7 d'un envoi en attente le suit. `FocalOwnMarker.marks`
  tranche chaque nature de contenu : le mien, et une rangée de message (standard, vue
  unique scellée ou ouverte, supprimé) — ni un avis système, ni un éphémère expiré. Le
  supprimé garde son filet (la suppression retire le contenu, jamais qui parlait), mais
  la loi de suite d'iOS le range hors de toute suite (`MessageRowGrouping.candidate(of:)`,
  #24664) : son filet est un segment isolé, là où le web, qui le garde dans la suite, le
  prolonge.
- **Les grilles suivent les ratios de leurs pièces.** `MediaGridLayout`
  (`Features/Focal/Core/MediaGridLayout.swift`) est le miroir Swift de
  `packages/shared/utils/media-grid.ts`, rejoué sur ses 23 vecteurs (1e-3). UNE fonction,
  deux surfaces : la rangée plate (`FocalMediaGridLayout.slots(ratios:maxWidth:)`,
  `FocalAttachmentBlock`) et la bulle (`visualMediaGridBody`, une `ZStack` de cases
  posées par `offset`). Plus de hauteur fixe (180, 240). Une pièce seule n'est pas une
  grille : le solo garde `BubbleSoloImageFrame` et `soloVideoSlot`. `slots` rend toujours
  une case par pièce visible (zéro quand la rangée n'a pas de place) : la rangée indexe
  la table par pièce. `FocalAttachmentBlock.==` compare désormais les dimensions
  déclarées de ses pièces, qui font la géométrie.

### Écarté

- **Réécrire en Swift le littéral 240 du `case 1` de l'ancien `slots(for:)`** pour que
  `check-curve.mjs` le retrouve : un doublon mort de `BubbleSoloImageFrame.fallbackHeight`.
  C'est la garde web qui lit désormais cette cote à sa source.
- **Une seconde constante de silence dans la Rivière**, ou un seuil propre à Script.

### Conséquences et reste

- **`MediaGridLayout` vit dans l'application, pas dans le SDK.** Ce lot n'écrivait pas dans
  `packages/MeeshySDK` (aucun compilateur Swift pour y régler visibilité publique et cibles de
  test), alors que le tableau de placement du SDK range les lois pures et sans état chez lui.
  La loi est pure ; ses deux lecteurs sont dans l'application. Le placement se tranche en #26622.
- **Le filet n'est monté que par `FocalRow`.** Le mode Bulles distingue déjà mes messages
  par le fond et l'alignement. Il se pose au bord de la rangée (x = 0), hors de la marge
  horizontale : il ne recouvre aucun contenu. Son rendu (continuité sur une suite, coupure
  entre deux suites, bord de l'écran) n'a pas été vu au simulateur ; il se garde par
  l'ordre des modificateurs de `FocalRow` (`FocalRowSourceGuardTests`).
- **La hauteur de rangée apprise** (`MessageListHeightEstimationLaw`) est commune à
  Script et à Focal : l'écart de hauteur entre les deux lectures (quelques points)
  reste sous `adoptionThreshold` (12 pt), donc l'estimation n'a pas à se désapprendre.
- **Le sous-titre de Script** (« Rangée plate, densité uniforme », `reading_mode.script.subtitle`)
  reste vrai et ne bouge pas : « uniforme » dit que la densité ne varie pas le long du fil
  (aucune perspective, une rangée vaut sa voisine), pas que Script et Focal partagent la
  même. Script est dense d'un bout à l'autre, Focal aéré d'un bout à l'autre ; le catalogue des
  sept langues n'a rien à reprendre, et aucune issue n'est ouverte pour cela.
- **Le décodage des images de la bulle** reste carré (`cellPointWidth` des deux côtés) :
  une case rectangulaire décode un peu plus que nécessaire. Non mesuré.
- **Preuve** : la session n'avait ni Xcode ni compilateur Swift. Les vecteurs sont rejoués
  par `MessageGroupingVectorTests`, `RiverLaneVectorTests`, `FocalRowRhythmVectorTests` et
  `MediaGridLayoutVectorTests` ; la CI (`xcodegen generate`, puis les suites) fait foi.
