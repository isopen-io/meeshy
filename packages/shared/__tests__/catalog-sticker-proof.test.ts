import { describe, expect, it } from 'vitest';
import {
  CATALOG_STICKER_SEND_RIGHT,
  catalogPackItemTemplateId,
  isCatalogStickerProven,
  type CatalogStickerEvidence,
} from '../utils/catalog-sticker-proof';

const DIGEST = 'a'.repeat(64);
const OTHER_DIGEST = 'b'.repeat(64);
const TEMPLATE = catalogPackItemTemplateId({ packSlug: 'exemple-meeshy', itemKey: 'salut' });

const evidence = (overrides: Partial<CatalogStickerEvidence> = {}): CatalogStickerEvidence => ({
  sticker: { templateId: TEMPLATE },
  pieces: [{ mimeType: 'image/png', sha256: DIGEST }],
  copiesFromSource: false,
  catalogTemplateIdsByDigest: new Map([[DIGEST, [TEMPLATE]]]),
  ...overrides,
});

describe('un sticker du catalogue se PROUVE par l’empreinte de sa pièce, jamais par son descripteur (#23026)', () => {
  it('la pièce dont l’empreinte est celle de l’élément nommé par le descripteur est un sticker prouvé', () => {
    expect(isCatalogStickerProven(evidence())).toBe(true);
  });

  it('un sticker prouvé est gouverné par le droit d’ÉCRIRE, pas par celui des images', () => {
    expect(CATALOG_STICKER_SEND_RIGHT).toBe('canSendMessages');
  });

  it('une image quelconque déclarée sticker n’est pas prouvée', () => {
    expect(isCatalogStickerProven(evidence({ pieces: [{ mimeType: 'image/png', sha256: OTHER_DIGEST }] }))).toBe(false);
  });

  it('une pièce sans empreinte lue n’est pas prouvée', () => {
    expect(isCatalogStickerProven(evidence({ pieces: [{ mimeType: 'image/png', sha256: null }] }))).toBe(false);
  });

  it('une empreinte du catalogue sous le descripteur d’un AUTRE élément n’est pas prouvée', () => {
    expect(isCatalogStickerProven(evidence({ sticker: { templateId: 'pack.exemple-meeshy.autre' } }))).toBe(false);
  });

  it('une empreinte du catalogue sans descripteur de sticker n’est pas un sticker', () => {
    expect(isCatalogStickerProven(evidence({ sticker: null }))).toBe(false);
  });

  it('un descripteur qui porte des TEXTES libres n’est pas l’image du catalogue', () => {
    expect(isCatalogStickerProven(evidence({ sticker: { templateId: TEMPLATE, slots: { line: 'texte libre' } } }))).toBe(false);
  });

  it('un sticker de bibliothèque personnelle (stickerId seul) n’est pas du catalogue', () => {
    expect(isCatalogStickerProven(evidence({ sticker: { stickerId: 'c'.repeat(24) } }))).toBe(false);
  });

  it('une seconde pièce à côté du sticker n’est pas couverte', () => {
    const pieces = [{ mimeType: 'image/png', sha256: DIGEST }, { mimeType: 'image/jpeg', sha256: OTHER_DIGEST }];
    expect(isCatalogStickerProven(evidence({ pieces }))).toBe(false);
  });

  it('un transfert ou une diffusion qui recopie des pièces n’est pas couvert', () => {
    expect(isCatalogStickerProven(evidence({ copiesFromSource: true }))).toBe(false);
  });

  it('une pièce qui n’est pas une image de sticker n’est pas couverte, même à la bonne empreinte', () => {
    expect(isCatalogStickerProven(evidence({ pieces: [{ mimeType: 'video/mp4', sha256: DIGEST }] }))).toBe(false);
    expect(isCatalogStickerProven(evidence({ pieces: [{ mimeType: 'image/svg+xml', sha256: DIGEST }] }))).toBe(false);
  });

  it('les images de sticker admises sont PNG, WebP et GIF', () => {
    ['image/png', 'image/webp', 'image/gif'].forEach((mimeType) => {
      expect(isCatalogStickerProven(evidence({ pieces: [{ mimeType, sha256: DIGEST }] }))).toBe(true);
    });
  });

  it('l’empreinte se compare sans égard à la casse de l’hexadécimal', () => {
    expect(isCatalogStickerProven(evidence({ pieces: [{ mimeType: 'image/png', sha256: DIGEST.toUpperCase() }] }))).toBe(true);
  });

  it('le gabarit d’un élément de pack est `pack.<slug>.<clé>`, celui que les clients envoient', () => {
    expect(TEMPLATE).toBe('pack.exemple-meeshy.salut');
  });
});
