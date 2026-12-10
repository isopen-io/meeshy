# `sticker-pack-revision/` (#23141, #23143)

Les vecteurs du manifeste d'une version de pack de stickers : `readStickerPackRevision`,
`stickerAssetFile` et `stickerAssetPath` (`packages/shared/types/sticker-pack-revision.ts`). La passerelle
juge un manifeste avant de le publier, chaque client avant de l'afficher, par la même loi
(`packages/shared/decisions/2026-12-10-un-sticker-est-une-reference-a-un-item-de-pack-en-deux-formats-23141.md`,
§ 2 et § 3).

`sticker-pack-revision.vectors.json` porte :

- `limits` : les plafonds propres au manifeste (`STICKER_PACK_REVISION_LIMITS`). Un miroir compare les siens
  à ceux-ci.
- `text` : les plages de points de code, en hexadécimal, bornes comprises. `whitespace` : ce par quoi aucun
  texte ne commence ni ne finit. `forbidden` : ce qu'aucun texte ne porte.
- `base` : un manifeste valide d'un pack de tiers, avec quatre items, deux formats et une combinaison.
- `read` : `{ _label, input? | patch?, expected }`. Chaque refus n'y porte qu'une violation.
- `order` : `{ _label, patch, expected }`, des manifestes à plusieurs violations, dites dans l'ordre fixe.
- `capacity` : un manifeste et un item, pour rejouer le plafond d'items avec `STICKER_PACK_LIMITS`.
- `assetPath` : `{ _label, variant, expected }`, l'adresse d'un actif.

Les attendus sont **écrits à la main** d'après la définition ci-dessous, jamais obtenus en exécutant la loi
TS.

## Rejouer un cas

L'entrée d'un cas est `input` quand la clé est présente (même `null`). Sinon, c'est une copie de `base`
modifiée par `patch`, opération par opération :

- `{ set: chemin, value }` pose la valeur. Un indice égal à la longueur du tableau ajoute en fin ;
- `{ delete: chemin }` retire la clé.

`expected` vaut `{ ok: true, revision }`, la copie lue, ou `{ ok: false, problems: [{ path, code }] }`.
`path` suit le manifeste (`items.2.variants.1.lang`), vide pour le manifeste entier.

## La définition

1. **La forme.** Un champ que la forme refuse rend `invalid`, et rien d'autre : aucun invariant n'est jugé.
   Quand plusieurs champs sont refusés, l'ordre de leurs problèmes n'est pas fixé.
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
     (64 caractères hexadécimaux minuscules) et `bytes` (un entier, 1 au moins).
   - une zone : la `StickerTextZone` complète, sans valeur par défaut : `slot` (`STICKER_SLOT_PATTERN`, 32),
     `label` (24), `box` (entiers, côtés de 32 à 512), `defaultText` (60), `maxLength` (1 à 60), `maxLines`
     (1 à 3), `minFontSize` et `maxFontSize` (14 à 96), `color` (`#rrggbb`), `weight` et `align`.
   - une combinaison : `key` (`STICKER_ITEM_KEY_PATTERN`, 32), puis `a`, `b` et `fusion`, des clés d'item.
     40 combinaisons au plus.
2. **Un texte** (nom, description, titre, repli, mot-clé, nom d'éditeur, libellé et texte par défaut d'une
   zone) fait de 1 à N unités UTF-16, ne commence ni ne finit par un point de code de `whitespace`, et ne
   porte aucun point de code de `forbidden`. Rien ne le retouche : il est admis ou refusé. Un miroir Swift,
   dont les chaînes ne portent pas de demi-paire de substitution, saute la dernière plage.
3. **Les invariants**, dans cet ordre :
   - `reserved-slug` : un segment d'adresse de l'API ou un nom que prend la référence (`user`, `emoji`,
     `klipy`) ;
   - `duplicate-key` : chaque item dont la clé répète celle d'un item précédent ;
   - puis item par item, ses variantes, variante par variante : `duplicate-variant` (la langue répète celle
     d'une variante précédente), `lone-variant-language` (une variante seule sert tous les lecteurs : sa
     langue est `*`), puis `variant-too-heavy` (au-delà de 98 304 octets pour un `.lottie`, de 512 000 pour
     un `.webp`) ;
   - et ses zones : `duplicate-slot`, puis `zones-overlap` (une zone qui chevauche une zone précédente), puis
     zone par zone `zone-outside`, `font-range` et `default-too-long`. Une zone qui n'a aucun de ces trois
     problèmes doit loger ses textes selon `fitStickerText` (`fixtures/sticker-text-layout/`) :
     `default-overflows` quand son texte par défaut ne tient pas, puis `longest-overflows` quand « M »
     répété `maxLength` fois ne tient pas ;
   - enfin les combinaisons : `combination-unknown-item` pour chaque rôle qui ne nomme aucun item du
     manifeste, combinaison par combinaison, rôles `a`, `b` puis `fusion`. S'il n'y en a aucun, les refus de
     la table que lisent les clients (`stickerCombinationTable`), dans l'ordre des combinaisons :
     `combination-fusion-is-a-half`, `duplicate-combination-key`, `combination-pair-taken`.
4. **La copie** ne porte que les champs connus. `zones` et `combinations` absents valent `[]`, et
   `meaning.keywords` absent vaut `{}`. Un prix `null` ou absent ne figure pas. Une humeur hors de
   `STICKER_MOODS` ou un moment illisible (`stickerMomentDimensionOf`) s'effacent, sans refuser l'item.
5. **L'adresse d'un actif** : `/api/v1/pack-assets/<16 premiers caractères de sha256>.<format>`.

## Ce que le juge ne décide pas

- **Qui publie.** L'éditeur (`official`, `verified`) et la propriété du slug viennent du compte et des
  registres. La passerelle les pose dans le manifeste avant de le juger.
- **Ce que valent les actifs.** Le manifeste ne porte que l'empreinte et le poids de chaque variante.
  Chaque actif a son juge (`fixtures/sticker-asset-format/`).

## Rejeu

`__tests__/sticker-pack-revision.vectors.test.ts` les rejoue. `MeeshySDK` et `apps/android` les rejouent par
chemin relatif.
