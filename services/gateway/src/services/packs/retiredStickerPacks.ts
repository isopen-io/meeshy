/**
 * LES PACKS DE STICKERS RETIRÉS DE L'OFFRE (#26352, décision porteur du
 * 2026-12-24 : « on n'a pas besoin de boutique d'exemple »).
 *
 * Un pack de tiers approuvé n'a aucune route de retrait, et sa ligne reste en
 * base là où il a été publié : le retirer de l'offre est donc une règle de
 * LECTURE. Un pack retiré n'est listé qu'à qui l'a installé — la même loi que
 * celle d'un pack du registre sorti de sa fenêtre (`isPackShelved` : offert
 * maintenant, ou déjà tenu) — et tout ce qui le lit par son slug répond comme
 * avant : détail, installés, installation, retrait, versions, fichiers. Un
 * sticker déjà envoyé reste lisible.
 *
 * Deux sites consultent cette liste, et aucun autre : la boutique des packs
 * publiés (`prismaStickerPackStore.catalogue`) et le dépôt d'une proposition
 * (`PackSubmissions.submit`), qui refuse le slug pour qu'un pack neuf ne
 * naisse pas sous un nom que la boutique ne montre plus.
 */

/** `exemple-meeshy` : le pack « Exemple · Meeshy » publié sur le staging par un script retiré du dépôt (#10157). */
export const RETIRED_STICKER_PACK_SLUGS: readonly string[] = ['exemple-meeshy'];

export const isRetiredStickerPack = (slug: string): boolean => RETIRED_STICKER_PACK_SLUGS.includes(slug);

/** Les packs publiés qu'une liste montre à ce lecteur, dans l'ordre reçu : un pack retiré de l'offre, seulement s'il l'a installé. */
export const listedStickerPacks = <Row extends { readonly slug: string }>(rows: readonly Row[], installedOf: (slug: string) => boolean): readonly Row[] =>
  rows.filter((row) => !isRetiredStickerPack(row.slug) || installedOf(row.slug));
