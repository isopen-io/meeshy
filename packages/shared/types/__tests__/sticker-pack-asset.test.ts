import { describe, it, expect } from 'vitest';
import {
  isStickerPackAssetRef,
  isStickerPackFilm,
  stickerPackAssetContentType,
  stickerPackAssetRef,
  stickerPackFilm,
  stickerPackFilmContentType,
} from '../sticker-pack-asset';

const SHA = 'a3f1c0de9b8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a392817060f1e';

describe('stickerPackAssetRef — l’adresse d’un fichier de pack de tiers dans le magasin adressé (#10188)', () => {
  it('nomme le fichier par les 16 premiers caractères de son empreinte et l’extension de son type', () => {
    expect(stickerPackAssetRef({ sha256: SHA, mimeType: 'image/webp', sizeBytes: 4096 })).toEqual({ src: `${SHA.slice(0, 16)}.webp`, sha256: SHA, bytes: 4096 });
    expect(stickerPackAssetRef({ sha256: SHA, mimeType: 'image/gif', sizeBytes: 12 })?.src).toBe(`${SHA.slice(0, 16)}.gif`);
    expect(stickerPackAssetRef({ sha256: SHA, mimeType: 'image/png', sizeBytes: 12 })?.src).toBe(`${SHA.slice(0, 16)}.png`);
  });

  it('ne rend aucune adresse à un fichier sans empreinte : il reste servi par son ancien chemin', () => {
    expect(stickerPackAssetRef({ sha256: null, mimeType: 'image/png', sizeBytes: 12 })).toBeNull();
    expect(stickerPackAssetRef({ sha256: undefined, mimeType: 'image/png', sizeBytes: 12 })).toBeNull();
  });

  it('refuse une empreinte malformée ou un type que la porte des octets ne produit pas', () => {
    expect(stickerPackAssetRef({ sha256: SHA.toUpperCase(), mimeType: 'image/png', sizeBytes: 12 })).toBeNull();
    expect(stickerPackAssetRef({ sha256: SHA.slice(1), mimeType: 'image/png', sizeBytes: 12 })).toBeNull();
    expect(stickerPackAssetRef({ sha256: SHA, mimeType: 'image/svg+xml', sizeBytes: 12 })).toBeNull();
    expect(stickerPackAssetRef({ sha256: SHA, mimeType: 'image/png', sizeBytes: -1 })).toBeNull();
  });
});

describe('isStickerPackAssetRef — ce qu’un client accepte du fil', () => {
  it('accepte la référence produite par la passerelle', () => {
    expect(isStickerPackAssetRef(stickerPackAssetRef({ sha256: SHA, mimeType: 'image/gif', sizeBytes: 9 }))).toBe(true);
  });

  it('refuse une adresse qui ne commence pas par l’empreinte annoncée', () => {
    expect(isStickerPackAssetRef({ src: `${'0'.repeat(16)}.png`, sha256: SHA, bytes: 9 })).toBe(false);
  });

  it('refuse toute autre forme d’adresse', () => {
    expect(isStickerPackAssetRef({ src: `../${SHA.slice(0, 16)}.png`, sha256: SHA, bytes: 9 })).toBe(false);
    expect(isStickerPackAssetRef({ src: `${SHA.slice(0, 16)}.json`, sha256: SHA, bytes: 9 })).toBe(false);
    expect(isStickerPackAssetRef({ src: `${SHA.slice(0, 16)}.png`, sha256: SHA, bytes: 1.5 })).toBe(false);
    expect(isStickerPackAssetRef(null)).toBe(false);
    expect(isStickerPackAssetRef('x.png')).toBe(false);
  });
});

describe('stickerPackAssetContentType — le type servi pour une adresse', () => {
  it('rend le type de l’extension, et rien pour une autre forme', () => {
    expect(stickerPackAssetContentType(`${SHA.slice(0, 16)}.gif`)).toBe('image/gif');
    expect(stickerPackAssetContentType(`${SHA.slice(0, 16)}.webp`)).toBe('image/webp');
    expect(stickerPackAssetContentType(`${SHA.slice(0, 16)}.png`)).toBe('image/png');
    expect(stickerPackAssetContentType(`${SHA.slice(0, 16)}.json`)).toBeNull();
    expect(stickerPackAssetContentType(`${SHA.slice(0, 15)}.png`)).toBeNull();
  });
});

describe('stickerPackFilm — le film d’un sticker de pack dans le magasin adressé (#22860)', () => {
  it('nomme le film par les 16 premiers caractères de son empreinte, ceux qu’un client vérifie', () => {
    expect(stickerPackFilm({ sha256: SHA, sizeBytes: 5120, frames: 90, loopFrom: 0 })).toEqual({
      src: `${SHA.slice(0, 16)}.lottie`,
      sha256: SHA,
      bytes: 5120,
      frames: 90,
      loopFrom: 0,
    });
  });

  it('ne rend aucun film sans empreinte, sans poids ou sans durée', () => {
    expect(stickerPackFilm({ sha256: null, sizeBytes: 5120, frames: 90, loopFrom: 0 })).toBeNull();
    expect(stickerPackFilm({ sha256: SHA.toUpperCase(), sizeBytes: 5120, frames: 90, loopFrom: 0 })).toBeNull();
    expect(stickerPackFilm({ sha256: SHA, sizeBytes: null, frames: 90, loopFrom: 0 })).toBeNull();
    expect(stickerPackFilm({ sha256: SHA, sizeBytes: 5120, frames: null, loopFrom: 0 })).toBeNull();
    expect(stickerPackFilm({ sha256: SHA, sizeBytes: 5120, frames: 0, loopFrom: 0 })).toBeNull();
  });

  it('ne rend aucun film dont la boucle commencerait hors du film', () => {
    expect(stickerPackFilm({ sha256: SHA, sizeBytes: 5120, frames: 90, loopFrom: 90 })).toBeNull();
    expect(stickerPackFilm({ sha256: SHA, sizeBytes: 5120, frames: 90, loopFrom: -1 })).toBeNull();
    expect(stickerPackFilm({ sha256: SHA, sizeBytes: 5120, frames: 90, loopFrom: null })).toBeNull();
    expect(stickerPackFilm({ sha256: SHA, sizeBytes: 5120, frames: 228, loopFrom: 48 })?.loopFrom).toBe(48);
  });

  it('un client accepte le film que la passerelle produit, et rien d’autre', () => {
    const film = stickerPackFilm({ sha256: SHA, sizeBytes: 5120, frames: 90, loopFrom: 0 });
    expect(isStickerPackFilm(film)).toBe(true);
    expect(isStickerPackFilm({ ...film, src: `${'0'.repeat(16)}.lottie` })).toBe(false);
    expect(isStickerPackFilm({ ...film, src: `${SHA.slice(0, 16)}.png` })).toBe(false);
    expect(isStickerPackFilm({ ...film, frames: 0 })).toBe(false);
    expect(isStickerPackFilm({ ...film, loopFrom: 90 })).toBe(false);
    expect(isStickerPackFilm({ ...film, bytes: 1.5 })).toBe(false);
    expect(isStickerPackFilm(null)).toBe(false);
  });

  it('sert un film comme une archive, et ne confond jamais un film et une image', () => {
    expect(stickerPackFilmContentType(`${SHA.slice(0, 16)}.lottie`)).toBe('application/zip');
    expect(stickerPackFilmContentType(`${SHA.slice(0, 16)}.png`)).toBeNull();
    expect(stickerPackFilmContentType(`../${SHA.slice(0, 16)}.lottie`)).toBeNull();
    expect(stickerPackAssetContentType(`${SHA.slice(0, 16)}.lottie`)).toBeNull();
  });
});
