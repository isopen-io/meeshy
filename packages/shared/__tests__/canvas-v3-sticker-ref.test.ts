import { describe, it, expect } from 'vitest';
import { ObjectV3Schema } from '../types/canvas-v3';

const objectOf = (kind: string, payload: Record<string, unknown>) => ({
  id: 'o1',
  kind,
  anchor: { t: 'free', x: 0.5, y: 0.5 },
  plane: 'fg',
  z: 1,
  transform: { scale: 1, rotation: 0, opacity: 1 },
  payload,
});

const messagesOf = (input: unknown): string[] => {
  const parsed = ObjectV3Schema.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

describe("l'objet sticker d'une scène porte une référence OPTIONNELLE (#23142)", () => {
  it('sans référence, un sticker reste valide (les anciennes scènes gardent leur image)', () => {
    expect(messagesOf(objectOf('sticker', { emoji: '🔥', postMediaId: 'm1' }))).toEqual([]);
  });

  it('une référence bien formée est admise', () => {
    expect(messagesOf(objectOf('sticker', { ref: { kind: 'pack', pack: 'mee', rev: 1, key: 'coucou', alt: '👋' } }))).toEqual([]);
  });

  it('une référence malformée est refusée', () => {
    expect(messagesOf(objectOf('sticker', { ref: { kind: 'pack', pack: 'mee' } }))).toEqual(['STICKER_REF_MALFORMED']);
  });

  it("une référence posée sur un objet qui n'est pas un sticker est refusée", () => {
    expect(messagesOf(objectOf('text', { text: 'x', ref: { kind: 'emoji', key: '1f44b' } }))).toEqual(['STICKER_REF_ON_NON_STICKER:text']);
  });

  it('`ref: null` vaut absent', () => {
    expect(messagesOf(objectOf('sticker', { ref: null, emoji: '🔥' }))).toEqual([]);
  });
});
