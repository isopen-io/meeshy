import { describe, expect, test } from 'bun:test';

import { apiConfig } from '@/lib/api/config';
import type { Credential } from '@/lib/api/http';
import { attachmentSrc } from '@/lib/api/media-url';

import { downloadFile, isOwnGateway } from './download-file';
import { createDownloadProgressStore } from './download-progress';
import { fetchPiece } from './save-piece';

const CREDENTIAL: Credential = { kind: 'registered', token: 'jwt-secret' };

type Sent = { readonly url: string; readonly init: RequestInit };

function network() {
  const sent: Sent[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    sent.push({ url, init });
    return new Response('octets', { headers: { 'content-type': 'image/jpeg' } });
  }) as unknown as typeof fetch;
  return { sent, fetchImpl };
}

const download = (url: string, credential: Credential | null, base = 'https://gate.meeshy.me') => {
  const { sent, fetchImpl } = network();
  return downloadFile({ url, fallbackMediaId: 'm', deps: { fetchImpl, credential: () => credential, base }, onProgress: () => undefined }).then((result) => ({ result: result.status, headers: sent[0]?.init.headers }));
};

describe('le crédential ne part que vers notre passerelle', () => {
  test('la passerelle le reçoit', async () => {
    expect(await download('https://gate.meeshy.me/api/v1/attachments/file/x.jpg', CREDENTIAL)).toEqual({ result: 'ready', headers: { Authorization: 'Bearer jwt-secret' } });
  });

  for (const url of [
    'https://evil.example/x.jpg',
    'https://gate.meeshy.me.evil.example/x.jpg',
    'https://gate.meeshy.me@evil.example/x.jpg',
    'https://gate.meeshy.me:8443/x.jpg',
    'http://gate.meeshy.me/x.jpg',
    '//evil.example/x.jpg',
    '/\\evil.example/x.jpg',
  ])
    test(`${url} ne le reçoit pas`, async () => {
      expect(isOwnGateway(url, 'https://gate.meeshy.me')).toBe(false);
      expect((await download(url, CREDENTIAL)).headers).toBeUndefined();
    });

  test('le magasin statique, public, descend encore, avec ou sans session', async () => {
    expect(await download('https://static.meeshy.me/u/i/2025/11/plage.jpg', CREDENTIAL)).toEqual({ result: 'ready', headers: undefined });
    expect((await download('https://static.meeshy.me/u/i/2025/11/plage.jpg', null)).result).toBe('ready');
  });

  test('sans session, la passerelle n’est pas appelée', async () => {
    expect((await download('https://gate.meeshy.me/api/v1/attachments/file/x.jpg', null)).result).toBe('unavailable');
  });

  test('derrière le mandataire de développement (base vide), l’adresse relative est la nôtre', () => {
    expect([isOwnGateway('/api/v1/attachments/file/x.jpg', ''), isOwnGateway('https://evil.example/x.jpg', '')]).toEqual([true, false]);
  });

  test('chaque forme d’adresse que la passerelle sert garde le crédential', () => {
    for (const served of ['2026/09/u/plage.jpg', '/api/v1/attachments/file/2026%2F09%2Fu%2Fplage.jpg', 'https://gate.meeshy.me/2026/09/u/plage.jpg']) expect(isOwnGateway(attachmentSrc(served), apiConfig.base)).toBe(true);
  });
});

describe('un téléchargement pour le Kernel ne laisse pas de copie', () => {
  const media = { id: 'm1', fileUrl: '2026/09/u/plage.jpg', mimeType: 'image/jpeg', originalName: 'plage.jpg' };

  test('il demande au navigateur de ne rien garder', async () => {
    const { sent, fetchImpl } = network();
    await fetchPiece(media, { cache: 'no-store', progress: createDownloadProgressStore(), deps: { fetchImpl, credential: () => CREDENTIAL } });
    expect(sent.map(({ init }) => init.cache)).toEqual(['no-store']);
  });

  test('le signal de l’hôte l’annule, avant comme pendant', async () => {
    const hanging = ((_: string, init: RequestInit) => new Promise((_done, failed) => init.signal?.aborted === true ? failed(new Error('aborted')) : init.signal?.addEventListener('abort', () => failed(new Error('aborted'))))) as unknown as typeof fetch;
    const deps = { fetchImpl: hanging, credential: () => CREDENTIAL };
    const host = new AbortController();
    const during = fetchPiece(media, { signal: host.signal, progress: createDownloadProgressStore(), deps });
    setTimeout(() => host.abort(), 5);
    expect(await during).toEqual({ status: 'failed', notice: 'media.viewer.save_cancelled' });
    expect(await fetchPiece(media, { signal: host.signal, progress: createDownloadProgressStore(), deps })).toEqual({ status: 'failed', notice: 'media.viewer.save_cancelled' });
  });
});
