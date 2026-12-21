import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

import { readStickerPackRevision, type StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import type { PackStickerRef } from '@meeshy/shared/types/sticker-ref';

import { packStickerArtOf } from './sticker-ref-art';

const vectors = JSON.parse(
  readFileSync(new URL('../../../../../packages/shared/fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json', import.meta.url), 'utf8'),
) as { readonly base: unknown };

const revision = (): StickerPackRevision => {
  const reading = readStickerPackRevision(vectors.base);
  if (!reading.ok) throw new Error('le manifeste de base des vecteurs doit se lire');
  return reading.revision;
};

const ref = (partial: Partial<PackStickerRef> = {}): PackStickerRef => ({ kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'bonne-nuit', alt: '🌙', ...partial });

describe('le dessin d’une référence de pack (#23218)', () => {
  test('la variante du rang 1 du prisme du lecteur', () => {
    const art = packStickerArtOf({ revision: revision(), ref: ref(), prism: ['fr', 'en'] });
    expect(art?.variant.lang).toBe('fr');
    expect(art?.asset).toEqual({ src: 'e0c4247be6281c0d.webp', sha256: 'e0c4247be6281c0d7e0146479c6e7a6449d96aa71443d49dc4ac8cf19b2edd76', bytes: 30720 });
    expect(art?.format).toBe('webp');
  });

  test('TÉMOIN DE RANG 2 : sans variante dans la langue primaire, la secondaire passe avant celle de l’expéditeur et la neutre', () => {
    const art = packStickerArtOf({ revision: revision(), ref: ref({ lang: 'fr' }), prism: ['de', 'en'] });
    expect(art?.variant.lang).toBe('en');
  });

  test('aucune langue du prisme servie : la variante que l’expéditeur a vue, puis la neutre', () => {
    expect(packStickerArtOf({ revision: revision(), ref: ref({ lang: 'fr' }), prism: ['de'] })?.variant.lang).toBe('fr');
    expect(packStickerArtOf({ revision: revision(), ref: ref(), prism: ['de'] })?.variant.lang).toBe('*');
  });

  test('un film se joue par la couche Lottie, adressé par son empreinte', () => {
    const art = packStickerArtOf({ revision: revision(), ref: ref({ key: 'miaou', alt: '🐱' }), prism: ['fr'] });
    expect(art?.format).toBe('lottie');
    expect(art?.asset.src).toBe('319ecaad3bf241dd.lottie');
  });

  test('les textes de la référence remplissent les zones de l’item ; une clé étrangère est ignorée', () => {
    const art = packStickerArtOf({
      revision: revision(),
      ref: ref({ key: 'carte', alt: '💌', slots: { prenom: 'Awa', intrus: 'ne se dessine pas' } }),
      prism: ['fr'],
    });
    expect(art?.slots).toEqual({ prenom: 'Awa' });
    expect(art?.zones.map((zone) => zone.slot)).toEqual(['prenom', 'date']);
  });

  test('un item absent de la version, ou une autre paire que celle du manifeste : rien, le repli se sert', () => {
    expect(packStickerArtOf({ revision: revision(), ref: ref({ key: 'inconnu' }), prism: ['fr'] })).toBeNull();
    expect(packStickerArtOf({ revision: revision(), ref: ref({ rev: 2 }), prism: ['fr'] })).toBeNull();
    expect(packStickerArtOf({ revision: revision(), ref: ref({ pack: 'autre' }), prism: ['fr'] })).toBeNull();
  });
});
