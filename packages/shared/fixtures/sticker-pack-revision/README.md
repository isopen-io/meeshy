# `sticker-pack-revision/` (#23141, #23143)

Les vecteurs du manifeste d'une version de pack de stickers : `readStickerPackRevision`,
`stickerAssetFile` et `stickerAssetPath` (`packages/shared/types/sticker-pack-revision.ts`). La passerelle
juge un manifeste avant de le publier, chaque client avant de l'afficher, par la même loi
(`packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md`,
§ 2 et § 3).

`sticker-pack-revision.vectors.json` porte :

- `limits` : TOUS les plafonds du manifeste (`STICKER_PACK_REVISION_LIMITS`), ceux qu'il prend à
  `content-pack.ts`, `pack-publisher.ts`, `sticker-pack.ts` et `sticker-ref.ts` compris. Un miroir compare les
  siens à ceux-ci, par égalité : un plafond qui change change les vecteurs.
- `assetMaxBytes` : le poids au plus d'une variante, par format (`STICKER_ASSET_MAX_BYTES`).
- `text.whitespace` : les plages de points de code par lesquelles aucun texte ne commence ni ne finit, en
  hexadécimal, bornes comprises.
- `reservedSlugs` : les slugs qu'aucun pack de stickers ne prend. Un miroir compare sa liste à celle-ci.
- `base` : un manifeste valide d'un pack de tiers, avec deux catégories, quatre items dont trois rangés dans
  une catégorie, deux formats et une combinaison.
- `read` : `{ _label, input? | patch?, expected }`. Chaque refus n'y porte qu'une violation.
- `order` : `{ _label, patch, expected }`, des manifestes à plusieurs violations, dites dans l'ordre fixe.
- `capacity` : un manifeste et un item, pour rejouer `limits.minItems` et `limits.maxItems` : N copies de
  l'item (clés `k-0`, `k-1`…) sont admises pour N égal à chacun des deux ; une de plus que `maxItems` ou une
  de moins que `minItems` rend `[{ path: 'items', code: 'invalid' }]`.
- `assetPath` : `{ _label, variant, expected }`, l'adresse d'un actif.

Les attendus sont **écrits à la main** d'après la définition ci-dessous, jamais obtenus en exécutant la loi
TS. Un caractère qui ne montre rien, ou qui retourne le texte (U+202E), y est écrit échappé (`\u202e`) : il
se voit à la lecture du fichier.

## Rejouer un cas

L'entrée d'un cas est `input` quand la clé est présente (même `null`). Sinon, c'est une copie de `base`
modifiée par `patch`, opération par opération :

- `{ set: chemin, value }` pose la valeur. Un indice égal à la longueur du tableau ajoute en fin ;
- `{ delete: chemin }` retire la clé d'un objet ; il ne vise jamais un élément de tableau.

`expected` vaut `{ ok: true, revision }`, la copie lue, ou `{ ok: false, problems: [{ path, code }] }`.
`path` suit le manifeste (`items.2.variants.1.lang`), vide pour le manifeste entier.

## La définition

1. **La forme.** Un champ que la forme refuse rend `invalid`, et rien d'autre : aucun invariant n'est jugé.
   Quand plusieurs champs sont refusés, l'ordre de leurs problèmes n'est pas fixé.
   Chaque borne est comprise : une valeur égale à une borne passe la forme, et `read` porte un cas au
   plafond pour chacune (`capacity` pour celui des items). Ce cas est admis, sauf là où un invariant juge
   la même valeur : un poids de 2³¹ − 1 octets dépasse `assetMaxBytes` (`variant-too-heavy`), et une zone
   posée à `x` ou à `y` = 512 sort de la toile (`zone-outside`).
   - `pack` : un slug de pack, `^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`, 24 caractères au plus ; `rev` : un
     entier de 1 à 2³¹ − 1.
   - `publisher` : `{ slug, name, verified, official }`, un slug de la même forme, 40 caractères au plus, et
     un nom de 60.
   - `names` : un nom (40) et une description (280) par langue des sept. Le français est exigé.
   - `price` : un entier de 1 à 10 000 ; `null` ou absent vaut gratuit.
   - `categories` : une LISTE de 100 catégories au plus, chacune `{ key, labels }` : une clé de la forme d'une
     clé de combinaison (`^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`, 32 au plus : ni capitale ni point, qu'admet
     une clé d'item) et ses libellés (40 par langue, français exigé). Absente, la liste vaut `[]` ; nulle,
     elle est refusée, comme une catégorie d'item nulle : contrairement au prix, `null` n'y vaut pas absent.
   - `items` : de `STICKER_PACK_LIMITS.minItems` à `maxItems`. Au-delà du plafond, le manifeste est refusé
     sans être parcouru : `[{ path: 'items', code: 'invalid' }]`.
   - un item : `key` (`^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$` sans « .. », 64 au plus), `titles`
     (80 par langue, français exigé), `alt` (32), `meaning` (`{ mood?, category?, keywords?, moment? }`,
     `category` de la forme d'une clé de catégorie, 24 mots-clés de 64 par langue), `variants` (1 à 8) et
     `zones` (0 à 3).
   - une variante : `lang` (une langue des sept ou `*`), `format` (`lottie` ou `webp`), `sha256`
     (64 caractères hexadécimaux minuscules) et `bytes` (un entier de 1 à 2³¹ − 1).
   - une carte de langue (`names`, `labels`, `titles`, `keywords`) n'a pour clés que des langues des sept.
     Une clé `__proto__` est une clé comme une autre : elle est refusée (`invalid`, à son chemin).
   - une zone : la `StickerTextZone` complète, sans valeur par défaut : `slot` (`^[a-z][a-zA-Z0-9]*$`, 32),
     `label` (24), `box` (des entiers : `x` et `y` de 0 à 512, `width` et `height` de 32 à 512),
     `defaultText` (60), `maxLength` (1 à 60), `maxLines` (1 à 3), `minFontSize` et `maxFontSize` (14 à 96),
     `color` (`^#[0-9a-fA-F]{6}$`), `weight` (`regular`, `bold`, `black`) et `align` (`start`, `center`,
     `end`).
   - une combinaison : `key` (`^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`, 32), puis `a`, `b` et `fusion`, des clés
     d'item. 40 combinaisons au plus.
2. **Un texte** (nom, description, libellé d'une catégorie, titre, repli, mot-clé, nom d'éditeur, libellé et
   texte par défaut d'une zone) suit la loi des textes d'une référence, celle d'un texte qui montre quelque
   chose (`isFilledStickerText`, `fixtures/sticker-ref/` : au plus N unités UTF-16, aucun point de code de
   `ranges.textForbidden`, une balise seulement dans un drapeau de `subdivisionFlags`, jamais fait des seuls
   points de code de `ranges.textBlank`). Un manifeste ne publie ainsi aucun texte qu'une référence
   refuserait, et un miroir reprend la fonction qu'il a déjà écrite pour elle. Le texte ne commence ni ne
   finit, en plus, par un point de code de `text.whitespace`. Rien ne le retouche : il est admis ou refusé.
3. **Les invariants**, dans cet ordre :
   - `reserved-slug` : un slug de `reservedSlugs`, les segments d'adresse de l'API des packs (`submissions`,
     `pending`, `installed`, `mine`, `favorites`, `shop`) puis les noms que prend la référence (`user`,
     `emoji`, `klipy`) ;
   - `duplicate-category` : chaque catégorie dont la clé répète celle d'une catégorie précédente, au chemin
     de sa clé (`categories.2.key`). Une clé déclarée deux fois reste déclarée ;
   - `duplicate-key` : chaque item dont la clé répète celle d'un item précédent. Ailleurs, une clé nomme le
     PREMIER item qui la porte ;
   - puis item par item, sa catégorie : `unknown-category`, au chemin `items.N.meaning.category`, quand
     aucune catégorie du manifeste n'a cette clé ;
   - ses variantes : `missing-any-variant`, au chemin de la liste, quand aucune n'a la
     langue `*`. Chaque item en a une : seule, elle sert tout le monde ; à côté de variantes de langue, elle
     sert le lecteur dont l'item ne parle pas la langue, et peut avoir l'empreinte de l'une d'elles. Puis
     variante par variante : `duplicate-variant` (la langue répète celle d'une variante précédente), puis
     `variant-too-heavy` (au-delà de `assetMaxBytes` pour son format), puis `asset-address-collision`, au
     chemin de la variante (`items.2.variants.1`). **Une adresse (point 5) ne désigne qu'un actif** : la
     PREMIÈRE variante du manifeste qui la porte, items dans l'ordre puis variantes dans l'ordre, la lie à
     son empreinte et à son poids, et toute autre variante à cette adresse doit avoir les deux. Chacune se
     compare à cette première, jamais à la précédente. Deux variantes qui partagent un actif sont admises :
     deux items, ou la variante `*` qui reprend celle d'une langue. Deux empreintes qui commencent par les
     mêmes seize caractères sous deux formats ont deux adresses ;
   - et ses zones : `duplicate-slot`, au nom de chaque zone qui répète celui d'une zone précédente ; puis
     `zones-overlap`, à la boîte de chaque zone qui chevauche au moins une zone précédente, une fois par
     zone ; puis zone par zone `zone-outside`, `font-range` (`minFontSize` plus grand que `maxFontSize`) et
     `default-too-long` (`defaultText` plus long que `maxLength`, en unités UTF-16). Deux boîtes `a` et `b`
     se chevauchent quand `a.x < b.x + b.width`, `b.x < a.x + a.width`, `a.y < b.y + b.height` et
     `b.y < a.y + a.height` : deux zones qui se touchent ne se chevauchent pas. Une zone est hors de la toile
     quand `x + width > 512` ou `y + height > 512` : une zone au bord y est. Une zone qui n'a aucun de ces
     trois problèmes doit loger ses textes selon `fitStickerText` (`fixtures/sticker-text-layout/`) :
     `default-overflows` quand son texte par défaut ne tient pas, puis `longest-overflows` quand « M »
     répété `maxLength` fois ne tient pas ;
   - enfin les combinaisons : `combination-unknown-item` pour chaque rôle qui ne nomme aucun item du
     manifeste, combinaison par combinaison, rôles `a`, `b` puis `fusion`. S'il n'y en a aucun,
     `combination-fusion-has-zones` pour chaque fusion dont l'item a des zones, dans l'ordre des
     combinaisons (une fusion s'affiche d'elle-même, et personne n'en a écrit les zones). Puis, après eux
     tous, les refus de la table que lisent les clients (`stickerCombinationTable`), dans l'ordre des
     combinaisons : une moitié en combinaison 0 et une fusion à zones en combinaison 1 rendent d'abord la
     fusion à zones, puis la moitié. La table juge les combinaisons une à une et ne dit qu'un
     refus par combinaison, le premier de : `combination-fusion-is-a-half` (la fusion est `a` ou `b`),
     `duplicate-combination-key` (la clé d'une combinaison qu'elle a admise), `combination-pair-taken` (la
     paire, dans un sens ou dans l'autre, d'une combinaison qu'elle a admise). Une combinaison qu'elle refuse
     ne prend ni sa clé ni sa paire. Une fusion à zones n'est pas un refus de la table : sa combinaison prend
     sa clé et sa paire, et peut recevoir en plus un refus de la table.
4. **La copie** ne porte que les champs connus. `categories`, `zones` et `combinations` absents valent `[]`,
   et `meaning.keywords` absent vaut `{}`. Un prix `null` ou absent ne figure pas, ni une catégorie d'item
   absente. Une humeur hors de `STICKER_MOODS` ou un moment illisible (`stickerMomentDimensionOf`)
   s'effacent, sans refuser l'item.
5. **L'adresse d'un actif** : `/api/v1/pack-assets/<16 premiers caractères de sha256>.<format>`. Elle ne
   garde que 64 bits de l'empreinte : un éditeur obtient deux images valides à la même adresse en quelques
   milliards d'essais, qu'il calcule chez lui. Le juge refuse donc deux actifs à la même adresse dans un
   manifeste (point 3, `asset-address-collision`), et ce qu'il ne voit pas d'un manifeste à l'autre est écrit
   plus bas, dans « Ce que le juge ne décide pas ».

## La catégorie d'un item

C'est celle que lit la loi de recherche (`utils/sticker-search.ts`, `StickerCatalogueEntry.c`) : la variété
des suggestions, deux stickers au plus par catégorie, et le libellé de la fiche d'un sticker. Ce n'est pas le
pack : le catalogue range ses 3 404 stickers en 130 catégories pour 20 packs, dont 57 pour le seul « fait
main ». Sans elle, aucun adaptateur ne rendrait ces deux comportements depuis un manifeste (#23211).

- **Elle appartient à son manifeste.** `meaning.category` nomme une catégorie du MÊME manifeste, et son
  libellé est celui que ce manifeste lui donne : un pack ne renomme jamais la catégorie d'un autre.
- **Elle est facultative.** Un item sans catégorie est admis, et un pack peut n'en déclarer aucune.
- **Une catégorie qu'aucun item ne nomme est admise.**
- Les libellés sont dans les langues que l'éditeur sert, le français toujours, comme les titres.

## Ce que le juge ne décide pas

- **Qui publie.** L'éditeur (`official`, `verified`) et la propriété du slug viennent du compte et des
  registres. La passerelle les pose dans le manifeste avant de le juger.
- **Ce que valent les actifs.** Le manifeste ne porte que l'empreinte et le poids de chaque variante.
  Chaque actif a son juge (`fixtures/sticker-asset-format/`). Un client ne télécharge pas plus que `bytes`
  octets, et vérifie l'empreinte ENTIÈRE de ce qu'il reçoit.
- **Qu'une adresse ne désigne qu'un actif, d'un manifeste à l'autre** (#23213). Le juge ne voit qu'un manifeste.
  Deux obligations s'y ajoutent, sans lesquelles un éditeur ferait voir à un destinataire une autre image
  que celle de l'expéditeur, ou changerait après coup ce qu'un ancien message montre :
  - **Publier.** Une adresse se lie à UNE empreinte et à UN poids, pour toujours : la passerelle refuse
    de publier une variante dont l'adresse est déjà liée à un autre actif, tous packs et toutes versions
    confondus, ceux de Meeshy compris, sous le même code (`asset-address-collision`) et au chemin de la
    variante. Elle sert une adresse par l'empreinte entière qu'elle lui a liée, jamais par le premier
    fichier dont l'empreinte commence par les mêmes seize caractères.
  - **Lire.** Un client ne sert un actif de son cache qu'à une variante de même empreinte ENTIÈRE : il
    indexe son cache par l'empreinte entière, ou la revérifie à chaque lecture. Le nom `<sha16>.<format>`
    ne prouve rien à lui seul : un actif qui ne porte pas l'empreinte de la variante suit le repli, comme
    un téléchargement refusé.
- **Ce qui est publié.** La passerelle publie la COPIE que rend le juge, sérialisée de nouveau, jamais
  l'entrée : un champ inconnu, un entier écrit `3.0` ou une clé en double ne voyagent pas jusqu'aux
  clients.

## Rejeu

`__tests__/sticker-pack-revision.vectors.test.ts` les rejoue. `MeeshySDK` et `apps/android` les rejouent par
chemin relatif.
