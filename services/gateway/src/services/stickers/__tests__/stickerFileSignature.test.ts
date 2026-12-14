/**
 * L'adresse signée, courte, d'un sticker de bibliothèque (#23143) : elle lie le sticker, le lecteur et une
 * échéance ; une adresse expirée, falsifiée, ou signée par une autre clé est refusée.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  STICKER_FILE_URL_LIFETIME_SECONDS,
  STICKER_FILE_URL_STEP_SECONDS,
  checkStickerFileToken,
  signStickerFileUrl,
  type StickerReader,
} from '../stickerFileSignature';

const KEY = Buffer.alloc(32, 7);
const OTHER = Buffer.alloc(32, 9);
const PUBLIC_ID = '0123456789abcdef0123456789abcdef';
const ALICE: StickerReader = { kind: 'user', userId: '65f0c0ffee0000000000a11c' };
const GUEST: StickerReader = { kind: 'participant', participantId: '65f0c0ffee0000000000c0e5' };
const NOW = new Date('2026-12-11T10:02:00Z');

const tokenOf = (url: string) => url.split('/').pop() ?? '';

function signed(reader: StickerReader = ALICE, keys = { current: KEY, previous: null }) {
  const out = signStickerFileUrl({ grant: { publicId: PUBLIC_ID, reader }, keys, now: NOW });
  if (out === null) throw new Error('non signé');
  return out;
}

describe('signStickerFileUrl', () => {
  it('rend une adresse sous /api/v1/stickers/file, valable au moins la durée de vie et au plus un pas de plus', () => {
    const { url, expiresAt } = signed();

    expect(url.startsWith('/api/v1/stickers/file/')).toBe(true);
    const remaining = (expiresAt.getTime() - NOW.getTime()) / 1000;
    expect(remaining).toBeGreaterThanOrEqual(STICKER_FILE_URL_LIFETIME_SECONDS);
    expect(remaining).toBeLessThanOrEqual(STICKER_FILE_URL_LIFETIME_SECONDS + STICKER_FILE_URL_STEP_SECONDS);
  });

  it('rend la même adresse dans le même pas', () => {
    const later = new Date(NOW.getTime() + 30_000);
    const again = signStickerFileUrl({ grant: { publicId: PUBLIC_ID, reader: ALICE }, keys: { current: KEY, previous: null }, now: later });

    expect(again?.url).toBe(signed().url);
  });

  it('ne signe rien sans clé courante (fail-closed)', () => {
    expect(signStickerFileUrl({ grant: { publicId: PUBLIC_ID, reader: ALICE }, keys: { current: null, previous: KEY }, now: NOW })).toBeNull();
  });

  it('ne nomme ni le compte du propriétaire ni le fichier : seulement le publicId et le lecteur', () => {
    const token = tokenOf(signed().url);

    expect(token.split('.').slice(0, 2)).toEqual([PUBLIC_ID, `u${ALICE.kind === 'user' ? ALICE.userId : ''}`]);
  });
});

describe('checkStickerFileToken', () => {
  const keys = { current: KEY, previous: null };

  it('rend le sticker et le lecteur d’une adresse valide, invité de lien compris', () => {
    expect(checkStickerFileToken({ token: tokenOf(signed().url), keys, now: NOW })).toEqual(
      expect.objectContaining({ kind: 'valid', publicId: PUBLIC_ID, reader: ALICE }),
    );
    expect(checkStickerFileToken({ token: tokenOf(signed(GUEST).url), keys, now: NOW })).toEqual(
      expect.objectContaining({ kind: 'valid', reader: GUEST }),
    );
  });

  it('refuse une adresse expirée', () => {
    const { url, expiresAt } = signed();

    expect(checkStickerFileToken({ token: tokenOf(url), keys, now: new Date(expiresAt.getTime() + 1000) })).toEqual({ kind: 'invalid', reason: 'expired' });
  });

  it('refuse une échéance réécrite comme une falsification', () => {
    const [id, reader, expiry, signature] = tokenOf(signed().url).split('.');
    const forged = [id, reader, String(Number(expiry) + 60), signature].join('.');

    expect(checkStickerFileToken({ token: forged, keys, now: NOW })).toEqual({ kind: 'invalid', reason: 'mismatch' });
  });

  it('refuse l’adresse remise à un lecteur quand un autre la présente', () => {
    const [id, , expiry, signature] = tokenOf(signed().url).split('.');
    const borrowed = [id, `u65f0c0ffee0000000000b0b0`, expiry, signature].join('.');

    expect(checkStickerFileToken({ token: borrowed, keys, now: NOW })).toEqual({ kind: 'invalid', reason: 'mismatch' });
  });

  it('accepte la clé précédente pendant une rotation, refuse une clé étrangère', () => {
    const token = tokenOf(signed().url);

    expect(checkStickerFileToken({ token, keys: { current: OTHER, previous: KEY }, now: NOW }).kind).toBe('valid');
    expect(checkStickerFileToken({ token, keys: { current: OTHER, previous: null }, now: NOW })).toEqual({ kind: 'invalid', reason: 'mismatch' });
    expect(checkStickerFileToken({ token, keys: { current: null, previous: null }, now: NOW })).toEqual({ kind: 'invalid', reason: 'no-key' });
  });

  it('refuse une forme étrangère, dont une adresse de pièce jointe', () => {
    expect(checkStickerFileToken({ token: 'abc', keys, now: NOW })).toEqual({ kind: 'invalid', reason: 'malformed' });
    expect(checkStickerFileToken({ token: `65f0c0ffee0000000000a11c.65f0c0ffee0000000000a11c.1.${'A'.repeat(22)}`, keys, now: NOW })).toEqual({
      kind: 'invalid',
      reason: 'malformed',
    });
  });

  it('refuse une échéance au-delà de ce que ce serveur émet', () => {
    const { url } = signed();
    const past = new Date(NOW.getTime() - 3600_000);

    expect(checkStickerFileToken({ token: tokenOf(url), keys, now: past })).toEqual({ kind: 'invalid', reason: 'beyond-lifetime' });
  });
});
