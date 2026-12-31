import { heldAccount } from '@/test-support/account-hold';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { createHttpTransport, type HttpRequest } from '@/lib/api/http';

import { pendingAttachmentOf, type PendingAttachment } from './attachments';
import { createMountedPieces } from './mounted-pieces';
import { createOutboxStore, entriesOf } from './outbox-store';
import { performSend, retrySend, type SendDeps } from './perform-send';
import { createSendProgressStore } from './send-progress';
import { DIRECT_UPLOAD_LIMITS } from './upload-batches';
import { uploadPending } from './upload-pending';

/**
 * #25141 — LA PROGRESSION SE MESURE À L'OCTET, POUR TOUT ENVOI. Un lot direct
 * (≤ 50 Mo) part en UNE requête multipart : sa progression vient de
 * `onUploadProgress` du transport, répartie sur les pièces dans l'ordre où le
 * corps les porte.
 */
const media = { source: 'gateway', base: '', credential: () => null } as const;
const file = (name: string, bytes: number) => new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });

type Call = HttpRequest;

const harness = (answer: (call: Call) => Promise<unknown>) => {
  const calls: Call[] = [];
  const progress = createSendProgressStore();
  const mounted = createMountedPieces({ now: () => 0 });
  const transport = { request: (call: Call) => { calls.push(call); return answer(call); } };
  const deps = {
    source: 'gateway',
    transport,
    queryClient: new QueryClient(),
    outbox: createOutboxStore(),
    online: true,
    transfer: { progress, media, mounted },
  } as unknown as SendDeps;
  return { calls, progress, mounted, deps };
};

const accepted = (names: readonly string[]) => ({ ok: true, status: 200, data: { attachments: names.map((n) => ({ id: `att-${n}` })) } });

describe('uploadPending — un lot direct publie ses octets, pièce par pièce', () => {
  test('les octets du corps se répartissent dans l’ordre des pièces', async () => {
    const a = pendingAttachmentOf(file('a.pdf', 1_000));
    const b = pendingAttachmentOf(file('b.pdf', 3_000));
    let release: () => void = () => undefined;
    const { calls, progress, deps } = harness(() => new Promise((resolve) => { release = () => resolve(accepted(['a', 'b'])); }));
    const seen: Array<Record<string, number>> = [];
    progress.subscribe((state) => seen.push(Object.fromEntries(Object.entries(state.pieces).map(([k, v]) => [k, v.sent]))));
    const done = uploadPending({ owner: heldAccount(), deps, pending: [a, b], clientMessageId: 'cm-1' });
    await new Promise((r) => setTimeout(r, 0));
    const call = calls[0]!;
    expect(typeof call.onUploadProgress).toBe('function');
    call.onUploadProgress!(1_500, 4_100);
    expect(progress.getState().pieces[a.localId]).toMatchObject({ sent: 1_000, total: 1_000 });
    expect(progress.getState().pieces[b.localId]).toMatchObject({ sent: 500, total: 3_000 });
    expect(progress.getState().fractions['cm-1']).toBeCloseTo(0.375, 2);
    release();
    expect(await done).toEqual({ ok: true, ids: ['att-a', 'att-b'] });
    expect(seen.length).toBeGreaterThan(1);
  });

  test('la fraction du message est celle des octets, pas un saut de 0 à 1', async () => {
    const a = pendingAttachmentOf(file('a.pdf', 2_000));
    let release: () => void = () => undefined;
    const { calls, progress, deps } = harness(() => new Promise((resolve) => { release = () => resolve(accepted(['a'])); }));
    const done = uploadPending({ owner: heldAccount(), deps, pending: [a], clientMessageId: 'cm-1' });
    await new Promise((r) => setTimeout(r, 0));
    calls[0]!.onUploadProgress!(500, 2_100);
    release();
    const mid = progress.getState().fractions['cm-1']!;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    await done;
    expect(progress.getState().fractions['cm-1']).toBe(1);
  });

  test('le signal part avec la requête', async () => {
    const a = pendingAttachmentOf(file('a.pdf', 10));
    const controller = new AbortController();
    const { calls, deps } = harness(async () => accepted(['a']));
    await uploadPending({ owner: heldAccount(), deps, pending: [a], clientMessageId: 'cm-1', signal: controller.signal });
    expect(calls[0]!.signal?.aborted).toBe(false);
    controller.abort();
    expect(calls[0]!.signal?.aborted).toBe(true);
  });
});

describe('uploadPending — gros fichiers et pièces déjà montées', () => {
  test('un fichier TUS publie ses octets (fraction × poids), et le signal lui est remis', async () => {
    const a = pendingAttachmentOf(file('a.pdf', 4_000));
    const { progress, deps } = harness(async () => accepted([]));
    const controller = new AbortController();
    let signalSeen: AbortSignal | undefined;
    (deps.transfer as { limits: unknown }).limits = { maxFiles: 30, maxBytes: 2 };
    (deps.transfer as { resumable: unknown }).resumable = async (p: { onProgress?: (f: number) => void; signal?: AbortSignal }) => {
      signalSeen = p.signal;
      p.onProgress?.(0.25);
      expect(progress.getState().pieces[a.localId]).toMatchObject({ sent: 1_000, total: 4_000 });
      return { ok: true, data: { attachmentId: 'att-tus' } };
    };
    expect(await uploadPending({ owner: heldAccount(), deps, pending: [a], clientMessageId: 'cm-1', signal: controller.signal })).toEqual({ ok: true, ids: ['att-tus'] });
    expect(signalSeen?.aborted).toBe(false);
    controller.abort();
    expect(signalSeen?.aborted).toBe(true);
  });

  test('une pièce déjà montée n’est pas renvoyée : son identifiant sert, les autres partent', async () => {
    const a = pendingAttachmentOf(file('a.pdf', 1_000));
    const b = pendingAttachmentOf(file('b.pdf', 1_000));
    const { calls, progress, mounted, deps } = harness(async () => accepted(['b']));
    mounted.remember(a.localId, 'att-a-deja');
    const outcome = await uploadPending({ owner: heldAccount(), deps, pending: [a, b], clientMessageId: 'cm-1' });
    expect(outcome).toEqual({ ok: true, ids: ['att-a-deja', 'att-b'] });
    expect(calls).toHaveLength(1);
    const sentNames = (calls[0]!.body as FormData).getAll('files').map((f) => (f as File).name);
    expect(sentNames).toEqual(['b.pdf']);
    expect(progress.getState().pieces[a.localId]).toMatchObject({ sent: 1_000, total: 1_000 });
  });

  test('un lot interrompu retient les pièces déjà reçues', async () => {
    const a = pendingAttachmentOf(file('a.pdf', 10));
    const b = pendingAttachmentOf(file('b.pdf', 4_000));
    const { mounted, deps } = harness(async () => accepted(['a']));
    (deps.transfer as { limits: unknown }).limits = { maxFiles: 30, maxBytes: 100 };
    (deps.transfer as { resumable: unknown }).resumable = async () => ({ ok: false, status: 0, error: 'annulé', code: 'ABORTED' });
    const outcome = await uploadPending({ owner: heldAccount(), deps, pending: [a, b], clientMessageId: 'cm-1' });
    expect(outcome.ok).toBe(false);
    expect(mounted.recall(a.localId)).toBe('att-a');
    expect(mounted.recall(b.localId)).toBeUndefined();
  });

  /* #26656 — la passerelle dit QUEL fichier a échoué : les autres sont montés, et le nouvel essai n'envoie que lui. */
  const partly = (failed: readonly unknown[] | undefined, ids: readonly string[]) => ({
    ok: true,
    status: 200,
    data: { attachments: ids.map((id) => ({ id: `att-${id}` })), ...(failed === undefined ? {} : { failed }) },
  });
  const namesOf = (call: Call | undefined): readonly string[] => (call?.body as FormData).getAll('files').map((f) => (f as File).name);

  test('trois pièces, la deuxième échoue : le nouvel essai n’envoie qu’elle, et l’ordre est gardé', async () => {
    const pieces = ['a', 'b', 'c'].map((name) => pendingAttachmentOf(file(`${name}.pdf`, 10)));
    const answers = [partly([{ index: 1, code: 'FILE_TOO_LARGE' }], ['a', 'c']), accepted(['b'])];
    const { calls, deps } = harness(async () => answers.shift());

    const refused = await uploadPending({ owner: heldAccount(), deps, pending: pieces, clientMessageId: 'cm-1' });
    expect(refused).toMatchObject({ ok: false, failure: { code: 'UPLOAD_PARTIAL', fileName: 'b.pdf' } });

    expect(await uploadPending({ owner: heldAccount(), deps, pending: pieces, clientMessageId: 'cm-1' })).toEqual({ ok: true, ids: ['att-a', 'att-b', 'att-c'] });
    expect(calls.map(namesOf)).toEqual([['a.pdf', 'b.pdf', 'c.pdf'], ['b.pdf']]);
  });

  test('une passerelle qui ne dit pas lequel a échoué : aucun rang n’est deviné, tout repart', async () => {
    const pieces = ['a', 'b'].map((name) => pendingAttachmentOf(file(`${name}.pdf`, 10)));
    for (const failed of [undefined, [{ index: 7, code: 'X' }], [{ index: 0, code: 'X' }, { index: 1, code: 'X' }]]) {
      const answers = [partly(failed, ['b']), accepted(['a', 'b'])];
      const { calls, deps } = harness(async () => answers.shift());
      const refused = await uploadPending({ owner: heldAccount(), deps, pending: pieces, clientMessageId: 'cm-1' });
      expect(refused).toMatchObject({ ok: false, failure: { code: 'UPLOAD_PARTIAL' } });
      expect((await uploadPending({ owner: heldAccount(), deps, pending: pieces, clientMessageId: 'cm-1' })).ok).toBe(true);
      expect(calls.map(namesOf)).toEqual([['a.pdf', 'b.pdf'], ['a.pdf', 'b.pdf']]);
    }
  });

  test('le nom d’une pièce qui ne laisse rien sur l’appareil ne passe pas dans l’échec', async () => {
    const pieces = ['a', 'secret'].map((name) => ({ ...pendingAttachmentOf(file(`${name}.pdf`, 10)), memoryOnly: true as const }));
    const { deps } = harness(async () => partly([{ index: 1, code: 'X' }], ['a']));
    const refused = await uploadPending({ owner: heldAccount(), deps, pending: pieces, clientMessageId: 'cm-1' });
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(refused)).not.toContain('secret');
  });

  test('un envoi réussi oublie ses pièces montées (l’outbox en garde les identifiants)', async () => {
    const a = pendingAttachmentOf(file('a.pdf', 10));
    const { mounted, deps } = harness(async () => accepted(['a']));
    await uploadPending({ owner: heldAccount(), deps, pending: [a], clientMessageId: 'cm-1' });
    expect(mounted.recall(a.localId)).toBeUndefined();
  });

  test('un signal déjà levé ne lance aucune requête', async () => {
    const a = pendingAttachmentOf(file('a.pdf', 10));
    const controller = new AbortController();
    controller.abort();
    const { calls, deps } = harness(async () => accepted(['a']));
    const outcome = await uploadPending({ owner: heldAccount(), deps, pending: [a], clientMessageId: 'cm-1', signal: controller.signal });
    expect(outcome).toMatchObject({ ok: false, failure: { code: 'ABORTED' } });
    expect(calls).toHaveLength(0);
  });
});

/**
 * #26656 — UN LOT PARTIELLEMENT REFUSÉ NE RENVOIE QUE LES FICHIERS EN ÉCHEC. Les
 * réponses sont celles de la passerelle (`attachments-upload-partial.test.ts`) :
 * elle garde ce qu'elle a su traiter et nomme le reste par son rang dans la
 * REQUÊTE. Une passerelle d'avant le 2026-12-25 ne nomme rien : tout repart.
 */
describe('uploadPending — un lot partiellement refusé', () => {
  const kept = (name: string) => ({ id: `att-${name}`, messageId: null, fileName: `${name}_1.pdf`, originalName: name, mimeType: 'application/pdf', fileSize: 1_000, fileUrl: `/api/v1/attachments/file/${name}_1.pdf` });
  type Answer = { readonly attachments: readonly ReturnType<typeof kept>[]; readonly failed?: readonly { readonly index: number; readonly code: string }[] };

  const rig = (answers: readonly Answer[], limits = DIRECT_UPLOAD_LIMITS) => {
    const requests: Array<{ readonly names: readonly string[]; readonly bytes: number }> = [];
    const posted: Array<{ readonly attachmentIds: readonly string[] }> = [];
    const mounted = createMountedPieces({ now: () => 0 });
    const outbox = createOutboxStore();
    const transport = createHttpTransport({
      base: '',
      timeoutMs: 0,
      uploadFetchImpl: async (_url, init) => {
        const files = (init.body as FormData).getAll('files') as File[];
        const data = answers[requests.length];
        requests.push({ names: files.map((f) => f.name), bytes: files.reduce((total, f) => total + f.size, 0) });
        return new Response(JSON.stringify({ success: true, data }), { status: 200 });
      },
      fetchImpl: (async (_url: string, init: RequestInit) => {
        posted.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ success: true, data: { id: 'm1', clientMessageId: 'x', conversationId: 'c-a', senderId: 'u', createdAt: '2026-12-28T10:00:00.000Z' } }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    const deps: SendDeps = { source: 'gateway', transport, queryClient: new QueryClient(), outbox, online: true, transfer: { progress: createSendProgressStore(), media, mounted, limits } };
    const names = () => requests.map((request) => request.names);
    const upload = (pending: readonly PendingAttachment[]) => uploadPending({ owner: heldAccount(), deps, pending, clientMessageId: 'cm-1' });
    return { deps, outbox, mounted, requests, posted, names, upload };
  };
  const pieces = (...names: readonly string[]) => names.map((name) => pendingAttachmentOf(file(name, 1_000)));

  test('trois fichiers dont un refusé : le réessai n’envoie que lui, et le message part avec les trois, dans l’ordre', async () => {
    const { deps, outbox, requests, posted } = rig([
      { attachments: [kept('a.pdf'), kept('c.pdf')], failed: [{ index: 1, code: 'PROCESSING_FAILED' }] },
      { attachments: [kept('b.pdf')] },
    ]);
    await performSend({ conversationId: 'c-a', draft: { content: '', originalLanguage: 'fr', attachments: pieces('a.pdf', 'b.pdf', 'c.pdf') }, viewerId: 'u', deps });
    const [entry] = entriesOf(outbox.getState(), 'c-a');
    expect(entry).toMatchObject({ delivery: 'failed', lastError: { status: 200, code: 'UPLOAD_PARTIAL' } });
    expect(posted).toEqual([]);

    await retrySend({ conversationId: 'c-a', clientMessageId: entry!.message.clientMessageId, deps });
    expect(requests).toEqual([
      { names: ['a.pdf', 'b.pdf', 'c.pdf'], bytes: 3_000 },
      { names: ['b.pdf'], bytes: 1_000 },
    ]);
    expect(posted.map((body) => body.attachmentIds)).toEqual([['att-a.pdf', 'att-b.pdf', 'att-c.pdf']]);
    expect(entriesOf(outbox.getState(), 'c-a')).toEqual([]);
  });

  test('le rang nommé est celui de la requête : au second réessai, au second lot aussi, c’est la bonne pièce qui repart', async () => {
    const { upload, names } = rig(
      [
        { attachments: [kept('b.pdf')], failed: [{ index: 0, code: 'PROCESSING_FAILED' }] },
        { attachments: [kept('a.pdf'), kept('c.pdf')] },
        { attachments: [kept('e.pdf')], failed: [{ index: 0, code: 'PROCESSING_FAILED' }] },
        { attachments: [kept('d.pdf')] },
      ],
      { maxFiles: 2, maxBytes: 1_000_000 },
    );
    const pending = pieces('a.pdf', 'b.pdf', 'c.pdf', 'd.pdf', 'e.pdf');
    expect((await upload(pending)).ok).toBe(false);
    expect((await upload(pending)).ok).toBe(false);
    expect(await upload(pending)).toEqual({ ok: true, ids: ['att-a.pdf', 'att-b.pdf', 'att-c.pdf', 'att-d.pdf', 'att-e.pdf'] });
    expect(names()).toEqual([['a.pdf', 'b.pdf'], ['a.pdf', 'c.pdf'], ['d.pdf', 'e.pdf'], ['d.pdf']]);
  });

  test('le fichier refusé retiré, ce que la passerelle a gardé ne repart pas', async () => {
    const { upload, names } = rig([{ attachments: [kept('a.pdf'), kept('c.pdf')], failed: [{ index: 1, code: 'PROCESSING_FAILED' }] }]);
    const [a, b, c] = pieces('a.pdf', 'b.pdf', 'c.pdf');
    expect((await upload([a!, b!, c!])).ok).toBe(false);
    expect(await upload([a!, c!])).toEqual({ ok: true, ids: ['att-a.pdf', 'att-c.pdf'] });
    expect(names()).toHaveLength(1);
  });

  const unattributable: readonly (readonly [string, Answer])[] = [
    ['sans `failed` (passerelle d’avant le 2026-12-25)', { attachments: [kept('a.pdf'), kept('c.pdf')] }],
    ['`failed` nomme un rang hors de la requête', { attachments: [kept('a.pdf'), kept('c.pdf')], failed: [{ index: 3, code: 'PROCESSING_FAILED' }] }],
    ['`failed` nomme plus de fichiers qu’il n’en manque', { attachments: [kept('a.pdf'), kept('c.pdf')], failed: [{ index: 0, code: 'PROCESSING_FAILED' }, { index: 1, code: 'PROCESSING_FAILED' }] }],
    ['`failed` en nomme moins qu’il n’en manque', { attachments: [kept('a.pdf')], failed: [{ index: 1, code: 'PROCESSING_FAILED' }] }],
  ];
  for (const [shape, partial] of unattributable) {
    test(`${shape} : rien n’est attribué, le lot entier repart comme avant`, async () => {
      const { upload, mounted, names } = rig([partial, { attachments: [kept('a.pdf'), kept('b.pdf'), kept('c.pdf')] }]);
      const pending = pieces('a.pdf', 'b.pdf', 'c.pdf');
      expect(await upload(pending)).toMatchObject({ ok: false, failure: { status: 200, code: 'UPLOAD_PARTIAL' } });
      expect(pending.map((piece) => mounted.recall(piece.localId))).toEqual([undefined, undefined, undefined]);
      expect(await upload(pending)).toEqual({ ok: true, ids: ['att-a.pdf', 'att-b.pdf', 'att-c.pdf'] });
      expect(names()).toEqual([['a.pdf', 'b.pdf', 'c.pdf'], ['a.pdf', 'b.pdf', 'c.pdf']]);
    });
  }
});

test('une pièce sortie du Kernel ne laisse aucun point de reprise ; une autre, si (#24421)', async () => {
  const written: string[] = [];
  const checkpoints = {
    find: async (fingerprint: string) => (written.push(`find ${fingerprint}`), null),
    save: async ({ fingerprint }: { readonly fingerprint: string }) => void written.push(`save ${fingerprint}`),
    remove: async (fingerprint: string) => void written.push(`remove ${fingerprint}`),
  };
  const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) =>
    init?.method === 'POST'
      ? new Response(null, { status: 201, headers: { Location: '/api/v1/uploads/up-1' } })
      : new Response(JSON.stringify({ success: true, data: { attachment: { id: 'att-1', fileUrl: '/f', mimeType: 'application/pdf' } } }), { status: 200, headers: { 'Upload-Offset': '4' } })) as typeof fetch;
  const { deps } = harness(async () => null);
  const resumable = { ...deps, transfer: { ...deps.transfer, checkpoints, limits: { ...DIRECT_UPLOAD_LIMITS, maxBytes: 1 }, media: { source: 'gateway', base: 'https://passerelle.invalid', credential: () => ({ kind: 'registered', token: 'jeton' }), fetchImpl } } } as unknown as SendDeps;
  const send = (name: string, memoryOnly: boolean) => uploadPending({ owner: heldAccount(), deps: resumable, pending: [pendingAttachmentOf(file(name, 4), memoryOnly ? { memoryOnly: true } : undefined)], clientMessageId: name });
  expect(await send('passeport.pdf', true)).toEqual({ ok: true, ids: ['att-1'] });
  expect(written).toEqual([]);
  expect((await send('menu.pdf', false)).ok).toBe(true);
  expect(written.some((line) => line.startsWith('save '))).toBe(true);
  /* L'empreinte est un condensé (#8682) : le nom du fichier ne s'écrit plus sur l'appareil. */
  expect(written.join(' ')).not.toContain('menu.pdf');
});
