# `sticker-asset-format/` (#23141, #23143)

Les vecteurs des deux formats d'un actif de sticker publié, jugés par le même validateur pour Meeshy et
pour un tiers
(`packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md`,
§ 3).

## `webp.vectors.json` — l'image, fixe ou animée

La loi : `judgeStickerWebp` (`packages/shared/utils/sticker-webp-format.ts`).

- `bounds` : `{ maxSide, maxStillBytes, maxAnimatedBytes, minFrameDurationMs, maxDurationMs }`, soit 512 px,
  100 Ko, 500 Ko (1 Ko = 1 024 octets), 8 ms et 10 s : les plafonds de WhatsApp. Un miroir compare les siens
  à ceux-ci.
- `cases` : `{ _label, hex, fill?, expected }`.
  - `hex` : les octets du fichier.
  - `fill` : `{ at, count, byte }`, `count` octets de valeur `byte` à insérer à la position `at` des octets
    décodés. Les tailles du RIFF et des blocs en tiennent déjà compte.
  - `expected` : `{ ok: true, image: { width, height, frames, animated } }` ou
    `{ ok: false, refusals: [{ reason, found?, limit? }] }`.

Les octets viennent de libwebp 1.6.0 (`cwebp`, `img2webp`, `webpmux`), ou sont fabriqués à la main à partir
d'eux. Les attendus sont **écrits à la main**, jamais obtenus en exécutant la loi TS.

### La définition

1. **Le conteneur.** `RIFF`, une taille égale au poids du fichier moins 8, `WEBP`, puis des blocs qui le
   remplissent exactement. Un bloc de taille impaire est suivi d'un octet de bourrage nul. Un octet de trop,
   un octet manquant ou un bourrage non nul : `malformed`.
2. **La forme simple** : un seul bloc, `VP8 ` ou `VP8L`. Tout autre bloc exige la forme étendue.
3. **La forme étendue** : un en-tête `VP8X` de 10 octets exactement (drapeaux, toile de 24 + 24 bits, plus un),
   puis :
   - une image fixe, sans le drapeau d'animation : `VP8L`, `VP8 `, ou `ALPH` puis `VP8 `, de la taille de la
     toile ;
   - ou une animation, avec le drapeau : `ANIM` (6 octets), puis une image `ANMF` au moins. Une `ANMF` porte
     16 octets d'en-tête (X / 2, Y / 2, largeur − 1, hauteur − 1, durée, drapeaux), puis des blocs qui la
     remplissent exactement : une image fixe de la taille annoncée, qui tient dans la toile. La durée est
     l'entier de 24 bits de l'octet 12, en millisecondes.

   La grammaire se lit sur les seuls blocs de structure (`VP8X`, `ANIM`, `ANMF`, `ALPH`, `VP8 `, `VP8L`), dans
   leur ordre, sans les autres blocs, où qu'ils soient : un bloc inconnu ou une métadonnée glissés entre
   `ALPH` et `VP8 ` ne rendent pas le fichier `malformed`, ils sont jugés au point 6.
4. **Les en-têtes lus.** `VP8 ` : image clé, version 0 à 3, image montrée, partition plus courte que le bloc,
   signature `9d 01 2a`, côtés de 14 bits non nuls. `VP8L` : signature `2f`, version nulle, côtés de 14 bits
   plus un. `ALPH` : bits réservés nuls, prétraitement 0 ou 1, compression 0 ou 1. Les bits réservés de `VP8X`
   sont ignorés. Aucun pixel n'est décodé.
5. **Les métadonnées.** `ICCP`, `EXIF` et `XMP ` sont des métadonnées, annoncées par un drapeau de `VP8X` ou
   présentes, à tout niveau. Tout autre bloc que la grammaire ne nomme pas est un bloc inconnu. Ni les unes
   ni les autres n'entrent dans la grammaire.
6. **Le verdict.** `malformed` est exclusif et ne porte rien d'autre. Sinon, les refus suivent cet ordre :
   - `too-large` : le plus grand côté de la toile, au-delà de `maxSide` ;
   - `too-heavy` : le poids, au-delà du plafond animé si le fichier a plus d'une image, du plafond fixe
     sinon (une « animation » d'une seule image est une image fixe) ;
   - pour un fichier de plus d'une image seulement, `too-long` : la somme des durées de ses images, au-delà
     de `maxDurationMs` ; puis `frame-too-short` : la plus brève de ses images, sous `minFrameDurationMs`. La
     somme est exacte et `found` la porte telle quelle : elle peut dépasser 2³² (256 images de 2²⁴ − 1 ms
     puis une de 5 000 ms font 4 294 972 040 ms), un miroir la calcule donc sur 64 bits ;
   - `metadata` : ICCP, EXIF puis XMP ;
   - `unknown-chunk` : le premier bloc inconnu dans l'ordre du fichier (ceux d'une image d'animation comptent
     à la place de cette image), nommé par ses octets ASCII imprimables, « ? » pour les autres, sans ses
     espaces de fin.
7. **Un fichier plus lourd que le plus grand des deux plafonds** est refusé sans être parcouru :
   `too-heavy` seul, avec ce plafond pour limite.

Ce juge ne décode aucun pixel : des octets glissés dans un flux ne se voient pas. C'est la conversion à
l'ingestion qui rend un fichier propre, et ce juge garde la porte de ce qui en sort.

Plus strict que libwebp là où libwebp tolère : un octet après le RIFF, un bourrage non nul, un second flux
dans la forme simple, une transparence `ALPH` devant un flux sans perte, un `VP8X` qui n'a pas dix octets.

## `lottie.vectors.json` — le film

La loi : `judgeStickerFilm` et `stickerFilmTiming` (`packages/shared/utils/sticker-film-format.ts`), au
profil de publication `PUBLICATION_STICKER_FILM_BOUNDS`.

- `profiles.publication` : la toile de 512, 30 images par seconde, une boucle de 240 images au plus et une
  entrée de 60, 96 Ko empaquetés et 1 Mo déplié, le repère `loop`. Un miroir compare les siens à ceux-ci.
- `cases` : `{ _label, film, weight: { packedBytes, jsonBytes }, expected }`, `expected` étant la liste des
  refus `{ reason, path, found?, limit? }`, vide quand le film est admis.
- `timing` : `{ _label, film, expected }`, la durée du film et l'image où sa boucle commence
  (`{ frames, loopFrom }`), ou `null` quand elles ne se lisent pas au profil de publication.
- `profiles.counting` et `counting` : le profil de publication à quatre plafonds de complexité près
  (`maxItems` 8, `maxKeyframes` 4, `maxVertices` 8, `maxDepth` 3), et des cas de la forme de `cases`
  jugés à ce profil. Ses plafonds sont assez petits pour qu'un film à la borne tienne en quelques lignes.

La liste blanche est celle du profil créateur : ni expression, ni image embarquée, ni ressource externe,
ni calque autre que de formes, ni clé inconnue. Le repère `boucle` du profil créateur ne se lit pas au
profil de publication, et `loop` ne se lit pas au profil créateur.

Les plafonds de complexité se comptent sur tout le film : `maxItems` les pièces de formes, chaque groupe
`gr` compté pour une en plus de ses enfants ; `maxKeyframes` les entrées des tableaux `k` des propriétés
animées (`a: 1`) ; `maxVertices` les sommets `v` des tracés, à chaque état d'un tracé animé, jamais leurs
poignées `i` et `o`. Les formes d'un calque sont au niveau 1, les enfants d'un groupe un niveau plus bas,
et un groupe plus profond que `maxDepth` est refusé à son chemin. Chaque borne est comprise : `cases` porte
un film admis à la borne de la boucle, de l'entrée, des images clés et des deux poids, et un film refusé
juste au-delà ; `counting` fait de même pour les pièces, les sommets et la profondeur.

## Rejeu

`__tests__/sticker-asset-format.vectors.test.ts` les rejoue. `MeeshySDK` et `apps/android` les rejouent par
chemin relatif.
