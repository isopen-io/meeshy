/**
 * @jest-environment node
 *
 * L'APERÇU D'UN LIEN MONTRE LA VIGNETTE QUAND LE MÉDIA VIT SOUS `snapshots/` (#21367).
 *
 * Mesuré en production : un réel dont `thumbnailUrl = snapshots/snapshot_<uuid>.jpg`
 * (écrit par `MediaService.duplicateMedia` à la publication) rendait une carte
 * `poster: null`, donc une image d'aperçu au fond sombre. La carte se compose
 * ici par la vraie `contentOgCard`, pour les quatre types de contenu.
 */

import { describe, it, expect } from '@jest/globals';
import { contentOgCard, contentOgImageUrl, type ContentUnfurlSource } from '../../../../services/linkUnfurl/content';

const NOW = new Date('2026-12-02T10:00:00Z');
const VIGNETTE = 'snapshots/snapshot_822481cb-944c-4e05-b138-b4ded698a853.jpg';
const IMAGE = 'snapshots/7d1f0a3e-0000-4000-8000-000000000001.jpg';

const ligneMedia = (o: Partial<ContentUnfurlSource['media'][number]> = {}): ContentUnfurlSource['media'][number] => ({
  mimeType: 'video/mp4',
  fileSize: 3_000_000,
  fileUrl: 'snapshots/7d1f0a3e-0000-4000-8000-000000000002.mp4',
  thumbnailUrl: VIGNETTE,
  width: 1080,
  height: 1920,
  duration: 15_000,
  imageVariants: null,
  renditions: null,
  videoCodec: 'h264',
  ...o
});

const contenu = (type: string, media: ContentUnfurlSource['media']): ContentUnfurlSource => ({
  id: '6b0fa00eeb5d2bd057d4dfc5',
  type,
  visibility: 'PUBLIC',
  deletedAt: null,
  expiresAt: null,
  content: null,
  originalLanguage: 'fr',
  translations: null,
  moodEmoji: null,
  repostOfId: null,
  repostOf: null,
  media,
  author: { username: 'amani', displayName: 'Amani', avatar: null, isActive: true, deletedAt: null, deactivatedAt: null }
});

const TYPES = ['POST', 'REEL', 'STORY', 'STATUS'] as const;

describe('La vignette d’une vidéo sous `snapshots/`', () => {
  it.each(TYPES)('%s : le poster de la carte est la vignette', (type) => {
    const card = contentOgCard({ source: contenu(type, [ligneMedia()]), language: 'fr', now: NOW });
    expect(card?.face).toEqual({ kind: 'video', poster: { key: VIGNETTE, width: null, height: null }, durationMs: 15_000 });
  });

  it('l’adresse de l’image change quand le poster apparaît : un cache gardé sans vignette ne se ressert pas', () => {
    const avec = contentOgCard({ source: contenu('REEL', [ligneMedia()]), language: 'fr', now: NOW });
    const sans = contentOgCard({ source: contenu('REEL', [ligneMedia({ thumbnailUrl: null })]), language: 'fr', now: NOW });
    expect(avec).not.toBeNull();
    expect(sans).not.toBeNull();
    const adresse = (card: NonNullable<typeof avec>) => contentOgImageUrl({ postId: '6b0fa00eeb5d2bd057d4dfc5', language: 'fr', card });
    expect(adresse(avec as NonNullable<typeof avec>)).not.toBe(adresse(sans as NonNullable<typeof sans>));
  });
});

describe('Une image sous `snapshots/`', () => {
  it.each(TYPES)('%s : la carte montre l’image', (type) => {
    const media = [ligneMedia({ mimeType: 'image/jpeg', fileUrl: IMAGE, thumbnailUrl: null, width: 1200, height: 900, duration: null, videoCodec: null })];
    const card = contentOgCard({ source: contenu(type, media), language: 'fr', now: NOW });
    expect(card?.face).toEqual({ kind: 'image', image: { key: IMAGE, width: 1200, height: 900 }, count: 1 });
  });
});

describe('Ce qui reste refusé', () => {
  it('une vignette hostile ou tierce ne devient pas un poster', () => {
    for (const thumbnailUrl of ['snapshots/../../etc/passwd', 'https://ailleurs.example/snapshots/x.jpg']) {
      const card = contentOgCard({ source: contenu('REEL', [ligneMedia({ thumbnailUrl })]), language: 'fr', now: NOW });
      expect(card?.face).toEqual({ kind: 'video', poster: null, durationMs: 15_000 });
    }
  });

  it('une clé datée marche encore', () => {
    const datee = '2026/11/66f0c0ffee0000000000aaaa/reel_thumb.jpg';
    const card = contentOgCard({ source: contenu('REEL', [ligneMedia({ thumbnailUrl: datee })]), language: 'fr', now: NOW });
    expect(card?.face).toEqual({ kind: 'video', poster: { key: datee, width: null, height: null }, durationMs: 15_000 });
  });
});
