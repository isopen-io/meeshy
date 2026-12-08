import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  STICKER_PAIRING_REACH,
  awaitedStickerHalf,
  resolveStickerPairings,
  type AwaitedStickerHalf,
  type StickerHalf,
  type StickerPairing,
  type StickerPairingMessage,
} from '../utils/sticker-pairing';

type PairingVector = {
  readonly _label: string;
  readonly input: readonly StickerPairingMessage[];
  readonly expected: readonly StickerPairing[];
};
type AwaitedVector = {
  readonly _label: string;
  readonly input: { readonly messages: readonly StickerPairingMessage[]; readonly viewerId: string };
  readonly expected: AwaitedStickerHalf | null;
};

const VECTORS = JSON.parse(
  readFileSync(join(__dirname, '..', 'fixtures', 'sticker-pairing', 'sticker-pairing.vectors.json'), 'utf8'),
) as { readonly pairings: readonly PairingVector[]; readonly awaited: readonly AwaitedVector[] };

describe('les vecteurs partagés (fixtures/sticker-pairing), que Swift rejoue', () => {
  it('existent, et couvrent chaque issue de la loi', () => {
    expect(VECTORS.pairings.length).toBeGreaterThanOrEqual(40);
    expect(VECTORS.awaited.length).toBeGreaterThanOrEqual(12);
    const kinds = new Set(VECTORS.pairings.flatMap((vector) => vector.expected.map((pairing) => pairing.kind)));
    expect([...kinds].sort()).toEqual(['absorbed', 'completed', 'fusion', 'none', 'open']);
    expect(VECTORS.awaited.some((vector) => vector.expected === null)).toBe(true);
    expect(VECTORS.awaited.some((vector) => vector.expected !== null)).toBe(true);
  });

  it('couvrent une moitié qui entre dans plusieurs combinaisons', () => {
    const several = VECTORS.pairings.filter((vector) => vector.input.some((message) => message.halves.length > 1));
    expect(several.length).toBeGreaterThanOrEqual(10);
    expect(VECTORS.awaited.some((vector) => (vector.expected?.complements.length ?? 0) > 1)).toBe(true);
  });

  it.each(VECTORS.pairings.map((vector) => [vector._label, vector] as const))('appariement : %s', (_label, vector) => {
    expect(resolveStickerPairings(vector.input)).toEqual(vector.expected);
  });

  it.each(VECTORS.awaited.map((vector) => [vector._label, vector] as const))('appel : %s', (_label, vector) => {
    expect(awaitedStickerHalf(vector.input.messages, vector.input.viewerId)).toEqual(vector.expected);
  });
});

describe('resolveStickerPairings', () => {
  const half = (role: 'a' | 'b', key = 'calin'): StickerHalf => ({ key, role });
  const message = (id: string, senderId: string, options: Partial<StickerPairingMessage> = {}): StickerPairingMessage => ({
    id,
    senderId,
    replyToId: null,
    halves: [],
    ...options,
  });

  it('rend un appariement par message, à la même place', () => {
    const messages = [message('m1', 'alice'), message('m2', 'alice', { halves: [half('a')] }), message('m3', 'bob', { halves: [half('b')] })];
    expect(resolveStickerPairings(messages)).toHaveLength(3);
  });

  it('ne dépend pas de ce qui suit : ajouter un message ne défait aucune fusion', () => {
    const fused = [message('m1', 'alice', { halves: [half('a')] }), message('m2', 'bob', { halves: [half('b')] })];
    const later = [...fused, message('m3', 'carol', { halves: [half('b')], replyToId: 'm1' }), message('m4', 'dan')];
    expect(resolveStickerPairings(later).slice(0, 2)).toEqual(resolveStickerPairings(fused));
  });

  it('ne dépend pas de l’ordre où un sticker déclare ses combinaisons', () => {
    const declared = [half('a'), half('a', 'ours.calin'), half('b', 'lune')];
    const complement = [half('b', 'ours.calin'), half('b')];
    const forwards = [message('m1', 'alice', { halves: declared }), message('m2', 'bob', { halves: complement })];
    const backwards = [
      message('m1', 'alice', { halves: [...declared].reverse() }),
      message('m2', 'bob', { halves: [...complement].reverse() }),
    ];
    expect(resolveStickerPairings(backwards)).toEqual(resolveStickerPairings(forwards));
    expect(resolveStickerPairings(backwards.slice(0, 1))).toEqual(resolveStickerPairings(forwards.slice(0, 1)));
  });

  it('ne modifie ni la liste reçue, ni les moitiés d’un message', () => {
    const halves = Object.freeze([half('a', 'ours.calin'), half('a')]);
    const messages = Object.freeze([message('m1', 'alice', { halves }), message('m2', 'bob', { halves: [half('b')] })]);
    expect(() => resolveStickerPairings(messages)).not.toThrow();
    expect(halves.map((entry) => entry.key)).toEqual(['ours.calin', 'calin']);
  });
});

describe('awaitedStickerHalf', () => {
  it('porte à huit messages par défaut, et la portée se règle', () => {
    expect(STICKER_PAIRING_REACH).toBe(8);
    const messages: readonly StickerPairingMessage[] = [
      { id: 'm1', senderId: 'alice', replyToId: null, halves: [{ key: 'calin', role: 'a' }] },
      { id: 'm2', senderId: 'bob', replyToId: null, halves: [] },
      { id: 'm3', senderId: 'bob', replyToId: null, halves: [] },
    ];
    expect(awaitedStickerHalf(messages, 'bob')).toEqual({ messageId: 'm1', complements: [{ key: 'calin', role: 'b' }] });
    expect(awaitedStickerHalf(messages, 'bob', 2)).toBeNull();
  });
});
