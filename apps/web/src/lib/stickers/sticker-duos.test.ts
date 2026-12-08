import { beforeAll, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import { catalogueFileFetch, readCatalogueFile } from '@/test-support/sticker-catalogue-files';
import type { StickerSearchIndex } from '@meeshy/shared/utils/sticker-search';

import { loadStickerCatalogue } from './catalogue';
import { stickerDuoThread, stickerReplyTargetOf, withoutFusionLegend } from './sticker-duos';

/**
 * LES STICKERS À DEUX DANS LE FIL WEB (#22853) — témoins sur le VRAI
 * catalogue : la loi d'appariement est celle de `@meeshy/shared`, ce fichier
 * ne vérifie que ce que le web en fait (ce qui disparaît, ce qui devient la
 * fusion, ce que la feuille propose, à quoi le complément répond).
 */

const message = (partial: Partial<Message> = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c-a',
    senderId: 'u-alice',
    content: '',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 0,
    readCount: 0,
    reactionCount: 0,
    isEncrypted: false,
    translations: [],
    createdAt: new Date('2026-12-08T09:00:00.000Z'),
    ...partial,
  }) as Message;

const sticker = (id: string, senderId: string, templateId: string, extra: Partial<Message> = {}): Message =>
  ({
    ...message({ id, senderId, metadata: { sticker: { templateId } }, ...extra }),
    sender: { id: senderId, displayName: senderId === 'u-alice' ? 'Alice' : 'Bob' },
  }) as Message;

const text = (id: string, senderId: string): Message => message({ id, senderId, content: 'salut' });

let index: StickerSearchIndex;
beforeAll(async () => {
  index = await loadStickerCatalogue('en', catalogueFileFetch);
});

describe('deux moitiés envoyées par deux personnes', () => {
  test('la moitié complétée juste en dessous disparaît, et le complément devient la fusion, signée des deux, titrée dans la langue du lecteur', () => {
    const a = sticker('m1', 'u-alice', 'cat.animes.duo-calin-a');
    const b = sticker('m2', 'u-bob', 'cat.animes.duo-calin-b', { replyToId: 'm1', replyTo: a });
    const thread = stickerDuoThread([a, b], index, 'en');

    expect(thread.visible.map((m) => m.id)).toEqual(['m2']);
    expect(thread.fusions.get('m2')).toEqual({
      templateId: 'cat.animes.duo-calin',
      title: 'Hug for two',
      language: 'en',
      authors: ['Alice', 'Bob'],
    });
  });

  test('la fusion ne cite pas la moitié qu’elle vient d’absorber', () => {
    const a = sticker('m1', 'u-alice', 'cat.animes.duo-calin-a');
    const b = sticker('m2', 'u-bob', 'cat.animes.duo-calin-b', { replyToId: 'm1', replyTo: a });
    const [fused] = stickerDuoThread([a, b], index, 'en').visible;

    expect(fused?.replyToId).toBeUndefined();
    expect(fused?.replyTo).toBeUndefined();
  });

  test('complétée plus loin, la moitié reste à sa place', () => {
    const a = sticker('m1', 'u-alice', 'cat.animes.duo-tope-a');
    const between = text('m2', 'u-alice');
    const b = sticker('m3', 'u-bob', 'cat.animes.duo-tope-b', { replyToId: 'm1', replyTo: a });
    const thread = stickerDuoThread([a, between, b], index, 'fr');

    expect(thread.visible.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    expect(thread.fusions.get('m3')?.title).toBe('Tope-là à deux');
    expect(thread.visible[2]?.replyToId).toBe('m1');
  });

  test('on ne se complète pas soi-même', () => {
    const thread = stickerDuoThread([sticker('m1', 'u-alice', 'cat.animes.duo-calin-a'), sticker('m2', 'u-alice', 'cat.animes.duo-calin-b')], index, 'en');
    expect(thread.visible).toHaveLength(2);
    expect(thread.fusions.size).toBe(0);
  });

  const NOW = new Date('2026-12-08T10:00:00.000Z').getTime();
  const nothingRevealed = { now: NOW, revealedOnce: new Set<string>() };
  const halves = (protection: Partial<Message>) => {
    const a = sticker('m1', 'u-alice', 'cat.animes.duo-calin-a', protection);
    const b = sticker('m2', 'u-bob', 'cat.animes.duo-calin-b', { replyToId: 'm1', replyTo: a });
    return [a, b];
  };
  const fusedFor = (messages: readonly Message[], viewerId: string, openings = nothingRevealed) => {
    const thread = stickerDuoThread(messages, index, 'en', viewerId, openings);
    return { visible: thread.visible.map((m) => m.id), fused: thread.fusions.has('m2') };
  };

  test('une moitié protégée et ouverte garde sa rangée et ses protections : la fusion paraît sur celle de qui complète', () => {
    const [a, b] = halves({ ephemeralDuration: 30, expiresAt: new Date(NOW + 30_000) });
    const thread = stickerDuoThread([a!, b!], index, 'en', 'u-carol', nothingRevealed);
    expect(thread.visible.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(thread.visible[1]?.replyToId).toBe('m1');
    expect(thread.fusions.has('m2')).toBe(true);
  });

  test('une moitié à vue unique pas encore ouverte reste à sa place, et le complément reste une moitié', () => {
    expect(fusedFor(halves({ isViewOnce: true }), 'u-carol')).toEqual({ visible: ['m1', 'm2'], fused: false });
  });

  test('consommée, la moitié à vue unique ne fusionne pas : l’application n’a plus son contenu (#22952)', () => {
    expect(fusedFor(halves({ isViewOnce: true, viewOnceCount: 1 }), 'u-carol')).toEqual({ visible: ['m1', 'm2'], fused: false });
  });

  test('une moitié floutée non révélée ne prend pas son complément : il reste ouvert, proposé à qui peut le compléter (#22953)', () => {
    const a = sticker('m1', 'u-alice', 'cat.animes.duo-lune-a', { isBlurred: true });
    const b = sticker('m2', 'u-bob', 'cat.animes.duo-lune-b', { replyToId: 'm1', replyTo: a });
    const thread = stickerDuoThread([a, b], index, 'en', 'u-carol', nothingRevealed);
    expect(thread.awaited).toEqual({ messageId: 'm2', templateIds: ['cat.animes.duo-lune-a'] });
    expect(stickerDuoThread([a, b], index, 'en', 'u-carol', { now: NOW, revealedOnce: new Set(['m1']) }).awaited).toBeNull();
  });

  test('une moitié floutée ne fusionne qu’une fois révélée par le lecteur', () => {
    const messages = halves({ isBlurred: true });
    expect(fusedFor(messages, 'u-carol')).toEqual({ visible: ['m1', 'm2'], fused: false });
    expect(fusedFor(messages, 'u-carol', { now: NOW, revealedOnce: new Set(['m1']) })).toEqual({ visible: ['m1', 'm2'], fused: true });
  });

  test('la contagion (#8557) : le complément qui répond à une moitié floutée arrive flouté, et la fusion attend que le lecteur ait ouvert les DEUX', () => {
    const a = sticker('m1', 'u-alice', 'cat.animes.duo-lune-a', { isBlurred: true });
    const b = sticker('m2', 'u-bob', 'cat.animes.duo-lune-b', { replyToId: 'm1', replyTo: a, isBlurred: true });
    expect(fusedFor([a, b], 'u-carol', { now: NOW, revealedOnce: new Set(['m1']) })).toEqual({ visible: ['m1', 'm2'], fused: false });
    expect(fusedFor([a, b], 'u-carol', { now: NOW, revealedOnce: new Set(['m2']) })).toEqual({ visible: ['m1', 'm2'], fused: false });
    expect(fusedFor([a, b], 'u-carol', { now: NOW, revealedOnce: new Set(['m1', 'm2']) })).toEqual({ visible: ['m1', 'm2'], fused: true });
  });

  test('une moitié éphémère encore vivante fusionne ; échue, elle ne fusionne plus', () => {
    const messages = halves({ ephemeralDuration: 30, expiresAt: new Date(NOW + 30_000) });
    expect(fusedFor(messages, 'u-carol').fused).toBe(true);
    expect(fusedFor(messages, 'u-carol', { now: NOW + 60_000, revealedOnce: new Set() })).toEqual({ visible: ['m1', 'm2'], fused: false });
  });

  test('l’auteur de la moitié protégée l’a toujours vue : la fusion lui apparaît', () => {
    expect(fusedFor(halves({ isViewOnce: true }), 'u-alice').fused).toBe(true);
  });

  test('un complément protégé suit ses propres termes : pas de fusion tant que le lecteur ne l’a pas ouvert', () => {
    const a = sticker('m1', 'u-alice', 'cat.animes.duo-calin-a');
    const b = sticker('m2', 'u-bob', 'cat.animes.duo-calin-b', { replyToId: 'm1', replyTo: a, isBlurred: true });
    expect(fusedFor([a, b], 'u-carol')).toEqual({ visible: ['m1', 'm2'], fused: false });
    expect(fusedFor([a, b], 'u-carol', { now: NOW, revealedOnce: new Set(['m2']) }).fused).toBe(true);
  });

  test('une moitié supprimée ne fusionne jamais, même chez son auteur', () => {
    expect(fusedFor(halves({ deletedAt: new Date(NOW - 1000) }), 'u-alice')).toEqual({ visible: ['m1', 'm2'], fused: false });
  });

  test('sans catalogue chargé, le fil reste tel quel', () => {
    const messages = [sticker('m1', 'u-alice', 'cat.animes.duo-calin-a'), sticker('m2', 'u-bob', 'cat.animes.duo-calin-b')];
    const thread = stickerDuoThread(messages, null, 'en');
    expect(thread.visible).toBe(messages);
    expect(thread.awaited).toBeNull();
  });
});

describe('une moitié qui attend sa complémentaire', () => {
  test('la feuille du lecteur propose d’abord ce qui la complète, et le complément part en réponse à la moitié', () => {
    const messages = [text('m0', 'u-bob'), sticker('m1', 'u-alice', 'cat.animes.duo-lune-a')];
    const thread = stickerDuoThread(messages, index, 'en', 'u-bob');

    expect(thread.awaited).toEqual({ messageId: 'm1', templateIds: ['cat.animes.duo-lune-b'] });
    expect(stickerReplyTargetOf(thread.awaited, { templateId: 'cat.animes.duo-lune-b' })).toBe('m1');
    expect(stickerReplyTargetOf(thread.awaited, { templateId: 'cat.animes.calin' })).toBeNull();
  });

  test('une moitié à vue unique ne fait rien proposer, ouverte ou non : la proposition révélerait ce qu’elle cache', () => {
    const messages = [text('m0', 'u-bob'), sticker('m1', 'u-alice', 'cat.animes.duo-lune-a', { isViewOnce: true })];
    expect(stickerDuoThread(messages, index, 'en', 'u-bob').awaited).toBeNull();
    const opened = [text('m0', 'u-bob'), sticker('m1', 'u-alice', 'cat.animes.duo-lune-a', { isViewOnce: true, viewOnceCount: 1 })];
    expect(stickerDuoThread(opened, index, 'en', 'u-bob').awaited).toBeNull();
  });

  test('sa propre moitié n’attend rien de soi', () => {
    const thread = stickerDuoThread([sticker('m1', 'u-alice', 'cat.animes.duo-lune-a')], index, 'en', 'u-alice');
    expect(thread.awaited).toBeNull();
  });
});

describe('la légende d’une fusion', () => {
  test('le calque légendé quitte le dessin, tout le reste demeure : le client écrit la légende dans la langue du lecteur', () => {
    const svg = readCatalogueFile('stickers/catalogue/svg/animes/duo-calin.svg');
    const bare = withoutFusionLegend(svg);
    expect(svg).toContain('data-legende');
    expect(bare).not.toContain('data-legende');
    expect(bare.endsWith('</svg>')).toBe(true);
    expect((bare.match(/<g\b/g) ?? []).length).toBe((bare.match(/<\/g>/g) ?? []).length);
    expect(svg.length - bare.length).toBeLessThan(svg.length / 2);
  });

  test('un dessin sans légende est rendu tel quel', () => {
    const svg = '<svg viewBox="0 0 10 10"><g><rect/></g></svg>';
    expect(withoutFusionLegend(svg)).toBe(svg);
  });
});
