/**
 * #24020 — LES BOUTIQUES D'UN CRÉATEUR : stickers, décorations (bannière et
 * avatar) et achievements, chacune présente SEULEMENT si le créateur y a des
 * créations, chaque pack avec 3 à 7 exemples et son état pour le lecteur.
 */
import { describe, expect, it } from 'vitest';
import { PACK_DOMAINS } from '../content-pack';
import { MEESHY_PUBLISHER } from '../pack-publisher';
import {
  PUBLISHER_SHOPS,
  PUBLISHER_SHOP_EXAMPLE_LIMITS,
  groupPublisherShops,
  parsePublisherShopFilter,
  parsePublisherShops,
  publisherShopOf,
  shopExamples,
} from '../publisher-shops';

const pack = (domain: string, slug: string, extra: Record<string, unknown> = {}) => ({
  domain,
  slug,
  name: slug,
  installed: false,
  removable: true,
  examples: [{ key: 'a', image: null }],
  ...extra,
});

describe('publisherShopOf — le domaine d’un pack range ce pack dans UNE boutique', () => {
  it('stickers, décorations de bannière et d’avatar, achievements', () => {
    expect(publisherShopOf('sticker')).toBe('stickers');
    expect(publisherShopOf('banner')).toBe('decorations');
    expect(publisherShopOf('banner-frame')).toBe('decorations');
    expect(publisherShopOf('avatar-ring')).toBe('decorations');
    expect(publisherShopOf('glory-frame')).toBe('achievements');
  });

  it('les domaines qui ne sont ni des stickers ni des décorations n’ont pas de boutique de créateur', () => {
    expect(publisherShopOf('wallpaper')).toBeNull();
    expect(publisherShopOf('capture-frame')).toBeNull();
    expect(publisherShopOf('lens')).toBeNull();
  });

  it('chaque boutique est nourrie par au moins un domaine', () => {
    const fed = new Set(PACK_DOMAINS.map(publisherShopOf).filter((shop) => shop !== null));
    expect([...fed].sort()).toEqual([...PUBLISHER_SHOPS].sort());
  });
});

describe('shopExamples — de 3 à 7 exemples', () => {
  it('garde au plus sept exemples, dans l’ordre du pack', () => {
    const keys = Array.from({ length: 12 }, (_, i) => `k${i}`);
    expect(shopExamples(keys)).toEqual(['k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6']);
    expect(PUBLISHER_SHOP_EXAMPLE_LIMITS).toEqual({ min: 3, max: 7 });
  });

  it('un pack plus petit montre tout ce qu’il a, jamais un exemple inventé', () => {
    expect(shopExamples(['a', 'b'])).toEqual(['a', 'b']);
    expect(shopExamples([])).toEqual([]);
  });
});

describe('groupPublisherShops — une boutique absente quand le créateur n’y a rien', () => {
  it('range les packs par boutique, dans l’ordre stickers, décorations, achievements', () => {
    const shops = groupPublisherShops([pack('glory-frame', 'gloire'), pack('banner', 'ciel'), pack('sticker', 'amour'), pack('avatar-ring', 'anneau')]);
    expect(shops.map((shop) => shop.shop)).toEqual(['stickers', 'decorations', 'achievements']);
    expect(shops[1]?.packs.map((p) => p.slug)).toEqual(['ciel', 'anneau']);
  });

  it('omet la boutique d’un genre sans création — jamais une boutique vide', () => {
    const shops = groupPublisherShops([pack('sticker', 'amour')]);
    expect(shops).toEqual([{ shop: 'stickers', packs: [pack('sticker', 'amour')] }]);
    expect(groupPublisherShops([])).toEqual([]);
  });

  it('ignore les domaines sans boutique de créateur', () => {
    expect(groupPublisherShops([pack('wallpaper', 'fond'), pack('lens', 'filtre')])).toEqual([]);
  });
});

describe('parsePublisherShopFilter — un client plus récent ne casse pas un serveur plus ancien', () => {
  it('absent ou vide = toutes les boutiques', () => {
    expect(parsePublisherShopFilter(undefined)).toBeNull();
    expect(parsePublisherShopFilter('  ')).toBeNull();
  });

  it('garde les boutiques connues, ignore les autres', () => {
    expect(parsePublisherShopFilter('stickers, inconnue ,achievements')).toEqual(['stickers', 'achievements']);
  });
});

describe('parsePublisherShops — le client lit la réponse, fermé par défaut', () => {
  const served = {
    publisher: MEESHY_PUBLISHER,
    shops: [
      {
        shop: 'stickers',
        packs: [pack('sticker', 'amour', { examples: [{ key: 'coeur', image: '/api/v1/pack-assets/0123456789abcdef.webp' }], version: 3, futur: true })],
      },
      { shop: 'boutique-de-demain', packs: [pack('sticker', 'x')] },
    ],
  };

  it('lit une réponse servie, champs inconnus compris', () => {
    const parsed = parsePublisherShops(served);
    expect(parsed?.publisher).toEqual(MEESHY_PUBLISHER);
    expect(parsed?.shops[0]?.packs[0]?.examples).toEqual([{ key: 'coeur', image: '/api/v1/pack-assets/0123456789abcdef.webp' }]);
  });

  it('retire une boutique qu’il ne connaît pas, au lieu de tout refuser', () => {
    expect(parsePublisherShops(served)?.shops.map((shop) => shop.shop)).toEqual(['stickers']);
  });

  it('refuse une réponse sans éditeur', () => {
    expect(parsePublisherShops({ shops: [] })).toBeNull();
    expect(parsePublisherShops(null)).toBeNull();
  });
});
