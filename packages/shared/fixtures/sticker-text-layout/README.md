# `sticker-text-layout/` (#23141, #23144)

Les vecteurs de la mise en page d'une zone de texte de sticker : `layoutStickerText`, `fitStickerText` et
`stickerTextDirection` (`packages/shared/types/sticker-pack.ts`). C'est la loi des Instants, des gabarits
devenus items à zones du pack `meeshy-gabarits`, et de toute zone qu'un tiers dessine
(`packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md`).

`sticker-text-layout.vectors.json` porte quatre parties :

- `constants` : les tables de la loi (interligne, « … », facteurs de poids, chasses, caractères étroits et
  larges, seuil des pleins carrés, espaces, prolongateurs et liants des grappes, glyphes idéographiques,
  plages de droite à gauche, marques de direction, isolats). Un miroir recopie ses tables et les compare à
  celles-ci.
- `layouts` : `{ _label, text, zone, expected: { fontSize, lines, truncated, direction } }`. `fitStickerText`
  rend `expected` quand `truncated` est faux, `null` sinon.
- `clusters` : `{ _label, text, expected }`, les grappes d'un texte (`stickerTextClusters`), dans l'ordre.
- `directions` : `{ _label, text, expected }`, le sens d'un texte (`ltr` ou `rtl`).

Les attendus sont **calculés à part**, par un oracle indépendant de la loi TS qui suit la définition
ci-dessous en double IEEE 754. Ils ne sont jamais générés en exécutant la loi.

## La définition, que chaque miroir suit à la lettre

1. **Un glyphe est un point de code Unicode**, jamais une unité UTF-16 : c'est lui qui porte une chasse
   (règle 2). « 👨‍👩‍👧 » compte cinq glyphes, un accent décomposé en compte deux.

   **Une grappe** est une suite de glyphes que la loi ne coupe jamais, ni entre deux lignes ni au raccourci.
   Le premier glyphe d'un texte commence une grappe ; chaque glyphe suivant prolonge la grappe en cours
   quand :
   - il est de catégorie générale M (Mn, Mc ou Me) : accent décomposé, harakat, point hébreu, signe de
     voyelle indien, sélecteur de variante, « ⃣ » d'un keycap ;
   - ou il tombe dans `constants.clusterExtenders` : U+200C et U+200D, les modificateurs de teint, les
     étiquettes d'un drapeau (U+E0020 à U+E007F), les voyelles et les finales des jamos coréens, U+0E33,
     U+0EB3, U+FF9E et U+FF9F ;
   - ou le glyphe qui le précède tombe dans `constants.clusterJoiners`, qui lie à sa grappe ce qui le suit :
     U+200D (« 👨‍👩‍👧 » reste entier), les viramas qui forment une conjointe (« क्ष »), les jamos coréens
     initiaux, les signes qui se posent devant la grappe suivante (U+0600 à U+0605 devant un nombre, les
     rephas…) ;
   - ou il est un indicateur régional (U+1F1E6 à U+1F1FF) précédé d'un nombre impair d'indicateurs
     régionaux consécutifs : un drapeau est une paire.

   Sinon, il commence une grappe. « 👨‍👩‍👧 » est une grappe de cinq glyphes, « 🇫🇷🇩🇪 » deux grappes de deux,
   « é » décomposé une seule. Ce n'est PAS la segmentation en graphèmes des plateformes (`Intl.Segmenter`,
   `Character` de Swift, `BreakIterator`) : elle change avec leur version d'Unicode, et elle sépare ce que la
   loi garde ensemble, « လာ » (U+101C U+102C, dont la voyelle est de catégorie Mc) ou « a‍b » ; deux vecteurs
   de grappes tombent sous elle. La catégorie M se lit dans les tables Unicode de la plateforme, comme la
   catégorie L de la règle 9, et les vecteurs n'emploient que des marques présentes depuis Unicode 9.0.
2. **La chasse d'un glyphe**, en fraction de la taille de police : l'espace U+0020 vaut 0,34 ; un caractère
   étroit 0,36 ; un caractère large 0,98 ; tout point de code à partir de U+2E80 1,12 ; une capitale de A à
   Z 0,78 ; tout le reste 0,64. Les règles se lisent dans cet ordre. Ces chasses sont COMPTÉES par classe,
   pas mesurées : elles ne majorent pas les polices qui dessinent. Un emoji compte 0,64 quand Apple Color
   Emoji en dessine 1,44 ; « ♥ », « ★ », « Œ » et les capitales accentuées dépassent aussi leur classe, et
   le rendu web ajoute un contour. Un texte qu'elles déclarent tenir peut donc être découpé au dessin.
   #23214 les remplace par une table mesurée sur les polices des trois plateformes, et ces vecteurs sont
   recalculés avec elle.
3. **La largeur d'un texte** se calcule en double précision (IEEE 754, 64 bits) et en trois opérations, dans
   cet ordre : la somme des chasses de gauche à droite depuis zéro, puis le produit par la taille, puis le
   produit par le facteur du poids (`regular` 1, `bold` 1,06, `black` 1,1). Un texte tient quand sa largeur
   est inférieure ou égale à celle de la zone. Deux vecteurs tombent si l'ordre change.
4. **Les espaces** sont exactement le `\s` de JavaScript (`constants.spaces`) : U+FEFF en est, U+0085 n'en est
   pas. Le texte perd ses espaces de tête et de queue, puis se découpe en mots sur toute suite d'espaces. Un
   retour à la ligne saisi n'est qu'un espace.
5. **Les mots** : un mot qui tient seul sur une ligne reste entier. Sinon, il est coupé en morceaux, et
   seulement entre deux UNITÉS : le premier morceau est la plus longue suite d'unités, depuis le début du
   mot, qui tienne SEULE sur une ligne, le suivant la plus longue suite de ce qui reste qui tienne seule sur
   une ligne, et ainsi de suite ; une unité trop large forme un morceau à elle seule.

   Les unités dépendent du tour (règle 7), et se lisent dans les grappes du mot pris seul (règle 1). Au tour
   des MOTS ENTIERS, les unités sont les SEGMENTS du mot : il ne se coupe qu'entre deux grappes qui
   commencent chacune par un glyphe idéographique (`constants.ideographic` : idéogrammes chinois, kanas,
   emojis et drapeaux de U+1F1E6 à U+1FAFF), parce que ces écritures ne séparent pas leurs mots par des
   espaces. « 誕生日 » fait trois segments ; « Merci🙏 », « 축하해요 » (le hangeul sépare ses mots) et « う！ » (« ！ »
   n'est pas idéographique : il reste avec « う ») en font un. Au tour des MOTS COUPÉS, chaque grappe est une
   unité. Une coupe n'entre donc jamais dans une grappe. Des vecteurs tombent si l'on coupe entre deux
   points de code (deux), si l'on ne coupe librement nulle part (trois), dès qu'UN côté est idéographique
   (deux) ou entre deux pleins carrés de la règle 2 (deux).

   La coupe ne regarde jamais la ligne en cours : un mot coupé ne remplit pas la fin de la ligne qui le
   précède, et deux vecteurs tombent si on l'y fait entrer. Puis chaque mot ou morceau, dans l'ordre,
   rejoint la ligne en cours, séparé par un U+0020, si la ligne ainsi allongée tient ; c'est vrai du premier
   morceau d'un mot coupé comme du mot qui suit un morceau, et un vecteur le prouve pour chacun. Sinon, il
   ouvre une ligne. La ligne allongée se mesure comme tout texte, d'une seule somme de gauche à droite :
   continuer la somme de la ligne par l'espace, puis par chaque glyphe du mot, la donne exactement ; ajouter
   à la ligne la somme de l'espace et du mot calculée à part ne la donne pas, et deux vecteurs le prouvent.
6. **Les lignes disponibles** à une taille : `min(maxLines, floor(hauteur / (taille × 1,2)))`, en double
   précision (IEEE 754, 64 bits) et dans cet ordre : le produit de la taille par 1,2, puis le quotient de la
   hauteur par ce produit, arrondi à l'entier inférieur. Sur les zones du contrat, le résultat est alors
   exactement `floor(5 × hauteur / (6 × taille))`. En simple précision (`taille * 1.2f` de Kotlin ou de
   Swift), 1,2 vaut 1,2000000476837158 : l'interligne sort plus grand, et 94 couples de hauteur et de taille
   du contrat y perdent une ligne. Deux vecteurs le prouvent.
7. **La taille**, en deux tours. Au tour des MOTS ENTIERS, de `maxFontSize` à `minFontSize`, de un en un, la
   première taille où toutes les lignes tiennent et où il n'en faut pas plus que de lignes disponibles, les
   unités étant les segments (règle 5). Si aucune ne convient, le tour des MOTS COUPÉS reprend de
   `maxFontSize` à `minFontSize` avec les grappes pour unités. Un mot n'est donc coupé ailleurs qu'entre
   deux idéogrammes que si aucune taille ne pose le texte en mots entiers : « Merci » se pose entier à 55
   plutôt que coupé en « Me » puis « rci » à 96. Huit vecteurs tombent si la plus grande taille gagne en un
   seul tour, et quatre si le second tour manque. Une taille qui n'offre aucune ligne est sautée, même pour
   un texte vide. Si `minFontSize` dépasse `maxFontSize`, aucune taille n'est essayée.

   Un miroir peut écarter une taille sans la mettre en page quand aucune ligne ne pourrait tenir (son plus
   large glyphe déborde seul, ou la somme des chasses de ses MOTS, espaces exclus, mise à la taille et au
   poids, dépasse la largeur de la zone multipliée par le nombre de lignes disponibles), à l'un et l'autre
   tour, mais seulement à une taille positive ou nulle et avec une marge d'arrondi : des morceaux qui
   remplissent chacun leur ligne au pixel près tiennent, et un vecteur le prouve. Les espaces n'entrent pas
   dans cette somme, parce que celui qui sépare deux mots posés sur deux lignes n'occupe aucune ligne ; deux
   vecteurs tombent si on les y compte.
8. **Le raccourci**, quand aucune taille ne convient, à aucun des deux tours : les grappes du texte sans ses
   espaces de tête et de queue (règle 1), du plus long début (toutes sauf la dernière) au plus court (une
   seule), chacun privé de ses espaces de queue et suivi de « … », mis en page par les règles 4 à 7 : « … »
   se colle au dernier mot gardé, jamais après un espace, et un vecteur le prouve ; un drapeau ou une
   famille n'est jamais gardé à moitié, et un vecteur tombe si l'on raccourcit point de code par point de
   code. Le premier qui tient gagne, marqué `truncated`. Aucun ne tient :
   `{ fontSize: minFontSize, lines: [], truncated: true }`.
9. **Le sens** (`direction`) est celui du texte ENTIER, même raccourci : le premier caractère qui décide,
   hors d'un isolat, donne le sens. Un isolat va d'un U+2066, U+2067 ou U+2068 au U+2069 qui le ferme ; les
   isolats s'emboîtent, un U+2069 sans isolat ouvert ne ferme rien, un isolat jamais fermé court jusqu'au
   bout du texte. Décident : une lettre, c'est-à-dire un point de code de catégorie générale L (Lu, Ll, Lt,
   Lm, Lo), de droite à gauche s'il tombe dans `constants.rtlRanges`, de gauche à droite sinon ; U+200E (de
   gauche à droite) ; U+200F et U+061C (de droite à gauche). Rien ne décide : de gauche à droite.

   Ce n'est PAS la règle P2/P3 d'Unicode, qui lit la classe bidi : un drapeau (classe L), « ؟ » (classe
   AL) et « Ⅻ » (classe L), forts pour elle, ne décident pas ici, et « ʹ » (U+02B9, catégorie Lm), neutre
   pour elle, décide ; quatre vecteurs tombent sous la classe bidi. Ce n'est pas non plus la propriété
   Alphabetic, qui compte « Ⅻ » (catégorie Nl) parmi les lettres ; un vecteur tombe sous elle. Un miroir
   n'emploie donc ni `Character.getDirectionality` (Android), ni `NSWritingDirection.natural` (Apple), ni
   `dir="auto"` (web), ni `Character.isLetter` de Swift, qui lit la propriété Alphabetic : il teste la
   catégorie générale (`/\p{L}/u`, `Character.isLetter(int)` de Java et Kotlin,
   `properties.generalCategory` de Swift).

   Les lignes restent dans l'ordre logique ; c'est au rendu de les poser dans ce sens. La catégorie L se lit
   dans les tables Unicode de la plateforme ; les vecteurs n'emploient que des lettres présentes depuis
   Unicode 9.0, pour que toutes les plateformes visées les lisent pareil.

## La police d'une zone (#23530)

Une zone peut déclarer une police (`zone.font`), un identifiant de `constants.zoneFonts` : la police dans
laquelle le rendu l'écrit, servie sous `/stickers/catalogue/<file>`, à la graisse `weight` (axe `wght`) quand
elle est variable. Un identifiant que la table ne porte pas vaut une zone SANS police, et les règles 2 et 3
s'appliquent telles quelles. Une police connue change deux choses, et seulement deux :

- **La chasse d'un glyphe** se lit dans sa classe, dans cet ordre : l'espace U+0020 (`space`), les étroits de
  la règle 2 (`narrow`), ses larges plus `constants.zoneFontWide` (`wide`), `constants.zoneFontCapitals`
  (`capital`), `constants.zoneFontSmalls` (`small`), `constants.zoneFontSymbols` (`symbol`). Un glyphe hors de
  ces classes, que la police ne dessine pas, garde la chasse de la règle 2.
- **La largeur** de la règle 3 n'a pas de troisième opération : les chasses d'une police sont mesurées à sa
  graisse, le facteur du poids vaut 1.

`apps/web/scripts/sticker-zone-fonts/run.ts` mesure la table dans les fichiers : la chasse d'une classe est la
plus grande de ses glyphes (un glyphe absent de la police compte sa chasse de la règle 2), arrondie au
millième supérieur. Les vecteurs à police sont calculés à part, comme les autres.

## Qui les rejoue

- `packages/shared/__tests__/sticker-text-layout.vectors.test.ts`, qui vérifie aussi, sur tous les points de
  code, que les tables de `constants` sont celles de la loi, et que chaque lecture de travers que ces règles
  ont laissée possible fait tomber au moins un vecteur : grappes lues par la plateforme, sans les
  prolongateurs, sans les liants, sans les paires de drapeaux ou par la seule catégorie Mn ; coupe entre
  deux points de code ; coupe libre nulle part, dès qu'un côté est idéographique ou entre deux pleins
  carrés ; plus grande taille en un seul tour, second tour absent ; morceaux qui remplissent la ligne en
  cours, premier morceau ou mot suivant qui n'entrent jamais sur la ligne d'un morceau ; interligne en
  simple précision ; borne qui compte les espaces ; raccourci point de code par point de code, espace laissé
  devant « … » ; sens lu dans la classe bidi ou dans la propriété Alphabetic. Une phrase qui laisse une
  lecture de plus s'y ajoute avec son vecteur.
- Le miroir Swift de MeeshySDK (`StickerTextLayout.swift`, `StickerTextLayoutVectorTests.swift`), polices de
  zone comprises. Le miroir Kotlin de `apps/android`, par chemin relatif, quand il portera la loi.
