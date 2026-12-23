import { describe, expect, test } from 'bun:test';

import type { Credential } from '@/lib/api/http';

import { createDownloadProgressStore } from './download-progress';
import { fetchPiece } from './save-piece';

/**
 * #25141 — ENREGISTRER UNE PIÈCE MONTRE SA PROGRESSION SUR LE CONTENU. Le chemin
 * explicite (`fetchPiece`) alimente le store par pièce que la tuile lit, et sa
 * promesse d'annulation s'appuie sur le `signal` de `downloadFile`.
 */
const credential = (): Credential => ({ kind: 'registered', token: 't' }) as Credential;
const attachment = { id: 'att-1', fileUrl: 'https://cdn/x.bin', mimeType: 'application/octet-stream', originalName: 'x.bin', fileSize: 6 };

const streamOf = (chunks: readonly Uint8Array[], gate?: Promise<void>): ReadableStream<Uint8Array> => {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (i > 0 && gate !== undefined) await gate;
      const next = chunks[i++];
      if (next === undefined) controller.close();
      else controller.enqueue(next);
    },
  });
};

const responseOf = (body: ReadableStream<Uint8Array>, length: number): Response =>
  new Response(body, { status: 200, headers: { 'content-length': String(length), 'content-type': 'application/octet-stream' } });

describe('fetchPiece — la progression de l’enregistrement', () => {
  test('la pièce avance dans le store pendant le téléchargement, puis l’entrée disparaît', async () => {
    const progress = createDownloadProgressStore();
    const seen: Array<number | null | undefined> = [];
    progress.subscribe((state) => seen.push(state.entries['att-1']?.fraction));
    const result = await fetchPiece(attachment, {
      progress,
      deps: { credential, fetchImpl: (async () => responseOf(streamOf([new Uint8Array(2), new Uint8Array(4)]), 6)) as unknown as typeof fetch },
    });
    expect(result.status).toBe('ready');
    expect(seen).toContain(1 / 3);
    expect(seen).toContain(1);
    expect(progress.getState().entries).toEqual({});
  });

  test('annuler depuis le contenu arrête le téléchargement : « Enregistrement annulé », rien d’enregistré', async () => {
    const progress = createDownloadProgressStore();
    let open: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const run = fetchPiece(attachment, {
      progress,
      deps: { credential, fetchImpl: (async () => responseOf(streamOf([new Uint8Array(2), new Uint8Array(4)], gate), 6)) as unknown as typeof fetch },
    });
    await new Promise((r) => setTimeout(r, 10));
    progress.getState().cancel('att-1');
    open();
    const result = await run;
    expect(result).toEqual({ status: 'failed', notice: 'media.viewer.save_cancelled' });
    expect(progress.getState().entries).toEqual({});
  });

  test('un échec réseau libère aussi la pièce', async () => {
    const progress = createDownloadProgressStore();
    const result = await fetchPiece(attachment, {
      progress,
      deps: { credential, fetchImpl: (async () => { throw new TypeError('coupé'); }) as unknown as typeof fetch },
    });
    expect(result).toEqual({ status: 'failed', notice: 'media.viewer.offline' });
    expect(progress.getState().entries).toEqual({});
  });
});
