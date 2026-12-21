import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';

import { bodyKindOf, stickerOf } from './message-body';

const message = (partial: Partial<Omit<Message, 'sticker'>> & { readonly sticker?: unknown } = {}): Message =>
  ({
    id: 'm1',
    conversationId: 'c-a',
    senderId: 'u-bruno',
    content: '',
    originalLanguage: 'fr',
    messageType: 'sticker',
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
    createdAt: new Date('2026-12-15T09:00:00.000Z'),
    ...partial,
  }) as Message;

type ReadVector = { readonly _label: string; readonly input: unknown; readonly expected: unknown };

const vectors = JSON.parse(
  readFileSync(new URL('../../../../../packages/shared/fixtures/sticker-ref/sticker-ref.vectors.json', import.meta.url), 'utf8'),
) as { readonly read: readonly ReadVector[] };

describe('stickerOf lit la RÉFÉRENCE d’un sticker (#23218)', () => {
  test('une référence de pack seule, sans pièce jointe ni emoji, fait un sticker', () => {
    const ref = { kind: 'pack', pack: 'meeshy-instants', rev: 2, key: 'heure', alt: '🕒', slots: { heure: '14:05' } };
    const sticker = stickerOf(message({ sticker: { ref } }));
    expect(sticker).toEqual({ ref });
    expect(bodyKindOf(message({ sticker: { ref }, content: '14:05' })).kind).toBe('sticker');
  });

  test('le descripteur hérité voyage À CÔTÉ de la référence (l’emoji projeté pour les anciens lecteurs)', () => {
    const ref = { kind: 'emoji', key: '1f600' };
    expect(stickerOf(message({ sticker: { emoji: '😀', ref } }))).toEqual({ emoji: '😀', ref });
  });

  test('une clé étrangère dans la référence reste dehors : la lecture copie champ par champ', () => {
    const sticker = stickerOf(message({ sticker: { ref: { kind: 'user', id: 'a'.repeat(32), alt: 'chat', url: 'https://ailleurs.example/x.png' } } }));
    expect(sticker?.ref).toEqual({ kind: 'user', id: 'a'.repeat(32), alt: 'chat' });
  });

  test('une référence illisible tombe seule : le descripteur hérité reste servi', () => {
    expect(stickerOf(message({ sticker: { emoji: '🔥', ref: { kind: 'pack', pack: 'x' } } }))).toEqual({ emoji: '🔥' });
    expect(stickerOf(message({ sticker: { ref: { kind: 'pack', pack: 'x' } } }))).toBeNull();
  });

  test('la référence se lit aussi dans metadata.sticker (REST d’un client plus ancien)', () => {
    const ref = { kind: 'emoji', key: '1f600' };
    expect(stickerOf(message({ metadata: { sticker: { ref } } }))?.ref).toEqual(ref);
  });

  vectors.read.forEach((vector) => {
    test(`vecteur partagé rejoué à l’identique : ${vector._label}`, () => {
      const ref = stickerOf(message({ sticker: { emoji: '🙂', ref: vector.input } }))?.ref;
      if (vector.expected === null) expect(ref).toBeUndefined();
      else expect(ref).toEqual(vector.expected as never);
    });
  });
});
