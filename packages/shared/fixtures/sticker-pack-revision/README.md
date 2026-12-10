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
- `base` : un manifeste valide d'un pack de tiers, avec quatre items, deux formats et une combinaison.
- `read` : `{ _label, input? | patch?, expected }`. Chaque refus n'y porte qu'une violation.
- `order` : `{ _label, patch, expected }`, des manifestes à plusieurs violations, dites dans l'ordre fixe.
- `capacity` : un manifeste et un item, pour rejouer `limits.maxItems` et `limits.minItems`.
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
   Chaque borne est comprise : une valeur égale au plafond est admise, et `read` porte un cas admis au
   plafond pour chacune.
   - `pack` : un slug de pack (`PACK_SLUG_PATTERN`, 24 caractères au plus) ; `rev` : un entier de 1 à
     2³¹ − 1.
   - `publisher` : `{ slug, name, verified, official }`, un slug de 40 caractères au plus et un nom de 60.
   - `names` : un nom (40) et une description (280) par langue des sept. Le français est exigé.
   - `price` : un entier de 1 à 10 000 ; `null` ou absent vaut gratuit.
   - `items` : de `STICKER_PACK_LIMITS.minItems` à `maxItems`. Au-delà du plafond, le manifeste est refusé
     sans être parcouru : `[{ path: 'items', code: 'invalid' }]`.
   - un item : `key` (lettres, chiffres, « . », « _ », « - », sans en commencer ni en finir, sans « .. »,
     64 au plus), `titles` (80 par langue, français exigé), `alt` (32), `meaning`
     (`{ mood?, keywords?, moment? }`, 24 mots-clés de 64 par langue), `variants` (1 à 8) et `zones` (0 à 3).
   - une variante : `lang` (une langue des sept ou `*`), `format` (`lottie` ou `webp`), `sha256`
     (64 caractères hexadécimaux minuscules) et `bytes` (un entier de 1 à 2³¹ − 1).
   - une carte de langue (`names`, `titles`, `keywords`) n'a pour clés que des langues des sept. Une clé
     `__proto__` est une clé comme une autre : elle est refusée (`invalid`, à son chemin).
   - une zone : la `StickerTextZone` complète, sans valeur par défaut : `slot` (`STICKER_SLOT_PATTERN`, 32),
     `label` (24), `box` (entiers, côtés de 32 à 512), `defaultText` (60), `maxLength` (1 à 60), `maxLines`
     (1 à 3), `minFontSize` et `maxFontSize` (14 à 96), `color` (`#rrggbb`), `weight` et `align`.
   - une combinaison : `key` (`STICKER_ITEM_KEY_PATTERN`, 32), puis `a`, `b` et `fusion`, des clés d'item.
     40 combinaisons au plus.
2. **Un texte** (nom, description, titre, repli, mot-clé, nom d'éditeur, libellé et texte par défaut d'une
   zone) suit la loi des textes d'une référence, celle d'un texte qui montre quelque chose
   (`isFilledStickerText`, `fixtures/sticker-ref/` : au plus N unités UTF-16, aucun point de code de
   `ranges.textForbidden`, une balise seulement dans un drapeau de `subdivisionFlags`, jamais fait des seuls
   points de code de `ranges.textBlank`). Un manifeste ne publie ainsi aucun texte qu'une référence
   refuserait, et un miroir reprend la fonction qu'il a déjà écrite pour elle. Le texte ne commence ni ne
   finit, en plus, par un point de code de `text.whitespace`. Rien ne le retouche : il est admis ou refusé.
3. **Les invariants**, dans cet ordre :
   - `reserved-slug` : un segment d'adresse de l'API ou un nom que prend la référence (`user`, `emoji`,
     `klipy`) ;
   - `duplicate-key` : chaque item dont la clé répète celle d'un item précédent. Ailleurs, une clé nomme le
     PREMIER item qui la porte ;
   - puis item par item, ses variantes : `missing-any-variant`, au chemin de la liste, quand aucune n'a la
     langue `*`. Chaque item en a une : seule, elle sert tout le monde ; à côté de variantes de langue, elle
     sert le lecteur dont l'item ne parle pas la langue, et peut avoir l'empreinte de l'une d'elles. Puis
     variante par variante : `duplicate-variant` (la langue répète celle d'une variante précédente), puis
     `variant-too-heavy` (au-delà de `assetMaxBytes` pour son format) ;
   - et ses zones : `duplicate-slot`, puis `zones-overlap`, puis zone par zone `zone-outside`, `font-range` et
     `default-too-long`. Deux boîtes `a` et `b` se chevauchent quand `a.x < b.x + b.width`,
     `b.x < a.x + a.width`, `a.y < b.y + b.height` et `b.y < a.y + a.height` : deux zones qui se touchent ne
     se chevauchent pas. Une zone est hors de la toile quand `x + width > 512` ou `y + height > 512` : une
     zone au bord y est. Une zone qui n'a aucun de ces trois problèmes doit loger ses textes selon
     `fitStickerText` (`fixtures/sticker-text-layout/`) : `default-overflows` quand son texte par défaut ne
     tient pas, puis `longest-overflows` quand « M » répété `maxLength` fois ne tient pas ;
   - enfin les combinaisons : `combination-unknown-item` pour chaque rôle qui ne nomme aucun item du
     manifeste, combinaison par combinaison, rôles `a`, `b` puis `fusion`. S'il n'y en a aucun,
     `combination-fusion-has-zones` pour chaque fusion dont l'item a des zones (une fusion s'affiche
     d'elle-même, et personne n'en a écrit les zones), puis les refus de la table que lisent les clients
     (`stickerCombinationTable`) : `combination-fusion-is-a-half`, `duplicate-combination-key`,
     `combination-pair-taken`, chacun dans l'ordre des combinaisons.
4. **La copie** ne porte que les champs connus. `zones` et `combinations` absents valent `[]`, et
   `meaning.keywords` absent vaut `{}`. Un prix `null` ou absent ne figure pas. Une humeur hors de
   `STICKER_MOODS` ou un moment illisible (`stickerMomentDimensionOf`) s'effacent, sans refuser l'item.
5. **L'adresse d'un actif** : `/api/v1/pack-assets/<16 premiers caractères de sha256>.<format>`.

## Ce que le juge ne décide pas

- **Qui publie.** L'éditeur (`official`, `verified`) et la propriété du slug viennent du compte et des
  registres. La passerelle les pose dans le manifeste avant de le juger.
- **Ce que valent les actifs.** Le manifeste ne porte que l'empreinte et le poids de chaque variante.
  Chaque actif a son juge (`fixtures/sticker-asset-format/`). Un client ne télécharge pas plus que `bytes`
  octets, et vérifie l'empreinte de ce qu'il reçoit.
- **Ce qui est publié.** La passerelle publie la COPIE que rend le juge, sérialisée de nouveau, jamais
  l'entrée : un champ inconnu, un entier écrit `3.0` ou une clé en double ne voyagent pas jusqu'aux
  clients.

## Rejeu

`__tests__/sticker-pack-revision.vectors.test.ts` les rejoue. `MeeshySDK` et `apps/android` les rejouent par
chemin relatif.
