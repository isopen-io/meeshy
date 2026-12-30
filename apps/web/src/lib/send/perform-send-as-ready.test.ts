import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { createHttpTransport } from '@/lib/api/http';
import type { ImagePreparer } from '@/lib/media/prepare-image-upload';

import { pendingAttachmentOf } from './attachments';
import { cancelSend } from './discard-send';
import { createMountedPieces } from './mounted-pieces';
import { createOutboxStore, entriesOf } from './outbox-store';
import { performSend, retrySend, type SendDeps } from './perform-send';
import { SEND_CANCELLED } from './send-cancel';
import { createSendProgressStore } from './send-progress';

/**
 * UN MESSAGE PART PHOTO PRÊTE APRÈS PHOTO PRÊTE (#26814) — la première monte
 * pendant que les autres se compressent, et le message garde l'ordre choisi.
 */
const media = { source: 'gateway', base: '', credential: () => null } as const;
const photo = (name: string, bytes = 100): File => new File([new Uint8Array(bytes)], name, { type: 'image/jpeg' });
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

async function until(fact: string, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error(`jamais vu : ${fact}`);
    await turn();
  }
}

/** Un préparateur dont chaque photo se termine quand le témoin le dit. */
function handPrepared(): { readonly prepare: ImagePreparer; readonly finish: (...names: readonly string[]) => Promise<void> } {
  const waiting = new Map<string, () => void>();
  const known = new Map<File, Promise<File>>();
  const prepareOne = (file: File): Promise<File> => {
    const result = known.get(file) ?? new Promise<File>((resolve) => void waiting.set(file.name, () => resolve(file)));
    known.set(file, result);
    return result;
  };
  return {
    prepare: {
      prepare: prepareOne,
      transcode: async () => null,
      prepareUploads: (pending, onPrepared) =>
        Promise.all(
          pending.map(async (piece) => {
            const ready = { ...piece, file: await prepareOne(piece.file) };
            onPrepared?.(ready);
            return ready;
          }),
        ),
    },
    finish: async (...names) => {
      names.forEach((name) => waiting.get(name)?.());
      await turn();
    },
  };
}

type Request = { readonly names: readonly string[]; readonly progress: (sent: number, total: number) => void; readonly keep: () => Promise<void>; readonly refuse: () => Promise<void> };

function rig({ hasTransfer = true }: { readonly hasTransfer?: boolean } = {}) {
  const { prepare, finish } = handPrepared();
  const progress = createSendProgressStore();
  const outbox = createOutboxStore();
  const requests: Request[] = [];
  const posted: { readonly attachmentIds?: readonly string[] }[] = [];
  const upload = (init: { readonly body?: unknown; readonly signal?: AbortSignal | null }, onUploadProgress: (sent: number, total: number) => void): Promise<Response> =>
    new Promise((resolve, reject) => {
      const names = ((init.body as FormData).getAll('files') as File[]).map((file) => file.name);
      init.signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')));
      const attachments = names.map((name) => ({ id: `att-${name}`, fileName: name, originalName: name, mimeType: 'image/jpeg', fileSize: 100 }));
      const answer = async (response: Response) => {
        resolve(response);
        await turn();
      };
      requests.push({ names, progress: onUploadProgress, keep: () => answer(json({ success: true, data: { attachments } })), refuse: () => answer(json({ success: false, error: 'boom' }, 500)) });
    });
  const transport = createHttpTransport({
    base: '',
    fetchImpl: (async (url: string, init: RequestInit) => {
      if (!String(url).includes('/messages')) return upload(init, () => undefined);
      posted.push(JSON.parse(String(init.body)));
      return json({ success: true, data: { id: 'm1', clientMessageId: 'x', conversationId: 'c-a', senderId: 'u', createdAt: '2026-12-30T10:00:00.000Z' } });
    }) as unknown as typeof fetch,
    uploadFetchImpl: (_url, init, options) => upload(init, options.onUploadProgress),
    timeoutMs: 0,
  });
  const deps: SendDeps = {
    source: 'gateway',
    transport,
    queryClient: new QueryClient(),
    outbox,
    online: true,
    prepare,
    ...(hasTransfer ? { transfer: { progress, media, mounted: createMountedPieces({ now: () => 0 }) } } : {}),
  };
  const attachments = ['a.jpg', 'b.jpg', 'c.jpg'].map((name) => pendingAttachmentOf(photo(name)));
  const sending = performSend({ conversationId: 'c-a', draft: { content: '', originalLanguage: 'fr', attachments }, viewerId: 'u', deps });
  const entry = () => entriesOf(outbox.getState(), 'c-a')[0];
  const id = () => entry()?.message.clientMessageId ?? '';
  const sent = async (count: number) => {
    await until(`${count} requête(s)`, () => requests.length >= count);
    await turn();
    return requests.map(({ names }) => names);
  };
  const pieces = () => attachments.map(({ localId }) => progress.getState().pieces[localId]);
  return { deps, finish, progress, requests, posted, sending, entry, id, sent, pieces };
}

describe('performSend — la première photo n’attend pas les autres', () => {
  test('elle part pendant que les autres se compressent, chaque requête emporte ce qui est prêt, et l’ordre choisi tient', async () => {
    const { finish, sending, requests, posted, sent, pieces } = rig();
    await turn();
    expect(requests).toHaveLength(0);
    expect(pieces().map((piece) => piece?.isPreparing)).toEqual([true, true, true]);
    await finish('a.jpg');
    expect(await sent(1)).toEqual([['a.jpg']]);
    await finish('c.jpg');
    await finish('b.jpg');
    await requests[0]?.keep();
    expect(await sent(2)).toEqual([['a.jpg'], ['b.jpg', 'c.jpg']]);
    expect(posted).toHaveLength(0);
    await requests[1]?.keep();
    await sending;
    expect(posted.map(({ attachmentIds }) => attachmentIds)).toEqual([['att-a.jpg', 'att-b.jpg', 'att-c.jpg']]);
  });

  test('une photo prête en avance attend son tour : rien ne part dans le désordre', async () => {
    const { finish, requests, sent } = rig();
    await finish('c.jpg');
    await turn();
    expect(requests).toHaveLength(0);
    await finish('a.jpg', 'b.jpg');
    expect(await sent(1)).toEqual([['a.jpg', 'b.jpg', 'c.jpg']]);
  });

  test('la part du message compte toutes ses photos, celles qui attendent comprises', async () => {
    const { finish, progress, requests, sent, id } = rig();
    await finish('a.jpg');
    await sent(1);
    requests[0]?.progress(50, 100);
    expect(progress.getState().fractions[id()]).toBeCloseTo(50 / 300);
    await requests[0]?.keep();
    expect(progress.getState().fractions[id()]).toBeCloseTo(100 / 300);
    await finish('b.jpg', 'c.jpg');
    await sent(2);
    requests[1]?.progress(100, 200);
    expect(progress.getState().fractions[id()]).toBeCloseTo(200 / 300);
  });

  test('annulé entre deux photos, l’envoi s’arrête aussitôt ; le réessai ne remonte pas celle qui est arrivée', async () => {
    const { deps, finish, requests, posted, sent, sending, entry, id } = rig();
    await finish('a.jpg');
    await sent(1);
    await requests[0]?.keep();
    expect(cancelSend({ conversationId: 'c-a', clientMessageId: id(), deps })).toBe(true);
    await sending;
    expect(entry()).toMatchObject({ delivery: 'failed', lastError: { code: SEND_CANCELLED } });
    const retry = retrySend({ conversationId: 'c-a', clientMessageId: id(), deps });
    await finish('b.jpg', 'c.jpg');
    expect(await sent(2)).toEqual([['a.jpg'], ['b.jpg', 'c.jpg']]);
    await requests[1]?.keep();
    await retry;
    expect(posted.map(({ attachmentIds }) => attachmentIds)).toEqual([['att-a.jpg', 'att-b.jpg', 'att-c.jpg']]);
  });

  test('un refus arrête l’envoi : rien n’est publié, et le réessai ne remonte que le reste', async () => {
    const { deps, finish, requests, posted, sent, sending, entry, id } = rig();
    await finish('a.jpg');
    await sent(1);
    await finish('b.jpg', 'c.jpg');
    await requests[0]?.keep();
    await sent(2);
    await requests[1]?.refuse();
    await sending;
    expect(entry()?.delivery).toBe('failed');
    expect(posted).toHaveLength(0);
    const retry = retrySend({ conversationId: 'c-a', clientMessageId: id(), deps });
    expect(await sent(3)).toEqual([['a.jpg'], ['b.jpg', 'c.jpg'], ['b.jpg', 'c.jpg']]);
    await requests[2]?.keep();
    await retry;
    expect(posted.map(({ attachmentIds }) => attachmentIds)).toEqual([['att-a.jpg', 'att-b.jpg', 'att-c.jpg']]);
  });

  test('sans transfert déclaré, tout part encore en UNE requête', async () => {
    const { finish, requests, sent, sending, posted } = rig({ hasTransfer: false });
    await finish('a.jpg');
    await turn();
    expect(requests).toHaveLength(0);
    await finish('b.jpg', 'c.jpg');
    expect(await sent(1)).toEqual([['a.jpg', 'b.jpg', 'c.jpg']]);
    await requests[0]?.keep();
    await sending;
    expect(posted).toHaveLength(1);
  });
});
