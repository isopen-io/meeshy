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

Conséquence pour un créateur : à terme il n'a pas à connaître Lottie, l'outil de dépôt tournera le film depuis son dessin (#22860). Aujourd'hui l'outil reçoit le film déjà tourné (voir « L'outil de dépôt »). La passerelle, elle, ne sait pas qui a écrit un film : elle n'admet que le vocabulaire de l'exporteur, et réécrit elle-même ce qu'elle garde (voir « Le dépôt »). Un Lottie écrit à la main dans ce vocabulaire est donc admis ; tout autre est refusé avec ses raisons. Aujourd'hui iOS joue ces films ; le web joue encore le dessin du catalogue, et jouera le film d'un créateur, dont le dessin n'est jamais servi.

## La loi du film

`packages/shared/utils/sticker-film-format.ts` (`judgeStickerFilm`) rend la liste des refus d'un film ; une liste vide l'admet. Le tournage du catalogue, la passerelle et l'outil de dépôt jugent par cette fonction : ce que l'outil admet, la passerelle l'admet, au poids empaqueté près, qu'elle seule connaît.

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

### Ce qu'un lecteur ne saurait pas construire

Un film peut ne porter que des mots admis et rester illisible. La loi refuse donc aussi (`malformed`) ce qu'un lecteur ne saurait pas construire :

- des images clés dont les instants ne se suivent pas dans l'ordre ;
- une couleur qui n'a pas trois ou quatre composantes ;
- un dégradé dont la liste de valeurs ne loge pas ses arrêts (quatre nombres par arrêt de couleur, puis des paires pour l'opacité) ;
- une version qui n'a pas la forme `5.12.0` ;
- un nom de plus de 80 caractères.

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

Un pack dit lui-même quels stickers se complètent : son manifeste déclare `combinations: [{ key, a, b, fusion }]`, trois clés de stickers du pack par combinaison (#22861). Le dépôt est refusé, avec l'endroit fautif, si un rôle ne nomme aucun sticker du pack, si la fusion est l'une de ses moitiés ou un Instant, si une clé est prise deux fois, ou si deux stickers sont déjà réunis. Une fois le pack publié, ses combinaisons rejoignent la table servie à tout compte inscrit (`GET /api/v1/sticker-combinations`), et y arrivent en six minutes au plus : la passerelle relit ses packs une fois par minute, et un client garde la table cinq minutes, puis la revalide par son empreinte (`ETag`).

Comme pour les films, la relecture d'un pack ne montre pas encore ses combinaisons, et approuver un pack les publierait à tous. Tant que la relecture ne les affiche pas (#22935), le dépôt de combinaisons reste **fermé** : une proposition qui en déclare une rend `422 STICKER_PACK_COMBINATIONS_CLOSED`, et rien n'est gardé. Le drapeau est `STICKER_PACK_COMBINATIONS_ENABLED=true`, lu par un seul site (`stickerPackCombinationsEnabled`). La grammaire et ses refus sont décrits dans `docs/product/stickers-a-deux.md`, § « Ce qu'un créateur déclare ».

## L'outil de dépôt

L'éditeur de pack de la boutique (web, « Proposer un pack ») reçoit le film d'un sticker (#22860). Le chemin : déposer l'image, puis « Joindre le film » sur son sticker et choisir le fichier `.json`.

| ce que fait l'outil | pourquoi |
|---|---|
| il juge le film **à l'instant**, dans le navigateur, par `judgeStickerFilm` | le créateur lit le refus avant d'envoyer, pas après |
| il dit chaque refus **sur le sticker en cause**, dans la langue de l'interface, avec l'endroit du film qui fâche (« Où : `layers[0].shapes[2]` ») | les quatorze raisons ont chacune leur phrase, dans les sept langues |
| il **joue** le film admis sur son affiche, et donne sa durée | on voit ce qu'on dépose ; sous « Réduire les animations », l'affiche reste seule |
| il fait du sticker un **animé** dès qu'un film est joint | l'image, fixe, n'est plus que l'affiche |
| il ne propose pas de film à un **Instant**, et le dit si l'on en coche un qui en porte un | un Instant écrit du texte sur son image, il ne se filme pas |
| il n'envoie rien tant qu'un film est refusé | les fichiers d'un pack sont gardés tous, ou aucun |
| il ne propose « Joindre le film » que **là où le dépôt de films est ouvert** : la boutique le demande à la passerelle (`GET /api/v1/sticker-packs/submissions/rules`), et sans réponse lisible elle le tient pour fermé | un contrôle qui mène toujours à un refus n'est pas offert |
| il garde ses couleurs **hors d'une conversation** : ouvert depuis les réglages, où aucune conversation ne pose d'accent, il retombe sur la couleur de marque | « Envoyer à la relecture » s'y écrivait en blanc sur du vide |
| il reçoit les **stickers à deux** d'un pack : sous les stickers, « Stickers à deux » ajoute une combinaison, et trois listes y choisissent la première moitié, la seconde et le résultat parmi les stickers du brouillon (#22861) | le créateur ne tape aucune clé : il désigne ses stickers, et l'outil écrit `combinations` |
| il montre la combinaison telle qu'elle se lira, « A + B = résultat », par les images déposées | on voit ce qu'on déclare avant de l'envoyer |
| il dit chaque refus **sur la combinaison en cause** : un rôle vide, le même sticker pris deux fois, un résultat Instant, deux stickers déjà réunis | c'est le validateur de la passerelle, joué dans le navigateur |
| il ne propose la section que **là où le dépôt de combinaisons est ouvert**, par la même lecture que pour les films, et à partir de deux stickers | même règle : pas de contrôle qui mène à un refus |

Le fichier part sous le nom `<clé du sticker>.json`, que le manifeste désigne par `film`. Un fichier de plus de 512 Ko n'est pas lu. Le poids du paquet `.lottie` n'est connu qu'une fois le film empaqueté : c'est la passerelle qui le pèse, et son refus revient en une phrase (« Un film a été refusé »), comme le dépôt fermé et l'envoi trop fréquent.

Une combinaison porte un nom que l'outil donne lui-même (`duo-1`, `duo-2`, le premier libre) : il est publié sous `<nom du pack>.duo-1` et personne ne le lit. Retirer un sticker du brouillon ne retire pas la combinaison qui le nommait : elle devient incomplète, l'outil le dit sur elle, et rien ne part tant qu'elle l'est.

Ce que l'outil ne fait pas encore, chacun dans #22860 : tourner le film depuis un dessin SVG, et mesurer qu'aucune pièce ne sort du cadre pendant le mouvement. Compléter la moitié d'un autre créateur est le lot #22874, qui attend la décision #22876.

## Le dépôt : ce que la passerelle reçoit, et ce qu'elle garde

Un pack se propose par `POST /api/v1/sticker-packs/submissions` (multipart) : le manifeste, une image par sticker et, pour un sticker animé, **le JSON de son film**.

| dans le manifeste | ce que c'est |
|---|---|
| `asset` | l'image du sticker. Elle reste l'**affiche** du film et le repli de toute application qui ne le lit pas |
| `film` | le nom du fichier JSON joint. Réservé au genre `cinematic` ; ailleurs, le manifeste est refusé (`film-forbidden`) |

Ce que la passerelle fait d'un film, dans cet ordre :

1. elle pèse le fichier **avant** de le lire ;
2. elle le lit, et le juge **une fois** par la loi ci-dessus ;
3. elle le **réécrit** sous la forme qu'elle garde : canonique, **ses noms vidés**, nommé par la clé de son sticker. Un nom ne sert à aucun lecteur, et c'est le seul texte libre que le vocabulaire admette : un film gardé ne porte donc aucun texte que personne n'a relu ;
4. elle pèse **ce film réécrit**, pas le fichier tendu : une source écrite court (`1e-6`) ne passe pas sous la borne ;
5. elle l'**empaquette elle-même** en `.lottie`, et pèse le paquet réellement écrit. Ce qui est gardé ne porte que ce qui a été jugé, comme une image est ré-encodée avant d'être gardée.

Juger un film coûte du calcul, et la passerelle sert du temps réel pendant ce temps. Elle rend donc la main entre chaque étape, ne juge qu'**un film à la fois** toutes propositions confondues, et borne ce qu'un compte peut lui demander :

| borne | valeur | réponse au-delà |
|---|---|---|
| propositions par compte | 10 par 10 minutes | `429 RATE_LIMITED` |
| poids de tous les films d'une proposition (`CREATOR_PACK_FILMS_MAX_JSON_BYTES`) | 24 Mo | `413 STICKER_PACK_TOO_LARGE` |
| poids de la proposition entière, images et films | 60 Mo | `413 STICKER_PACK_TOO_LARGE` |

Un film refusé rend `422 STICKER_PACK_FILM_REFUSED`, avec la clé du sticker (`key`) et la liste des refus (`refusals`, chacun avec sa raison, son chemin, et dans `found` ce qui a été lu : une mesure, ou le mot que le format ne connaît pas). Rien n'est gardé de la proposition : les fichiers d'un pack sont écrits tous, ou aucun.

### Le dépôt de films est fermé tant que la relecture ne joue pas le film

La relecture d'un pack montre aujourd'hui l'affiche de chaque sticker, pas son film. Un modérateur approuverait donc un film que personne n'a regardé, et ce film serait ensuite public et immuable. Tant que la relecture ne le joue pas (#22935), le dépôt de films reste **fermé** : une proposition qui nomme un film rend `422 STICKER_PACK_FILMS_CLOSED`, et rien n'est gardé. Un pack sans film se propose comme avant.

L'ouverture est un drapeau d'environnement de la passerelle, `STICKER_PACK_FILMS_ENABLED=true`, lu par un seul site (`stickerPackFilmsEnabled`). Il s'ouvre sur le staging d'abord. Un client lit l'état des deux dépôts, films et combinaisons, par `GET /api/v1/sticker-packs/submissions/rules` (`{ films, combinations }`, compte inscrit, jamais gardé en cache).

Un film admis est servi avec son sticker, dans un champ `film` que les anciennes applications ignorent :

| champ | sens |
|---|---|
| `fileUrl` | le `.lottie`, lisible dès la proposition par son auteur et les modérateurs |
| `src` | son adresse dans le magasin, `GET /api/v1/pack-assets/<sha16>.lottie`, annoncée une fois le pack publié |
| `sha256`, `bytes` | l'empreinte et le poids du paquet ; une application vérifie l'empreinte après téléchargement |
| `frames`, `loopFrom` | la durée du film et l'image où sa boucle commence |

**iOS joue ce film (#22862).** Il ne lit que le film d'un pack publié, par `src` : il le télécharge une fois, vérifie l'empreinte entière (`sha256`), le garde sur l'appareil sous son nom d'empreinte, et le joue dans la feuille et dans le fil à la place de l'image, qui reste son affiche. Un film dont les octets ne sont pas ceux annoncés, ou plus lourd que quatre fois la borne d'un film de créateur, ne se joue pas. Détail : `docs/product/stickers-a-deux.md` § « Les packs de créateurs dans iOS ».

Le film suit le compte qui l'a proposé : il sort dans son export, et part avec une proposition non publiée quand le compte est effacé.

## Ce que la loi ne juge pas, et qui le juge

- **Le cadre dessiné.** Qu'aucune pièce ne sorte du cadre pendant le mouvement se mesure en jouant le film. L'outil de dépôt le mesure dans le navigateur du créateur, et la relecture du pack le voit. La passerelle ne le remesure pas : un film qui déborde est un sticker coupé, pas un danger.
- **Le paquet.** Aucun paquet d'un tiers n'est jamais ouvert : le créateur dépose le JSON du film, et c'est la passerelle qui écrit le `.lottie` (voir « Le dépôt »).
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
| la porte d'entrée d'un film déposé | `services/gateway/src/services/stickers/stickerFilm.ts` |
| l'empaqueteur `.lottie` de la passerelle | `services/gateway/src/services/stickers/dotLottie.ts` |
| l'ouverture du dépôt de films | `services/gateway/src/services/stickers/stickerFilmsFlag.ts` (`STICKER_PACK_FILMS_ENABLED`, #22935) |
| l'ouverture du dépôt de combinaisons | `services/gateway/src/services/stickers/stickerCombinationsFlag.ts` (`STICKER_PACK_COMBINATIONS_ENABLED`, #22935) |
| l'éditeur de pack, son film et ses combinaisons | `apps/web/src/components/sticker-pack-submit.tsx`, `sticker-pack-film-row.tsx`, `sticker-pack-duos.tsx`, sur le brouillon `apps/web/src/lib/sticker-packs/draft.ts` |
| la table des combinaisons des packs publiés | `services/gateway/src/services/packs/stickerPackCombinations.ts`, servie par `services/gateway/src/routes/sticker-combinations.ts` |
| le contrat du manifeste et du film servi | `packages/shared/types/sticker-pack.ts`, `packages/shared/types/sticker-pack-asset.ts` |
| le garde « rien ne sort du cadre » | `apps/web/scripts/check-sticker-envelope.mjs` |
| les stickers à deux et les combinaisons | `docs/product/stickers-a-deux.md` |
