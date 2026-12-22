import { describe, expect, test } from 'bun:test';

import { REEL_STUDIO } from '@/lib/api/fixtures-reels';
import { MESSAGE_CARD_FORMAT_KEY, INITIAL_MESSAGE_CARD_FORMAT } from '@/lib/export/message-card-format';
import type { PublicationImageRequest } from '@/lib/export/publication-image-store';
import { resolveFeedCardModel } from '@/lib/feed/card-model';

import { reelImager } from './reel-imager';

const NOW = new Date('2026-09-14T09:00:00.000Z');
const model = () => resolveFeedCardModel(REEL_STUDIO, { preferredLanguages: ['fr'], now: NOW });

const storageWith = (value: string | null) => () => ({ getItem: (key: string) => (key === MESSAGE_CARD_FORMAT_KEY ? value : null) });

const opener = () => {
  const opened: PublicationImageRequest[] = [];
  return { opened, open: (request: PublicationImageRequest) => void opened.push(request) };
};

describe('« Imager rapide » une publication (#21836) — l’export rapide des messages, porté au fil', () => {
  test('avec un format par défaut, l’appui long demande l’atelier en mode rapide', async () => {
    const { open, opened } = opener();
    await reelImager(open, storageWith(JSON.stringify(INITIAL_MESSAGE_CARD_FORMAT)))(model(), { quick: true });
    expect(opened.map((request) => [request.key, request.quick])).toEqual([[`post:${model().id}`, true]]);
  });

  test('sans format par défaut, il ouvre l’atelier, comme le toucher : rien ne part dans un format que personne n’a choisi', async () => {
    const { open, opened } = opener();
    await reelImager(open, storageWith(null))(model(), { quick: true });
    expect(opened.map((request) => request.quick === true)).toEqual([false]);
  });

  test('un format illisible vaut absence de format', async () => {
    const { open, opened } = opener();
    await reelImager(open, storageWith('{pas du json'))(model(), { quick: true });
    expect(opened.map((request) => request.quick === true)).toEqual([false]);
  });

  test('le toucher ouvre l’atelier, format par défaut ou non', async () => {
    const { open, opened } = opener();
    await reelImager(open, storageWith(JSON.stringify(INITIAL_MESSAGE_CARD_FORMAT)))(model());
    expect(opened.map((request) => request.quick === true)).toEqual([false]);
  });
});
