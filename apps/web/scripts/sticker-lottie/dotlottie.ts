/**
 * LE PAQUET `.lottie` D'UN STICKER (#10639) — le format dotLottie : un zip
 * qui porte `manifest.json` et `animations/<id>.json`. lottie-ios l'ouvre par
 * `DotLottieFile`, et le zip ramène un film d'une centaine de Ko de JSON à
 * quelques Ko. La date de chaque entrée est FIXE : regénérer le catalogue ne
 * réécrit que les stickers dont le dessin a changé.
 *
 * ## La date ne dépend pas du fuseau du poste (#23144)
 *
 * Un zip écrit une date LOCALE, et fflate la lit par les accesseurs locaux de
 * `Date`. Un instant fixe (`1980-01-01T00:00:00Z`) s'écrivait donc 00:00 en
 * UTC, 01:00 à Paris, et levait à l'ouest de Greenwich (l'année 1979 est hors
 * du format) : les films de Mee portent 01:00, ceux du catalogue 00:00. La
 * date est désormais minuit LOCAL du 1er janvier 1980, construite à chaque
 * paquet : la même partout, et le même film donne les mêmes octets sur tout
 * poste.
 *
 * ## L'actif d'un sticker publié (#23144)
 *
 * Un actif est adressé par son contenu (`<sha16>.lottie`, décision #23141,
 * § 3) et partagé par tous les items qui le citent : il ne nomme personne.
 * `packStickerAsset` en écrit la forme CANONIQUE : le film sous un
 * identifiant fixe, sa composition sans nom. Les noms des calques et des
 * réglages d'effet restent : lottie-ios et lottie-android lisent l'ombre de la
 * découpe par le nom de ses réglages (« Distance », « Softness »…).
 */
import { strToU8, zipSync } from 'fflate';

/** Minuit local du 1er janvier 1980, la plus petite date qu'un zip sache écrire, à l'heure du poste qui l'écrit. */
const epoch = (): Date => new Date(1980, 0, 1, 0, 0, 0, 0);

export function packDotLottie(o: { readonly id: string; readonly animation: unknown }): Uint8Array {
  const manifest = { version: '1', generator: 'meeshy/sticker-lottie', animations: [{ id: o.id }] };
  const mtime = epoch();
  return zipSync(
    {
      'manifest.json': [strToU8(JSON.stringify(manifest)), { mtime }],
      [`animations/${o.id}.json`]: [strToU8(JSON.stringify(o.animation)), { mtime }],
    },
    { level: 9 },
  );
}

/** L'identifiant du film dans le paquet d'un actif : le même pour tous les actifs, celui que lottie-ios lit en premier. */
export const STICKER_ASSET_ANIMATION_ID = 'sticker';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Le `.lottie` canonique d'un film publié : rejouer donne les mêmes octets, et deux noms du même dessin aussi. */
export function packStickerAsset(animation: unknown): Uint8Array {
  if (!isRecord(animation)) throw new Error('un actif de sticker est un film : un objet JSON');
  return packDotLottie({ id: STICKER_ASSET_ANIMATION_ID, animation: { ...animation, nm: '' } });
}
