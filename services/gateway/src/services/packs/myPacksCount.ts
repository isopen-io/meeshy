/**
 * « Mes packs » — le compte de la rangée de « Mes contenus » (#19398). La liste
 * qu'elle ouvre (`MyPacksView`, iOS) est la vitrine `GET /packs/shop`, tous
 * domaines, réduite aux packs `installed` : le compte lit la MÊME source, les
 * `catalogue(userId)` des domaines servis.
 *
 * Jamais les lignes de possession : un pack gratuit installé est listé sans
 * ligne, un pack acheté puis retiré a une ligne et n'est plus listé, un pack
 * sorti du registre n'est plus en vitrine. Une vitrine qui échoue fait échouer
 * le compte — jamais un chiffre amputé d'un domaine.
 */
import { PACK_DOMAINS, type PackDomain } from '@meeshy/shared/types/content-pack';

export type ShopCatalog = { catalogue(userId: string): Promise<readonly object[]> };
export type ShopCatalogs = Readonly<Partial<Record<PackDomain, ShopCatalog>>>;

const isInstalled = (pack: object): boolean => (pack as { readonly installed?: unknown }).installed === true;

export async function countMyPacks({ catalogs, userId }: { readonly catalogs: ShopCatalogs; readonly userId: string }): Promise<number> {
  const served = PACK_DOMAINS.flatMap((domain) => {
    const catalog = catalogs[domain];
    return catalog === undefined ? [] : [catalog];
  });
  const shelves = await Promise.all(served.map((catalog) => catalog.catalogue(userId)));
  return shelves.reduce((total, packs) => total + packs.filter(isInstalled).length, 0);
}
