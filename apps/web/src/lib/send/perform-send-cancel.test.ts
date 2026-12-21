import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { createHttpTransport } from '@/lib/api/http';

import { discardSend } from './discard-send';
import { cancelSend } from './discard-send';
import { pendingAttachmentOf } from './attachments';
import { createMountedPieces } from './mounted-pieces';
import { createOutboxStore, entriesOf } from './outbox-store';
import { performSend, retrySend, type SendDeps } from './perform-send';
import { SEND_CANCELLED } from './send-cancel';
import { createSendProgressStore } from './send-progress';
import { sendFailureReason } from './failure-reason';

/**
 * #25141 — ANNULER UN ENVOI EN VOL DEPUIS LE CONTENU. Le signal part de
 * `performSend` jusqu'au transport ; la rangée passe en « non envoyé » (cause
 * locale, jamais rejouée seule) ; le réessai ne renvoie pas les pièces montées.
 */
const media = { source: 'gateway', base: '', credential: () => null } as const;
const file = (name: string) => new File([new Uint8Array(100)], name, { type: 'application/pdf' });

const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });

type Sent = { readonly names: readonly string[]; readonly resolve: (id: string) => void };

function rig() {
  const progress = createSendProgressStore();
  const mounted = createMountedPieces({ now: () => 0 });
  const outbox = createOutboxStore();
  const sent: Sent[] = [];
  const posted: unknown[] = [];
  let released = 0;
  const transport = createHttpTransport({
    base: '',
    fetchImpl: (async (_url: string, init: RequestInit) => {
      posted.push(JSON.parse(String(init.body)));
      return json({ id: 'm1', clientMessageId: 'x', conversationId: 'c-a', senderId: 'u', createdAt: '2026-10-09T10:00:00.000Z' });
    }) as unknown as typeof fetch,
    uploadFetchImpl: (_url, init, options) =>
      new Promise<Response>((resolve, reject) => {
        const names = (init.body as FormData).getAll('files').map((f) => (f as File).name);
        options.onUploadProgress(50, 100);
        init.signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')));
        sent.push({ names, resolve: (id) => { released += 1; resolve(json({ attachments: [{ id, fileName: names[0], originalName: names[0], mimeType: 'application/pdf', fileSize: 100 }] })); } });
      }),
    timeoutMs: 0,
  });
  const deps: SendDeps = {
    source: 'gateway',
    transport,
    queryClient: new QueryClient(),
    outbox,
    online: true,
    transfer: { progress, media, mounted, limits: { maxFiles: 1, maxBytes: 1_000_000 } },
  };
  return { deps, progress, mounted, outbox, sent, posted, released: () => released };
}

const draftOf = (...names: string[]) => ({ content: '', originalLanguage: 'fr', attachments: names.map((n) => pendingAttachmentOf(file(n))) });
const tick = () => new Promise((r) => setTimeout(r, 10));

describe('performSend — annuler le téléversement', () => {
  test('cancelSend lève le signal : la rangée devient « non envoyé » SEND_CANCELLED, la progression se retire', async () => {
    const { deps, progress, outbox, sent } = rig();
    const run = performSend({ conversationId: 'c-a', draft: draftOf('a.pdf'), viewerId: 'u', deps });
    await tick();
    const [entry] = entriesOf(outbox.getState(), 'c-a');
    const cid = entry!.message.clientMessageId;
    expect(sent).toHaveLength(1);
    expect(Object.keys(progress.getState().pieces)).toHaveLength(1);

    expect(cancelSend({ conversationId: 'c-a', clientMessageId: cid, deps })).toBe(true);
    await run;

    const after = entriesOf(outbox.getState(), 'c-a')[0]!;
    expect(after.delivery).toBe('failed');
    expect(after.lastError).toMatchObject({ status: 0, code: SEND_CANCELLED });
    expect(progress.getState().pieces).toEqual({});
    expect(progress.getState().fractions).toEqual({});
  });

  test('la cause se dit en toutes lettres, jamais « hors ligne »', () => {
    const reason = sendFailureReason({ ok: false, status: 0, error: 'x', code: SEND_CANCELLED }, 'fr');
    expect(reason).toBeDefined();
    expect(reason).not.toBe(sendFailureReason({ ok: false, status: 0, error: 'x' }, 'fr'));
  });

  test('le réessai d’un lot annulé ne renvoie que les pièces non montées', async () => {
    const { deps, outbox, sent, posted } = rig();
    const run = performSend({ conversationId: 'c-a', draft: draftOf('a.pdf', 'b.pdf'), viewerId: 'u', deps });
    await tick();
    sent[0]!.resolve('att-a');
    await tick();
    expect(sent.map((s) => s.names)).toEqual([['a.pdf'], ['b.pdf']]);
    const cid = entriesOf(outbox.getState(), 'c-a')[0]!.message.clientMessageId;
    cancelSend({ conversationId: 'c-a', clientMessageId: cid, deps });
    await run;

    const retry = retrySend({ conversationId: 'c-a', clientMessageId: cid, deps });
    await tick();
    expect(sent.map((s) => s.names)).toEqual([['a.pdf'], ['b.pdf'], ['b.pdf']]);
    sent[2]!.resolve('att-b');
    await retry;
    expect(posted).toHaveLength(1);
    expect((posted[0] as { attachmentIds: string[] }).attachmentIds).toEqual(['att-a', 'att-b']);
  });

  test('un envoi qui ne téléverse pas (ou plus) ne s’annule pas', async () => {
    const { deps, outbox } = rig();
    await performSend({ conversationId: 'c-a', draft: { content: 'texte', originalLanguage: 'fr' }, viewerId: 'u', deps });
    expect(cancelSend({ conversationId: 'c-a', clientMessageId: 'cm-inconnu', deps })).toBe(false);
    expect(entriesOf(outbox.getState(), 'c-a').length).toBeLessThanOrEqual(1);
  });

  test('la loi : un envoi en vol s’annule (cancelSend) mais ne s’abandonne pas (discardSend) ; une fois annulé, il s’abandonne', async () => {
    const { deps, outbox } = rig();
    const run = performSend({ conversationId: 'c-a', draft: draftOf('a.pdf'), viewerId: 'u', deps });
    await tick();
    const cid = entriesOf(outbox.getState(), 'c-a')[0]!.message.clientMessageId;
    expect(discardSend({ conversationId: 'c-a', clientMessageId: cid, deps })).toBeNull();
    cancelSend({ conversationId: 'c-a', clientMessageId: cid, deps });
    await run;
    expect(discardSend({ conversationId: 'c-a', clientMessageId: cid, deps })).not.toBeNull();
    expect(entriesOf(outbox.getState(), 'c-a')).toEqual([]);
  });
});
