# Le format ouvert d'un sticker animé

> Ce document décrit ce qu'un créateur dépose pour proposer un sticker animé, et ce que Meeshy accepte. L'état des lots vit dans les issues (#22860 à #22862, #22874), jamais ici.

## En une phrase

Un créateur **dessine** un SVG animé ; Meeshy en tire un **film** vectoriel, le même pour toutes les applications ; et une **loi** unique dit ce qu'un film a le droit de contenir, pour le catalogue de Meeshy comme pour le pack d'un créateur.

## Ce qu'un créateur dessine

| règle | pourquoi |
|---|---|
| un cadre carré de **240 × 240** | tous les stickers se posent à la même échelle dans la feuille et dans la conversation |
| des pièces animées par leur **transformation** (déplacer, tourner, agrandir, incliner), leur **opacité** et leurs **tirets** (un trait qui se dessine) | ce sont les mouvements qu'un film vectoriel rejoue sans perte |
| une **boucle de six secondes au plus**, dont chaque durée divise la boucle | la boucle se referme sans à-coup ; des durées qui ne se divisent pas donnent un film « à couture » |
| **rien ne sort du cadre**, ni au repos ni pendant le mouvement | un sticker coupé par son cadre est refusé (règle du catalogue, #22839) |
| **aucun script, aucune ressource externe** : ni image, ni police, ni lien | un sticker est une donnée que chacun reçoit de n'importe qui |
| le texte est **vectorisé** ; la légende d'une fusion n'est pas dans le dessin | chaque client écrit la légende dans la langue du lecteur |

Un filtre, un masque ou un détourage animé ne se filment pas : le dessin est refusé avec sa cause, comme pour le catalogue.

## Ce qui voyage : le film

Le dessin ne voyage pas. Ce qui est déposé, relu, installé et joué est un **film** : un Lottie vectoriel empaqueté (`.lottie`), à 30 images par seconde.

Le film est toujours **écrit par l'exporteur de Meeshy** (`apps/web/scripts/sticker-lottie/`). L'exporteur n'interprète pas l'animation : il la **mesure**. Le navigateur joue le dessin, l'exporteur relève à chaque image la place et l'opacité de chaque pièce, puis garde le minimum d'images clés qui retrace la mesure. Le film est ensuite **jugé** contre le dessin, sur fond clair et sur fond sombre ; un film qui s'en écarte n'est pas gardé.

Conséquence pour un créateur : il n'a pas à connaître Lottie. Un Lottie déposé tel quel suivra le même chemin, rejoué puis mesuré, pour que le film gardé soit toujours celui de l'exporteur. Aujourd'hui iOS joue ces films ; le web joue encore le dessin du catalogue, et jouera le film d'un créateur, dont le dessin n'est jamais servi.

## La loi du film

`packages/shared/utils/sticker-film-format.ts` (`judgeStickerFilm`) rend la liste des refus d'un film ; une liste vide l'admet. Le tournage du catalogue juge déjà par cette fonction ; l'outil de dépôt et la passerelle jugeront par elle (#22860).

### Le vocabulaire admis

C'est une liste **blanche** : ce qui n'y est pas est refusé.

| niveau | ce qui est admis |
|---|---|
| le film | sa version, sa cadence, son début à zéro, sa durée, son cadre, son nom, ses calques, et au plus un repère « boucle » |
| un calque | un calque de **formes**, sa transformation, ses pièces, et l'ombre de sa découpe |
| une pièce | groupe, tracé, ellipse, rectangle, fond, trait (avec ses tirets), dégradé de fond, dégradé de trait, découpe d'un trait, transformation |
| une propriété | une valeur fixe, ou des images clés avec leurs deux poignées d'accélération |
| un effet | **un seul** : l'ombre de la découpe, à ses six réglages |

Ne sont **pas** dans le vocabulaire, donc refusés : les expressions, les images et toute ressource, les polices et les calques de texte, les précompositions, les calques nuls et les aplats, les masques et les caches, le temps remappé, la parenté entre calques, la 3D, les répéteurs et les autres modificateurs de forme, tout autre effet.

### Les bornes d'un créateur

`CREATOR_STICKER_FILM_BOUNDS`. Elles viennent d'une mesure : les 2 020 films du catalogue, le 2026-12-08.

| borne | créateur | le catalogue, mesuré |
|---|---|---|
| cadre | 240 × 240 | 216 à 292 (dessins d'avant le cadre commun, ou agrandis pour ne rien couper) |
| cadence | 30 images par seconde | 30 |
| boucle | 180 images (6 s) | 180 au plus |
| entrée d'une fusion | 60 images (2 s) | 48 au plus |
| poids empaqueté | 64 Ko | 44 Ko au 99e centile, 78 Ko au plus |
| poids déplié | 512 Ko | 293 Ko au 99e centile, 808 Ko au plus |
| calques | 4 | 2 |
| pièces | 1 500 | 1 286 au plus |
| images clés | 2 500 | 2 043 au plus |
| points de tracé | 36 000 | 32 252 au plus |
| emboîtement | 12 niveaux | 8 |
| plus grande coordonnée | 4 096 | 1 229 |

Le catalogue se juge par les mêmes règles, avec un cadre et un poids plus larges (`CATALOGUE_FILM_BOUNDS`, `apps/web/scripts/sticker-lottie/film-format.ts`).

### Les refus, et ce qu'ils disent au créateur

Chaque refus porte une **raison**, un **chemin** dans le film, et quand c'est utile ce qui a été trouvé et la limite. Les raisons sont une liste fermée (`STICKER_FILM_REFUSAL_REASONS`) : chaque client les dit dans la langue du créateur.

| raison | ce qu'elle veut dire |
|---|---|
| `expression` | le film porte un script |
| `external-asset` | le film embarque ou va chercher une image, une police, une précomposition |
| `unknown-layer` | un calque qui n'est pas un calque de formes |
| `unknown-shape` | une forme hors du vocabulaire |
| `unknown-effect` | un effet autre que l'ombre de la découpe |
| `unknown-key` | une clé hors du vocabulaire (masque, cache, parenté, tangente de trajectoire…) |
| `frame` | le cadre n'est pas le bon, ou n'est pas carré |
| `rate` | la cadence n'est pas celle du catalogue |
| `too-long` | la boucle ou l'entrée dépasse sa durée |
| `too-heavy` | le film dépasse son poids ; il n'est alors même pas parcouru |
| `too-complex` | trop de calques, de pièces, d'images clés, de points, ou un emboîtement trop profond |
| `out-of-range` | un nombre infini, ou hors de l'échelle d'un sticker |
| `marker` | un repère qui n'est pas « boucle », hors du film, ou en double |
| `malformed` | une valeur qui n'a pas la forme attendue (une coordonnée vide, une propriété sans valeur…) |

La liste rendue est plafonnée à 24 refus, et le travail est borné : un film hostile ne coûte pas plus qu'un film honnête.

## Une fusion

Le film d'une fusion a deux temps : une **entrée** jouée une fois, où les deux moitiés se rejoignent, puis la **boucle**. Le repère `boucle` dit où la boucle commence. Sans repère, tout le film est la boucle. Voir `docs/product/stickers-a-deux.md`.

## Ce que la loi ne juge pas, et qui le juge

- **Le cadre dessiné.** Qu'aucune pièce ne sorte du cadre pendant le mouvement se mesure en jouant le film. L'outil de dépôt le mesure dans le navigateur du créateur, et la relecture du pack le voit. La passerelle ne le remesure pas : un film qui déborde est un sticker coupé, pas un danger.
- **Le paquet.** Un `.lottie` est un zip. L'ouvrir sans se faire piéger (taille dépliée annoncée, deux entrées et pas une de plus) est l'affaire de la passerelle qui le reçoit.
- **Le sens.** Le titre, les mots-clés et l'humeur d'un sticker se relisent, comme le reste d'un pack.

## Ce que la loi a déjà trouvé

Jouée sur le catalogue le jour de son écriture, elle a refusé quatre films d'Instants : ils portaient des coordonnées vides, venues d'une donnée de tracé mal formée que l'exporteur lisait au-delà de l'erreur. iOS refusait ces films en bloc. L'exporteur s'arrête maintenant où le navigateur s'arrête, et le témoin du catalogue joue la loi sur chaque film (#22930).

## Les sources de vérité

| quoi | où |
|---|---|
| la loi du film, ses bornes, ses raisons | `packages/shared/utils/sticker-film-format.ts` |
| ses témoins | `packages/shared/__tests__/sticker-film-format.test.ts` |
| l'exporteur qui écrit le film | `apps/web/scripts/sticker-lottie/` |
| le jugement d'un film du catalogue | `apps/web/scripts/sticker-lottie/film-format.ts`, appelé par `apps/web/scripts/catalogue-films.ts` et par son témoin |
| le garde « rien ne sort du cadre » | `apps/web/scripts/check-sticker-envelope.mjs` |
| les stickers à deux et les combinaisons | `docs/product/stickers-a-deux.md` |
