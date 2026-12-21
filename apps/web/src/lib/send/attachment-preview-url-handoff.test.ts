import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { leasePreviewUrl, previewUrlFor, retirePreviewUrl } from './attachment-preview-url';

/**
 * LE RELAIS DU `blob:` À L'URL SERVEUR (#25136, l'« issue compagnon » que
 * `attachment-preview-url.ts` annonçait) — le `blob:` est révoqué une fois
 * l'URL servie peinte, jamais tant qu'un élément l'affiche encore.
 */
beforeAll(() => ensureHappyDomRegistered());
afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const revoked: string[] = [];
const realRevoke = URL.revokeObjectURL;

beforeEach(() => {
  revoked.length = 0;
  URL.revokeObjectURL = (url: string) => {
    revoked.push(url);
  };
});

afterEach(() => {
  URL.revokeObjectURL = realRevoke;
});

const blobOf = (localId: string): string => previewUrlFor(localId, new File([new Uint8Array([1])], 'p.jpg', { type: 'image/jpeg' }));

describe('retirePreviewUrl', () => {
  test('sans élément qui l’affiche : révoqué tout de suite, et la carte l’oublie (une URL neuve ensuite)', () => {
    const url = blobOf('pending-h1');
    retirePreviewUrl(url);
    expect(revoked).toEqual([url]);
    expect(blobOf('pending-h1')).not.toBe(url);
  });

  test('un élément le tient encore : rien n’est révoqué avant que le dernier le lâche', () => {
    const url = blobOf('pending-h2');
    const releaseA = leasePreviewUrl(url);
    const releaseB = leasePreviewUrl(url);
    retirePreviewUrl(url);
    expect(revoked).toEqual([]);
    releaseA();
    expect(revoked).toEqual([]);
    releaseB();
    expect(revoked).toEqual([url]);
  });

  test('lâcher deux fois le même bail ne compte qu’une fois', () => {
    const url = blobOf('pending-h3');
    const releaseA = leasePreviewUrl(url);
    const releaseB = leasePreviewUrl(url);
    retirePreviewUrl(url);
    releaseA();
    releaseA();
    expect(revoked).toEqual([]);
    releaseB();
    expect(revoked).toEqual([url]);
  });

  test('un bail lâché SANS retrait ne révoque rien (la bulle optimiste vit encore)', () => {
    const url = blobOf('pending-h4');
    leasePreviewUrl(url)();
    expect(revoked).toEqual([]);
    retirePreviewUrl(url);
  });

  test('une URL serveur ou inconnue : aucun effet', () => {
    retirePreviewUrl('https://gate.meeshy.me/2026/12/u/p.webp');
    retirePreviewUrl('blob:http://localhost/jamais-créé');
    expect(revoked).toEqual([]);
  });
});
