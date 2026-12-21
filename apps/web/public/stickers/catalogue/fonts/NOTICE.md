# Les polices des Instants du catalogue — provenance et licences (#23589)

Les dessins du catalogue de stickers (`../svg/`) ont été écrits avec ces polices, puis leur texte a été
vectorisé (#22809). Le relevé `apps/web/scripts/catalogue-instants.ts` les a retrouvées en comparant les
contours aux glyphes. Les clients s'en servent pour RÉÉCRIRE la donnée d'un Instant (l'heure, le lieu, un
mot) dans le style de son dessin : iOS et le web les chargent à la demande, depuis ce dossier.

**Ces fichiers sont les originaux, sans aucune modification** : pas de sous-ensemble ni d'instance figée,
pas de renommage interne. Seul le NOM DU FICHIER change, pour qu'il se serve sans crochets. Plusieurs de
ces polices ont un nom réservé (Quicksand, Orbitron, Share Tech…) que l'OFL interdit sur une version
modifiée : garder les originaux règle la question. Une police variable sert à une graisse précise, réglée
par son axe `wght` à l'affichage (`scripts/catalogue-instants/fonts.ts`).

Une partie des dessins n'a été retrouvée dans aucune police : leur texte a été RÉÉCRIT dans la police
servie la plus semblable (#23596, `apps/web/scripts/catalogue-instants/rewrites.ts`). Permanent Marker,
Space Mono Bold et Caveat Brush y tiennent lieu d'une police d'origine qui n'a pas été identifiée.

Source : le dépôt `google/fonts`, branche `main` (https://github.com/google/fonts), récupéré le 2026-12-12.

| fichier | police | source | licence | copyright | SHA-256 |
|---|---|---|---|---|---|
| `allura.ttf` | Allura | `ofl/allura/Allura-Regular.ttf` | OFL 1.1 | Copyright 2010 The Allura Project Authors (https://github.com/googlefonts/allura) | `9c142b2e515832c0…` |
| `anton.ttf` | Anton | `ofl/anton/Anton-Regular.ttf` | OFL 1.1 | Copyright 2020 The Anton Project Authors (https://github.com/googlefonts/AntonFont.git) | `a4ba3a92350ebb03…` |
| `baloo2.ttf` | Baloo 2 (variable) | `ofl/baloo2/Baloo2[wght].ttf` | OFL 1.1 | Copyright 2019 The Baloo 2 Project Authors (https://github.com/EkType/Baloo2) | `d47a6852548059b1…` |
| `bangers.ttf` | Bangers | `ofl/bangers/Bangers-Regular.ttf` | OFL 1.1 | Copyright 2010 The Bangers Project Authors (https://github.com/googlefonts/bangers) | `4160a7311de93426…` |
| `bebas-neue.ttf` | Bebas Neue | `ofl/bebasneue/BebasNeue-Regular.ttf` | OFL 1.1 | Copyright 2019 The Bebas Neue Project Authors (https://github.com/dharmatype/Bebas-Neue) | `08e4623805102d81…` |
| `bungee.ttf` | Bungee | `ofl/bungee/Bungee-Regular.ttf` | OFL 1.1 | Copyright 2023 The Bungee Project Authors (https://github.com/djrrb/Bungee) | `c4f5361ce120af3e…` |
| `cabin-sketch-700.ttf` | Cabin Sketch Bold | `ofl/cabinsketch/CabinSketch-Bold.ttf` | OFL 1.1 | Copyright 2011 The Cabin Project Authors (impallari@gmail.com), with Reserved Font Name "Cabin", "Cabin Sketch". | `0961688037b97947…` |
| `caveat-brush.ttf` | Caveat Brush | `ofl/caveatbrush/CaveatBrush-Regular.ttf` | OFL 1.1 | Copyright 2015 Google Inc. All Rights Reserved. | `e565bd7bffd895ca…` |
| `caveat.ttf` | Caveat (variable) | `ofl/caveat/Caveat[wght].ttf` | OFL 1.1 | Copyright 2014 The Caveat Project Authors (https://github.com/googlefonts/caveat) | `0bdb6b660482d315…` |
| `courier-prime-700.ttf` | Courier Prime Bold | `ofl/courierprime/CourierPrime-Bold.ttf` | OFL 1.1 | Copyright 2015 The Courier Prime Project Authors (https://github.com/quoteunquoteapps/CourierPrime). | `ff1f38786c849d1c…` |
| `covered-by-your-grace.ttf` | Covered By Your Grace | `ofl/coveredbyyourgrace/CoveredByYourGrace.ttf` | OFL 1.1 | Copyright (c) 2010, Kimberly Geswein (kimberlygeswein.com kimberlygeswein@gmail.com) | `8a7e5687a4f9aad9…` |
| `finger-paint.ttf` | Finger Paint | `ofl/fingerpaint/FingerPaint-Regular.ttf` | OFL 1.1 | Copyright (c) 2011 by Ralph du Carrois, with Reserved Font Name 'Finger Paint' | `fce000ae028b09ca…` |
| `fredoka.ttf` | Fredoka (variable) | `ofl/fredoka/Fredoka[wdth,wght].ttf` | OFL 1.1 | Copyright 2016 The Fredoka Project Authors (https://github.com/hafontia/Fredoka-One) | `2ba02e68b152868a…` |
| `gloria-hallelujah.ttf` | Gloria Hallelujah | `ofl/gloriahallelujah/GloriaHallelujah.ttf` | OFL 1.1 | Copyright (c) 2010, Kimberly Geswein (kimberlygeswein.com) | `eb59f2762ce8785a…` |
| `gochi-hand.ttf` | Gochi Hand | `ofl/gochihand/GochiHand-Regular.ttf` | OFL 1.1 | Copyright (c) 2011, HT Fonts (www.htfonts.com info@htfonts.com), with Reserved Font Names "Gochi" and "Gochi Hand" | `c46b029ab4846b29…` |
| `knewave.ttf` | Knewave | `ofl/knewave/Knewave-Regular.ttf` | OFL 1.1 | Copyright (c) 2011 by Tyler Finck (tylerfinck@gmail.com). All rights reserved. | `ed3bac761d755b89…` |
| `londrina-sketch.ttf` | Londrina Sketch | `ofl/londrinasketch/LondrinaSketch-Regular.ttf` | OFL 1.1 | Copyright 2011 The Londrina Sketch Authors (https://github.com/marcelommp/Londrina-Typeface), with Reserved Font Name "Londrina Sketch" | `1d3b7beeda701501…` |
| `luckiest-guy.ttf` | Luckiest Guy | `apache/luckiestguy/LuckiestGuy-Regular.ttf` | Apache 2.0 | Copyright (c) 2010 by Brian J. Bonislawsky DBA Astigmatic (AOETI). All rights reserved. Available under the Apache 2.0 licence. http://www.apache.org/licenses/LICENSE-2.0.html | `cfbdd68a039f92df…` |
| `neonderthaw.ttf` | Neonderthaw | `ofl/neonderthaw/Neonderthaw-Regular.ttf` | OFL 1.1 | Copyright 2014-2021 The Neonderthaw Project Authors (https://github.com/googlefonts/neonderthaw) | `15a72ab630eb73ee…` |
| `orbitron.ttf` | Orbitron (variable) | `ofl/orbitron/Orbitron[wght].ttf` | OFL 1.1 | Copyright 2018 The Orbitron Project Authors (https://github.com/theleagueof/orbitron), with Reserved Font Name: "Orbitron". | `f42db2dd16e64225…` |
| `parisienne.ttf` | Parisienne | `ofl/parisienne/Parisienne-Regular.ttf` | OFL 1.1 | Copyright (c) 2012 by Brian J. Bonislawsky DBA Astigmatic (AOETI) (astigma@astigmatic.com), with Reserved Font Name "Parisienne" | `bc9ee17f022e20bc…` |
| `patrick-hand.ttf` | Patrick Hand | `ofl/patrickhand/PatrickHand-Regular.ttf` | OFL 1.1 | Copyright (c) 2012 Patrick Wagesreiter (mail@patrickwagesreiter.at) | `0f173b3e6cb6d1af…` |
| `permanent-marker.ttf` | Permanent Marker | `apache/permanentmarker/PermanentMarker-Regular.ttf` | Apache 2.0 | Copyright (c) 2010 by Font Diner, Inc. All rights reserved. | `28f82c8a7943cb8e…` |
| `pinyon-script.ttf` | Pinyon Script | `ofl/pinyonscript/PinyonScript-Regular.ttf` | OFL 1.1 | Copyright 2022 The PinyonScript Project Authors (https://github.com/SorkinType/Pinyon) | `4aab130a6ed27f8b…` |
| `quicksand.ttf` | Quicksand (variable) | `ofl/quicksand/Quicksand[wght].ttf` | OFL 1.1 | Copyright 2019 The Quicksand Project Authors (https://github.com/andrew-paglinawan/QuicksandFamily.git), with Reserved Font Name "Quicksand" | `39c9b64223561f56…` |
| `rock-salt.ttf` | Rock Salt | `apache/rocksalt/RockSalt-Regular.ttf` | Apache 2.0 | Copyright (c) 2010 by Font Diner, Inc DBA Sideshow. All rights reserved. | `c5421d1ced194948…` |
| `rubik-wet-paint.ttf` | Rubik Wet Paint | `ofl/rubikwetpaint/RubikWetPaint-Regular.ttf` | OFL 1.1 | Copyright 2020 The Rubik Filtered Project Authors (https://github.com/NaN-xyz/Rubik-Filtered) | `3f35d1c77219c521…` |
| `rye.ttf` | Rye | `ofl/rye/Rye-Regular.ttf` | OFL 1.1 | Copyright (c) 2012, Sorkin Type Co (eben@eyebytes.com) with Reserved Font Name 'Rye' | `b7edee5e615ae1b6…` |
| `share-tech-mono.ttf` | Share Tech Mono | `ofl/sharetechmono/ShareTechMono-Regular.ttf` | OFL 1.1 | Copyright (c) 2012, Carrois Type Design, Ralph du Carrois (post@carrois.com www.carrois.com), with Reserved Font Name 'Share' | `9ceab1f87414829a…` |
| `space-mono-700.ttf` | Space Mono Bold | `ofl/spacemono/SpaceMono-Bold.ttf` | OFL 1.1 | Copyright 2016 The Space Mono Project Authors (https://github.com/googlefonts/spacemono) | `405e73d41afb7e59…` |
| `special-elite.ttf` | Special Elite | `apache/specialelite/SpecialElite-Regular.ttf` | Apache 2.0 | Copyright (c) 2010 by Brian J. Bonislawsky DBA Astigmatic (AOETI). All rights reserved. Available under the Apache 2.0 licence. http://www.apache.org/licenses/LICENSE-2.0.html | `a776fcb4ceb8bdf0…` |
| `tilt-neon.ttf` | Tilt Neon (variable, axes XROT et YROT) | `ofl/tiltneon/TiltNeon[XROT,YROT].ttf` | OFL 1.1 | Copyright 2019 The Tilt Project Authors (https://github.com/googlefonts/Tilt-Fonts) | `c22333dfd1cd14c2…` |

## Ce que ces licences demandent

**OFL 1.1** (`OFL.txt`) : redistribution libre, y compris commerciale, à trois conditions. Ne pas vendre la
police seule ; garder l'avis de licence (cette page et `OFL.txt`) ; ne pas réutiliser un nom réservé pour
une version modifiée. Ici, rien n'est modifié.

**Apache 2.0** (`LICENSE-APACHE.txt`) : Luckiest Guy, Permanent Marker, Rock Salt et Special Elite. Redistribution libre, avec la
licence et les avis de copyright.

Ajouter une police ici demande d'ajouter sa ligne à ce tableau, dans le même commit.
