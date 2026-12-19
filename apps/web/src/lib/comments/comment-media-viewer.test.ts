import { describe, expect, test } from 'bun:test';

import type { FeedMedia } from '@/lib/api/feed-pages';

import { commentMediaAttachment, commentMediaPage, viewableCommentMedia } from './comment-media-viewer';

const piece = (overrides: Partial<FeedMedia> = {}): FeedMedia => ({
  id: 'pm-1',
  mimeType: 'video/mp4',
  fileUrl: 'https://cdn.example/clip.mp4',
  width: 1080,
  height: 1920,
  duration: 90_000,
  ...overrides,
});

describe('le plein écran d’un média de commentaire (#13881)', () => {
  test('les photos, vidéos et sons qui ont une adresse s’ouvrent en plein écran', () => {
    const media = [piece({ id: 'v' }), piece({ id: 'a', mimeType: 'audio/mp4' }), piece({ id: 'i', mimeType: 'image/png' }), piece({ id: 'x', fileUrl: '' })];
    expect(viewableCommentMedia(media).map((m) => m.id)).toEqual(['v', 'a', 'i']);
  });

  test('la pièce devient une pièce de visionneuse : sa nature, ses dimensions, sa durée en millisecondes', () => {
    const attachment = commentMediaAttachment(piece(), 'c-1');
    expect(attachment).toMatchObject({ id: 'pm-1', mimeType: 'video/mp4', fileUrl: 'https://cdn.example/clip.mp4', width: 1080, height: 1920, duration: 90_000 });
    expect(attachment.isViewOnce || attachment.isBlurred || attachment.isEncrypted).toBe(false);
  });

  test('un son garde sa transcription et ses versions traduites : le plein écran les lit, sauts au segment compris (#24125)', () => {
    const transcription = { text: 'Hola a todos', language: 'es', segments: [{ startMs: 0, endMs: 900, text: 'Hola a todos' }] };
    const translations = { en: { type: 'audio', transcription: 'Hello everyone', url: '/voice-en.m4a' } };
    const attachment = commentMediaAttachment(piece({ mimeType: 'audio/mp4', transcription, translations } as unknown as Partial<FeedMedia>), 'c-1');
    expect(attachment.transcription as unknown).toEqual(transcription);
    expect(attachment.translations as unknown).toEqual(translations);
    expect('transcription' in commentMediaAttachment(piece({ transcription: null } as unknown as Partial<FeedMedia>), 'c-1')).toBe(false);
  });

  test('la page offre Partager ET Imager ; Imager remet CETTE pièce à l’atelier de carte (#16393)', () => {
    const imaged: FeedMedia[] = [];
    const page = commentMediaPage({ piece: piece(), commentId: 'c-1', imager: (chosen) => imaged.push(chosen) });
    expect(page?.offers.share).toBe(true);
    expect(page?.share?.intent).toBe('share');
    page?.imager?.();
    expect(imaged.map((chosen) => chosen.id)).toEqual(['pm-1']);
  });

  test('une photo s’image aussi (image fixe)', () => {
    const page = commentMediaPage({ piece: piece({ mimeType: 'image/jpeg', duration: null }), commentId: 'c-1', imager: () => undefined });
    expect(page?.imager).toBeDefined();
  });

  test('un son de publication ou de commentaire n’offre pas « Transcrire » : le serveur ne transcrit que les pièces d’un message (#21529)', () => {
    const page = commentMediaPage({ piece: piece({ mimeType: 'audio/mp4', fileUrl: 'https://cdn.example/voix.m4a' }), commentId: 'c-1', imager: () => undefined });
    expect(page?.transcribe).toBe(false);
    expect(page?.imager).toBeUndefined();
    expect(commentMediaPage({ piece: piece(), commentId: 'c-1', imager: () => undefined })?.transcribe).toBeUndefined();
  });

  test('une pièce qui ne peut pas sortir (aperçu local de l’appareil) n’offre ni Partager ni Imager', () => {
    expect(commentMediaPage({ piece: piece({ fileUrl: 'blob:http://local/1' }), commentId: 'c-1', imager: () => undefined })).toBeNull();
  });
});
