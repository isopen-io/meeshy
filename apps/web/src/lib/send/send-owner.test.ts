import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { createHttpTransport } from '@/lib/api/http';
import type { ImagePreparer } from '@/lib/media/prepare-image-upload';
import { heldAccount } from '@/test-support/account-hold';

import { pendingAttachmentOf } from './attachments';
import { createOutboxStore, entriesOf } from './outbox-store';
import { performSend, retrySend, type SendDeps } from './perform-send';
import { createSendSheetPorts } from './send-sheet-ports';

/**
 * #8682 — l'envoi appartient au compte du GESTE. Entre « Envoyer » et le
 * premier octet, la photo se prépare : si le compte change à ce moment-là, rien
 * ne part, et l'échec ne s'écrit pas dans la file du compte arrivé.
 */
const photo = () => new File([new Uint8Array(10)], 'photo.png', { type: 'image/png' });

function rig(options: { readonly onRequest?: (url: string) => void } = {}) {
  const urls: string[] = [];
  const answer = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    options.onRequest?.(String(input));
    return String(input).includes('attachments')
      ? new Response(JSON.stringify({ success: true, data: { attachments: [{ id: 'att-1', fileName: 'photo.png', originalName: 'photo.png', mimeType: 'image/png', fileSize: 10 }] } }), { status: 200 })
      : new Response(JSON.stringify({ success: true, data: { id: 'm1', conversationId: 'c-a', senderId: 'u-a', createdAt: '2026-12-30T10:00:00.000Z' } }), { status: 200 });
  }) as typeof fetch;
  const transport = createHttpTransport({ base: '', fetchImpl: answer, uploadFetchImpl: (url, init) => answer(url, init), timeoutMs: 0 });
  const outbox = createOutboxStore();
  const deps: SendDeps = { source: 'gateway', transport, queryClient: new QueryClient(), outbox, online: true };
  return { urls, outbox, deps };
}

const preparerThat = (act: () => void): ImagePreparer =>
  ({
    prepare: async (file: File) => (act(), file),
    prepareUploads: async (pieces: readonly { readonly file: File }[]) => (act(), pieces),
  }) as unknown as ImagePreparer;

const draft = () => ({ content: '', originalLanguage: 'fr', attachments: [pendingAttachmentOf(photo())] });

describe('le compte change pendant la préparation (#8682)', () => {
  test('performSend : aucun octet ne part, et la file du compte arrivé reste telle quelle', async () => {
    const owner = heldAccount('u:a');
    const { urls, outbox, deps } = rig();
    await performSend({
      conversationId: 'c-a',
      draft: draft(),
      viewerId: 'u-a',
      deps: { ...deps, owner, prepare: preparerThat(() => (owner.leave(), outbox.setState({ entries: {}, confirmed: {} }))) },
    });
    expect(urls).toEqual([]);
    expect(outbox.getState().entries).toEqual({});
  });

  test('retrySend : le réessai non plus, et l’entrée n’est pas marquée en échec sous le suivant', async () => {
    const { urls, outbox, deps } = rig();
    await performSend({ conversationId: 'c-a', draft: draft(), viewerId: 'u-a', deps: { ...deps, online: false, owner: heldAccount('u:a') } });
    const { clientMessageId } = entriesOf(outbox.getState(), 'c-a')[0]!.message;
    const owner = heldAccount('u:a');
    await retrySend({ conversationId: 'c-a', clientMessageId, deps: { ...deps, owner, prepare: preparerThat(owner.leave) } });
    expect(urls).toEqual([]);
    expect(entriesOf(outbox.getState(), 'c-a')[0]?.delivery).toBe('pending');
  });

  test('le compte change après le téléversement : le message ne part pas sous le suivant', async () => {
    const owner = heldAccount('u:a');
    const { urls, deps } = rig({ onRequest: owner.leave });
    await performSend({ conversationId: 'c-a', draft: draft(), viewerId: 'u-a', deps: { ...deps, owner, prepare: preparerThat(() => undefined) } });
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('attachments');
  });
});

describe('la feuille d’envoi appartient au compte qui l’a ouverte (#8682)', () => {
  test('ce compte parti, aucune de ses étapes n’atteint le réseau, et l’échec est rejouable', async () => {
    const owner = heldAccount('u:a');
    const { urls, deps } = rig();
    const ports = createSendSheetPorts({ language: 'fr', deps, owner, media: { source: 'gateway', base: 'https://passerelle.invalid', credential: () => ({ kind: 'registered', token: 'jeton' }) }, prepare: preparerThat(() => undefined), resumableCheckpoints: null });
    owner.leave();
    const results = await Promise.all([
      ports.openDirect('u-c'),
      ports.sendMessage({ conversationId: 'c-a', body: { clientMessageId: 'cm-1', content: 'privé', originalLanguage: 'fr' } }),
      ports.uploadFiles([photo()]),
      ports.uploadMedia(photo()),
      ports.createTextPost({ type: 'POST', content: 'privé' }),
    ]);
    expect(urls).toEqual([]);
    results.forEach((result) => expect(result).toMatchObject({ ok: false, status: 0, code: 'ABORTED' }));
  });
});
