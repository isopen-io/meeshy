import { describe, it, expect } from 'vitest';
import {
  STICKER_LIMITS,
  stickerFitWithin,
  stickerMimeFromSignature,
  isStickerAnimatedGif,
  isStickerAnimated,
  isStickerAnimatedWebp,
  stickerStoredMime,
  readStickerSourceKey,
  stickerSourceKeyDigest,
  isStickerPublicId,
  STICKER_PUBLIC_ID_LENGTH,
  STICKER_SOURCE_KEY_LIMITS,
} from '../sticker-definition';
import { STICKER_REF_LIMITS, readStickerRef } from '../sticker-ref';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);
const png = (): Uint8Array => bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d);
const gif = (): Uint8Array => bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0);
const webp = (): Uint8Array => bytes(0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50);
const jpeg = (): Uint8Array => bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10);

describe('stickerMimeFromSignature', () => {
  it('reads the real type from the bytes, whatever the file claims', () => {
    expect(stickerMimeFromSignature(png())).toBe('image/png');
    expect(stickerMimeFromSignature(gif())).toBe('image/gif');
    expect(stickerMimeFromSignature(webp())).toBe('image/webp');
  });

  it('accepts a JPEG photo pasted from elsewhere, and keeps it as WebP', () => {
    expect(stickerMimeFromSignature(jpeg())).toBe('image/jpeg');
    expect(stickerStoredMime('image/jpeg')).toBe('image/webp');
    expect(stickerStoredMime('image/gif')).toBe('image/gif');
  });

  it('refuses anything that is not an image it can keep', () => {
    expect(stickerMimeFromSignature(bytes(0x25, 0x50, 0x44, 0x46))).toBeNull();
    expect(stickerMimeFromSignature(bytes())).toBeNull();
  });

  it('refuses a RIFF container that is not WebP', () => {
    expect(stickerMimeFromSignature(bytes(0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x41, 0x56, 0x45))).toBeNull();
  });
});

describe('stickerFitWithin', () => {
  it('keeps an image that already fits', () => {
    expect(stickerFitWithin({ width: 300, height: 200 })).toEqual({ width: 300, height: 200 });
  });

  it('shrinks the longest side to the sticker edge and keeps the ratio', () => {
    expect(stickerFitWithin({ width: 2048, height: 1024 })).toEqual({ width: STICKER_LIMITS.maxEdge, height: 256 });
    expect(stickerFitWithin({ width: 1000, height: 4000 })).toEqual({ width: 128, height: STICKER_LIMITS.maxEdge });
  });

  it('never returns a zero side for an extreme ratio', () => {
    expect(stickerFitWithin({ width: 10000, height: 3 })).toEqual({ width: 512, height: 1 });
  });
});

describe('isStickerAnimatedGif', () => {
  const frame = [0x21, 0xf9, 0x04, 0, 0, 0, 0, 0, 0x2c];
  it('sees more than one graphic control block as an animation', () => {
    expect(isStickerAnimatedGif(bytes(...gif(), ...frame, ...frame))).toBe(true);
  });

  it('treats a single-frame GIF and any other format as still', () => {
    expect(isStickerAnimatedGif(bytes(...gif(), ...frame))).toBe(false);
    expect(isStickerAnimatedGif(png())).toBe(false);
  });
});

describe('isStickerAnimatedWebp', () => {
  const vp8x = (flags: number) =>
    bytes(0x52, 0x49, 0x46, 0x46, 30, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0, flags, 0, 0, 0);

  it('reads the animation flag of an extended WebP', () => {
    expect(isStickerAnimatedWebp(vp8x(0x02))).toBe(true);
    expect(isStickerAnimatedWebp(vp8x(0x10))).toBe(false);
    expect(isStickerAnimated(vp8x(0x12))).toBe(true);
  });

  it('a simple WebP or another format never moves', () => {
    expect(isStickerAnimatedWebp(webp())).toBe(false);
    expect(isStickerAnimated(png())).toBe(false);
  });
});

describe('readStickerSourceKey — l’identité d’une source, calculée avant toute conversion (#23143)', () => {
  const digest = 'a'.repeat(64);

  it('admits a Genmoji by its content identifier and any other source by the SHA-256 of its received bytes', () => {
    expect(readStickerSourceKey('genmoji:4F3B9C2E-1A7D-4C55-9E2B-7D1F0A6C3B88')).toBe('genmoji:4F3B9C2E-1A7D-4C55-9E2B-7D1F0A6C3B88');
    expect(readStickerSourceKey(`sha256:${digest}`)).toBe(`sha256:${digest}`);
  });

  it('refuses a digest that is not 64 lowercase hexadecimal characters', () => {
    expect(readStickerSourceKey(`sha256:${'A'.repeat(64)}`)).toBeNull();
    expect(readStickerSourceKey(`sha256:${'a'.repeat(63)}`)).toBeNull();
    expect(readStickerSourceKey(`sha256:${'a'.repeat(65)}`)).toBeNull();
  });

  it('refuses an empty, blank, overlong or controlled Genmoji identifier', () => {
    expect(readStickerSourceKey('genmoji:')).toBeNull();
    expect(readStickerSourceKey('genmoji: x')).toBeNull();
    expect(readStickerSourceKey(`genmoji:${'x'.repeat(STICKER_SOURCE_KEY_LIMITS.maxGenmojiIdLength + 1)}`)).toBeNull();
    expect(readStickerSourceKey(`genmoji:${'x'.repeat(STICKER_SOURCE_KEY_LIMITS.maxGenmojiIdLength)}`)).not.toBeNull();
    expect(readStickerSourceKey('genmoji:abc\n')).toBeNull();
  });

  it('refuses any other kind, a bare digest, and what is not a string', () => {
    expect(readStickerSourceKey(`md5:${'a'.repeat(32)}`)).toBeNull();
    expect(readStickerSourceKey(digest)).toBeNull();
    expect(readStickerSourceKey(42)).toBeNull();
    expect(readStickerSourceKey(null)).toBeNull();
  });

  it('gives the digest of a byte source, and none for a Genmoji', () => {
    expect(stickerSourceKeyDigest(`sha256:${digest}`)).toBe(digest);
    expect(stickerSourceKeyDigest('genmoji:abc')).toBeNull();
  });
});

describe('isStickerPublicId — l’identifiant opaque d’un sticker de bibliothèque (#23143)', () => {
  it('is exactly the id a user sticker reference carries', () => {
    const id = '0123456789abcdef0123456789abcdef';
    expect(STICKER_PUBLIC_ID_LENGTH).toBe(STICKER_REF_LIMITS.userIdLength);
    expect(isStickerPublicId(id)).toBe(true);
    expect(readStickerRef({ kind: 'user', id, alt: '🙂' })).toEqual({ kind: 'user', id, alt: '🙂' });
  });

  it('refuses an ObjectId, an uppercase id and any other length', () => {
    expect(isStickerPublicId('65f0c0ffee0000000000a11c')).toBe(false);
    expect(isStickerPublicId('0123456789ABCDEF0123456789ABCDEF')).toBe(false);
    expect(isStickerPublicId(`${'a'.repeat(31)}`)).toBe(false);
  });
});
