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

  const protections: readonly (readonly [string, Partial<Message>])[] = [
    ['à vue unique', { isViewOnce: true }],
    ['flouté', { isBlurred: true }],
    ['éphémère', { ephemeralDuration: 30 }],
    ['qui expire', { expiresAt: new Date('2026-12-09T00:00:00.000Z') }],
    ['supprimé', { deletedAt: new Date('2026-12-08T09:30:00.000Z') }],
  ];
  protections.forEach(([label, protection]) => test(`une moitié ${label} ne s’apparie jamais`, () => {
    const a = sticker('m1', 'u-alice', 'cat.animes.duo-calin-a', protection);
    const b = sticker('m2', 'u-bob', 'cat.animes.duo-calin-b');
    const thread = stickerDuoThread([a, b], index, 'en');
    expect(thread.visible).toHaveLength(2);
    expect(thread.fusions.size).toBe(0);
  }));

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
