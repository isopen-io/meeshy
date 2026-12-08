import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  STICKER_PAIRING_REACH,
  awaitedStickerHalf,
  resolveStickerPairings,
  stickerHalfOf,
  type AwaitedStickerHalf,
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
    expect(VECTORS.pairings.length).toBeGreaterThanOrEqual(25);
    expect(VECTORS.awaited.length).toBeGreaterThanOrEqual(10);
    const kinds = new Set(VECTORS.pairings.flatMap((vector) => vector.expected.map((pairing) => pairing.kind)));
    expect([...kinds].sort()).toEqual(['absorbed', 'completed', 'fusion', 'none', 'open']);
    expect(VECTORS.awaited.some((vector) => vector.expected === null)).toBe(true);
    expect(VECTORS.awaited.some((vector) => vector.expected !== null)).toBe(true);
  });

  it.each(VECTORS.pairings.map((vector) => [vector._label, vector] as const))('appariement : %s', (_label, vector) => {
    expect(resolveStickerPairings(vector.input)).toEqual(vector.expected);
  });

  it.each(VECTORS.awaited.map((vector) => [vector._label, vector] as const))('appel : %s', (_label, vector) => {
    expect(awaitedStickerHalf(vector.input.messages, vector.input.viewerId)).toEqual(vector.expected);
  });
});

describe('resolveStickerPairings', () => {
  const half = (role: 'a' | 'b', key = 'calin') => ({ key, role });
  const message = (id: string, senderId: string, options: Partial<StickerPairingMessage> = {}): StickerPairingMessage => ({
    id,
    senderId,
    replyToId: null,
    half: null,
    ...options,
  });

  it('rend un appariement par message, à la même place', () => {
    const messages = [message('m1', 'alice'), message('m2', 'alice', { half: half('a') }), message('m3', 'bob', { half: half('b') })];
    expect(resolveStickerPairings(messages)).toHaveLength(3);
  });

  it('ne dépend pas de ce qui suit : ajouter un message ne défait aucune fusion', () => {
    const fused = [message('m1', 'alice', { half: half('a') }), message('m2', 'bob', { half: half('b') })];
    const later = [...fused, message('m3', 'carol', { half: half('b'), replyToId: 'm1' }), message('m4', 'dan')];
    expect(resolveStickerPairings(later).slice(0, 2)).toEqual(resolveStickerPairings(fused));
  });

  it('ne modifie pas la liste reçue', () => {
    const messages = Object.freeze([message('m1', 'alice', { half: half('a') }), message('m2', 'bob', { half: half('b') })]);
    expect(() => resolveStickerPairings(messages)).not.toThrow();
  });
});

describe('awaitedStickerHalf', () => {
  it('porte à huit messages par défaut, et la portée se règle', () => {
    expect(STICKER_PAIRING_REACH).toBe(8);
    const messages: readonly StickerPairingMessage[] = [
      { id: 'm1', senderId: 'alice', replyToId: null, half: { key: 'calin', role: 'a' } },
      { id: 'm2', senderId: 'bob', replyToId: null, half: null },
      { id: 'm3', senderId: 'bob', replyToId: null, half: null },
    ];
    expect(awaitedStickerHalf(messages, 'bob')).toEqual({ messageId: 'm1', key: 'calin', role: 'b' });
    expect(awaitedStickerHalf(messages, 'bob', 2)).toBeNull();
  });
});

describe('stickerHalfOf', () => {
  it('lit une moitié dans la sémantique du catalogue', () => {
    expect(stickerHalfOf({ key: 'calin', role: 'a' })).toEqual({ key: 'calin', role: 'a' });
    expect(stickerHalfOf({ key: 'tope', role: 'b' })).toEqual({ key: 'tope', role: 'b' });
  });

  it('ne prend pas le sticker entier pour une moitié', () => {
    expect(stickerHalfOf({ key: 'calin', role: 'fusion' })).toBeNull();
  });

  it('rend nul quand le sticker ne se joue pas à deux', () => {
    expect(stickerHalfOf(undefined)).toBeNull();
    expect(stickerHalfOf(null)).toBeNull();
  });
});
