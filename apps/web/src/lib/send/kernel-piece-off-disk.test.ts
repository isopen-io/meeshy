import { afterEach, describe, expect, test } from 'bun:test';

import { CONVERSATIONS_QUERY_KEY } from '@/lib/api/conversations';
import { createHttpTransport } from '@/lib/api/http';
import { messagesQueryKey } from '@/lib/api/messages';
import { createAppQueryClient } from '@/lib/api/query-client';
import { createSessionStore } from '@/lib/api/session';
import type { Message } from '@/lib/api/types';
import { forgetGeometry, rememberGeometry } from '@/lib/media/pending-geometry';
import { sharePieceOf } from '@/lib/view/forward';
import { localMessage, threadPages } from '@/test-support/thread-cache';

import { releaseAllPreviewUrls } from './attachment-preview-url';
import { attachmentPreviewOf, pendingAttachmentOf, type PendingAttachment } from './attachments';
import { memoryDeviceRecords } from './device-records';
import { createOutboxDurability } from './outbox-durability';
import { outboxRowsOf, readStoredOutbox } from './outbox-records';
import { createOutboxStore, entriesOf, type OutboxEntry } from './outbox-store';
import { performSend, retrySend, UPLOAD_PARTIAL, type SendDeps } from './perform-send';

/** Une pièce du Kernel ne laisse RIEN sur l'appareil : ni nom, ni poids, ni dimensions, ni empreinte visuelle (#24421). */
const MARKS = ['ordonnance-secrete', ':31337', ':4321', ':1234', 'EMPREINTE'] as const;
const secret = (): PendingAttachment => {
  const piece = pendingAttachmentOf(new File([new Uint8Array(31337)], 'ordonnance-secrete.jpg', { type: 'image/jpeg' }), { memoryOnly: true, sourceKey: 'kernel:k1' });
  rememberGeometry(piece.localId, { width: 4321, height: 1234, thumbHash: 'EMPREINTE' });
  geometries.push(piece.localId);
  return piece;
};
const geometries: string[] = [];
afterEach(() => {
  geometries.splice(0).forEach(forgetGeometry);
  releaseAllPreviewUrls();
});

const user = (id: string) => ({ status: 'authenticated', user: { id, username: id }, token: `t-${id}` }) as never;

function device() {
  const disk = new Map<string, string>();
  const storage = {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => void disk.set(key, value),
    removeItem: (key: string) => void disk.delete(key),
    keys: () => [...disk.keys()],
    get length() { return disk.size; },
    key: (index: number) => [...disk.keys()][index] ?? null,
  };
  const session = createSessionStore({ storage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined } as never });
  session.setState({ session: user('u-lea') });
  const queryClient = createAppQueryClient({ storage: storage as never, buster: 'b|u-lea', busterOf: (id) => `b|${id}`, session });
  queryClient.setQueryData(CONVERSATIONS_QUERY_KEY, { pages: [{ conversations: [{ id: 'c-a', title: 'Ana', type: 'direct' }], pagination: undefined }], pageParams: [undefined] });
  const records = memoryDeviceRecords();
  const outbox = createOutboxStore();
  const deps: SendDeps = {
    source: 'gateway',
    transport: createHttpTransport({ base: '', fetchImpl: (async () => { throw new TypeError('coupé'); }) as unknown as typeof fetch }),
    queryClient,
    outbox,
    online: false,
  };
  const durabilityOf = (store = outbox) => createOutboxDurability({ outbox: store, records, threads: queryClient, activeViewer: () => 'u-lea', deps: () => ({ ...deps, outbox: store }) });
  const everything = async (): Promise<string> => {
    queryClient.persist();
    const rows = await readStoredOutbox(records, 'u-lea');
    return JSON.stringify([[...disk], rows], (_, value: unknown) => (value instanceof File ? { name: value.name, size: value.size } : value));
  };
  return { deps, records, outbox, session, durabilityOf, everything };
}

/** Ferme et rouvre l'onglet `times` fois, en ligne : chaque réouverture relit ce que la précédente a réécrit. */
async function reopened(d: ReturnType<typeof device>, times: number) {
  const calls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ success: true, data: { id: 'srv-9', conversationId: 'c-a', createdAt: '2026-12-25T10:00:00.000Z' } }), { status: 200 });
  }) as unknown as typeof fetch;
  const online: SendDeps = { ...d.deps, online: true, transport: createHttpTransport({ base: '', fetchImpl }) };
  const posts = { deps: online, count: () => calls.length };
  const once = async () => {
    const store = createOutboxStore();
    const durability = createOutboxDurability({ outbox: store, records: d.records, activeViewer: () => 'u-lea', deps: () => ({ ...online, outbox: store }) });
    await durability.start();
    await durability.settled();
    return store;
  };
  for (let left = times; left > 1; left -= 1) await once();
  return { store: await once(), posts };
}

const send = (deps: SendDeps, content: string, attachments: readonly PendingAttachment[]) =>
  performSend({ conversationId: 'c-a', draft: { content, originalLanguage: 'fr', attachments }, viewerId: 'u-lea', deps });

test('l’envoi confirmé non plus : la rangée du fil partie de l’appareil ne range rien de la pièce', async () => {
  const d = device();
  const fetchImpl = (async (input: RequestInfo | URL) =>
    new Response(JSON.stringify({ success: true, data: String(input).includes('/attachments/upload') ? { attachments: [{ id: 'att-1' }] } : { id: 'srv-1', conversationId: 'c-a', senderId: 'u-lea', createdAt: '2026-12-25T10:00:00.000Z' } }), { status: 200 })) as unknown as typeof fetch;
  d.deps.queryClient.setQueryData(['conversations', 'c-a', 'messages'], { pages: [{ messages: [] }], pageParams: [undefined] });
  await send({ ...d.deps, online: true, transport: createHttpTransport({ base: '', fetchImpl }) }, 'bien parti', [secret()]);
  expect(entriesOf(d.outbox.getState(), 'c-a')).toEqual([]);
  expect(JSON.stringify(d.deps.queryClient.getQueryData(['conversations', 'c-a', 'messages']))).toContain('ordonnance-secrete');
  const written = await d.everything();
  expect(written).toContain('srv-1');
  expect(MARKS.filter((mark) => written.includes(mark))).toEqual([]);
});

describe('un envoi du Kernel qui n’aboutit pas', () => {
  test('rien de la pièce n’est écrit, ni dans le cache, ni sur l’étagère du compte quitté, ni dans la file', async () => {
    const d = device();
    const durability = d.durabilityOf();
    await durability.start();
    await send(d.deps, 'texte important', [secret()]);
    await durability.settled();
    const before = await d.everything();
    expect(before).toContain('texte important');
    expect(MARKS.filter((mark) => before.includes(mark))).toEqual([]);
    d.session.setState({ session: user('u-tom') });
    const after = await d.everything();
    expect(after).toContain('texte important');
    expect(MARKS.filter((mark) => after.includes(mark))).toEqual([]);
  });

  test('une pièce ordinaire garde son nom : le témoin voit bien le disque', async () => {
    const d = device();
    const piece = pendingAttachmentOf(new File(['a'], 'menu.jpg', { type: 'image/jpeg' }));
    await send(d.deps, 'à table', [piece]);
    expect(await d.everything()).toContain('menu.jpg');
  });

  test('l’onglet fermé, le texte revient non envoyé, la pièce manquante est dite, et réessayer n’envoie rien', async () => {
    const d = device();
    const writer = d.durabilityOf();
    await writer.start();
    await send(d.deps, 'texte important', [secret()]);
    await writer.settled();
    const after = createOutboxStore();
    await d.durabilityOf(after).start();
    const [entry] = entriesOf(after.getState(), 'c-a');
    expect(entry?.message.content).toBe('texte important');
    expect([entry?.delivery, entry?.lastError?.code, entry?.upload]).toEqual(['failed', UPLOAD_PARTIAL, undefined]);
    expect(entry?.message.attachments?.map(({ mimeType, fileName, fileSize, fileUrl }) => [mimeType, fileName, fileSize, fileUrl])).toEqual([['image/jpeg', '', 0, '']]);
    await retrySend({ conversationId: 'c-a', clientMessageId: entry?.message.clientMessageId ?? '', deps: { ...d.deps, outbox: after, online: true } });
    expect(entriesOf(after.getState(), 'c-a')[0]?.lastError?.code).toBe(UPLOAD_PARTIAL);
  });

  test('trois rechargements plus tard, réessayer n’envoie toujours ni le texte seul ni rien', async () => {
    const d = device();
    const writer = d.durabilityOf();
    await writer.start();
    await send(d.deps, 'texte important', [secret()]);
    await writer.settled();
    const { store, posts } = await reopened(d, 3);
    expect(entriesOf(store.getState(), 'c-a')[0]?.message.attachments).toHaveLength(1);
    await retrySend({ conversationId: 'c-a', clientMessageId: entriesOf(store.getState(), 'c-a')[0]?.message.clientMessageId ?? '', deps: { ...posts.deps, outbox: store } });
    expect(posts.count()).toBe(0);
    expect(entriesOf(store.getState(), 'c-a')[0]?.lastError?.code).toBe(UPLOAD_PARTIAL);
  });
});

describe('le serveur a accepté le message, l’onglet s’est fermé avant sa réponse', () => {
  const lostAnswer = async (d: ReturnType<typeof device>) => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      if (!String(input).includes('/attachments/upload')) throw new TypeError('coupé après l’envoi');
      return new Response(JSON.stringify({ success: true, data: { attachments: [{ id: 'att-1' }] } }), { status: 200 });
    }) as unknown as typeof fetch;
    const writer = d.durabilityOf();
    await writer.start();
    await send({ ...d.deps, online: true, transport: createHttpTransport({ base: '', fetchImpl }) }, 'texte important', [secret()]);
    await writer.settled();
    return entriesOf(d.outbox.getState(), 'c-a')[0]?.message.clientMessageId ?? '';
  };
  const served = (clientMessageId: string, id = 'srv-1') => threadPages([{ ...localMessage({ id, senderId: 'u-lea', content: 'texte important' }), clientMessageId } as Message]);

  test('la réouverture le croit non envoyé ; le fil servi le retrouve et la file se vide, sur l’appareil aussi', async () => {
    const d = device();
    const cid = await lostAnswer(d);
    const store = createOutboxStore();
    const reopenedFile = d.durabilityOf(store);
    await reopenedFile.start();
    expect(entriesOf(store.getState(), 'c-a')[0]?.delivery).toBe('failed');
    d.deps.queryClient.setQueryData(messagesQueryKey('c-a'), served('cid_autre'));
    d.deps.queryClient.setQueryData(messagesQueryKey('c-a'), served(cid, cid));
    expect(entriesOf(store.getState(), 'c-a')).toHaveLength(1);
    d.deps.queryClient.setQueryData(messagesQueryKey('c-a'), served(cid));
    expect(entriesOf(store.getState(), 'c-a')).toEqual([]);
    await reopenedFile.settled();
    expect(await readStoredOutbox(d.records, 'u-lea')).toBeUndefined();
  });

  test('le fil est servi avant que la file ne soit relue : même issue', async () => {
    const d = device();
    const cid = await lostAnswer(d);
    d.deps.queryClient.setQueryData(messagesQueryKey('c-a'), served(cid));
    const store = createOutboxStore();
    await d.durabilityOf(store).start();
    expect(entriesOf(store.getState(), 'c-a')).toEqual([]);
  });
});

describe('répondre à un message qui porte une pièce du Kernel', () => {
  const quoting = async (d: ReturnType<typeof device>, attachments: readonly PendingAttachment[]) => {
    await d.durabilityOf().start();
    const piece = attachmentPreviewOf(secret());
    const deeper = localMessage({ id: 'm-0', senderId: 'u-tom', content: 'au plus profond', attachments: [piece] });
    const replyTo = localMessage({ id: 'm-1', senderId: 'u-lea', content: 'le message cité', attachments: [piece], replyTo: deeper });
    await performSend({ conversationId: 'c-a', draft: { content: 'ma réponse', originalLanguage: 'fr', attachments, replyToId: 'm-1', replyTo }, viewerId: 'u-lea', deps: d.deps });
    return d.everything();
  };
  const PIECES: readonly (readonly [string, () => readonly PendingAttachment[]])[] = [
    ['un texte seul', () => []],
    ['une pièce ordinaire', () => [pendingAttachmentOf(new File(['a'], 'menu.jpg', { type: 'image/jpeg' }))]],
    ['une autre pièce du Kernel', () => [secret()]],
  ];
  PIECES.forEach(([name, pieces]) => test(`${name} : la citation, et la citation de la citation, ne rangent rien de la pièce`, async () => {
    const written = await quoting(device(), pieces());
    expect(written).toContain('ma réponse');
    expect(written).toContain('au plus profond');
    expect(MARKS.filter((mark) => written.includes(mark))).toEqual([]);
  }));
});

test('transférer un message qui porte une pièce du Kernel ne remet à la file ni son poids ni sa durée', () => {
  const kept = sharePieceOf({ ...attachmentPreviewOf(secret()), duration: 1234 });
  expect(JSON.stringify(kept)).not.toMatch(/31337|1234|ordonnance/);
  expect(sharePieceOf(attachmentPreviewOf(pendingAttachmentOf(new File(['abc'], 'menu.jpg', { type: 'image/jpeg' }))))).toMatchObject({ bytes: 3 });
});

describe('une pièce ordinaire dont le fichier a disparu de l’appareil', () => {
  const LOSSES: readonly (readonly [string, (entry: OutboxEntry) => OutboxEntry])[] = [
    ['l’envoi n’a plus sa phase de téléversement', (entry: OutboxEntry): OutboxEntry => { const { upload: _upload, ...rest } = entry; return rest; }],
    ['la phase est là, sans fichier', (entry: OutboxEntry): OutboxEntry => ({ ...entry, upload: { files: [] } })],
  ];
  LOSSES.forEach(([name, lose]) => test(`${name} : trois rechargements, zéro message amputé`, async () => {
    const d = device();
    const writer = d.durabilityOf();
    await writer.start();
    await send(d.deps, 'à table', [pendingAttachmentOf(new File(['a'], 'menu.jpg', { type: 'image/jpeg' }))]);
    d.outbox.setState(({ entries }) => ({ entries: { ...entries, 'c-a': (entries['c-a'] ?? []).map(lose) } }));
    await writer.settled();
    const { store, posts } = await reopened(d, 3);
    const [entry] = entriesOf(store.getState(), 'c-a');
    expect(entry?.message.attachments?.map(({ fileName }) => fileName)).toEqual(['menu.jpg']);
    await retrySend({ conversationId: 'c-a', clientMessageId: entry?.message.clientMessageId ?? '', deps: { ...posts.deps, outbox: store } });
    expect(posts.count()).toBe(0);
    expect(entriesOf(store.getState(), 'c-a')[0]?.lastError?.code).toBe(UPLOAD_PARTIAL);
  }));
});

describe('l’adresse d’aperçu d’une pièce envoyée', () => {
  const accepting = (async (input: RequestInfo | URL) =>
    new Response(JSON.stringify({ success: true, data: String(input).includes('/attachments/upload') ? { attachments: [{ id: 'att-1' }] } : { id: 'srv-1', conversationId: 'c-a', createdAt: '2026-12-25T10:00:00.000Z' } }), { status: 200 })) as unknown as typeof fetch;
  const readable = (url: string) => fetch(url).then((answer) => answer.text(), () => 'morte');

  test('l’accusé arrivé avant l’écho la laisse vivante, l’écho la rend', async () => {
    const d = device();
    d.deps.queryClient.setQueryData(messagesQueryKey('c-a'), threadPages([]));
    await d.durabilityOf().start();
    await send({ ...d.deps, online: true, transport: createHttpTransport({ base: '', fetchImpl: accepting }) }, 'un vocal', [pendingAttachmentOf(new File(['abc'], 'note.m4a', { type: 'audio/mp4' }))]);
    const row = d.deps.queryClient.getQueryData<{ pages: readonly { messages: readonly Message[] }[] }>(messagesQueryKey('c-a'))?.pages[0]?.messages.at(-1);
    expect(row?.id).toBe('srv-1');
    expect(row?.attachments?.[0]?.fileUrl?.startsWith('blob:')).toBe(true);
    expect(await readable(row?.attachments?.[0]?.fileUrl ?? '')).toBe('abc');
    expect(entriesOf(d.outbox.getState(), 'c-a')).toEqual([]);

    const url = row?.attachments?.[0]?.fileUrl ?? '';
    d.deps.queryClient.setQueryData(messagesQueryKey('c-a'), threadPages([{ ...row, attachments: [{ ...row?.attachments?.[0], fileUrl: 'https://cdn/note.m4a' }] } as Message]));
    expect(await readable(url)).toBe('morte');
  });

  test('le serveur redit le message avec ses propres adresses : la file et l’aperçu s’en vont', async () => {
    const d = device();
    await d.durabilityOf().start();
    await send(d.deps, 'à table', [pendingAttachmentOf(new File(['abc'], 'menu.jpg', { type: 'image/jpeg' }))]);
    const [entry] = entriesOf(d.outbox.getState(), 'c-a');
    const preview = entry?.message.attachments?.[0]?.fileUrl ?? '';
    expect(await readable(preview)).toBe('abc');
    d.deps.queryClient.setQueryData(messagesQueryKey('c-a'), threadPages([{ ...localMessage({ id: 'srv-1', senderId: 'u-lea', content: 'à table' }), clientMessageId: entry?.message.clientMessageId } as Message]));
    expect(entriesOf(d.outbox.getState(), 'c-a')).toEqual([]);
    expect(await readable(preview)).toBe('morte');
  });
});

describe('une ligne de l’appareil qui a perdu une partie de ses pièces ne part pas amputée', () => {
  const stored = async (change: (entry: OutboxEntry) => OutboxEntry) => {
    const d = device();
    const writer = d.durabilityOf();
    await writer.start();
    const photo = (name: string) => pendingAttachmentOf(new File(['a'], name, { type: 'image/jpeg' }));
    await send(d.deps, 'à table', [photo('menu.jpg'), photo('carte.jpg')]);
    await writer.settled();
    const rows = outboxRowsOf(d.records, 'u-lea');
    const held = (await readStoredOutbox(d.records, 'u-lea'))?.['c-a'] ?? [];
    await Promise.all(held.map((entry) => rows.update(entry.message.clientMessageId, { conversationId: 'c-a', entry: change(entry) })));
    return reopened(d, 1);
  };

  test('le type annonce une image, mais il ne reste ni pièce ni fichier', async () => {
    const { store, posts } = await stored(({ upload: _upload, message: { attachments: _attachments, ...message }, ...entry }) => ({ ...entry, message }) as OutboxEntry);
    expect(posts.count()).toBe(0);
    expect(entriesOf(store.getState(), 'c-a')[0]?.lastError?.code).toBe(UPLOAD_PARTIAL);
  });

  test('un fichier sur deux : les deux places restent, morte comme vivante, et rien ne part', async () => {
    const places = [attachmentPreviewOf(pendingAttachmentOf(new File(['a'], 'menu.jpg', { type: 'image/jpeg' }))), attachmentPreviewOf(pendingAttachmentOf(new File(['a'], 'carte.jpg', { type: 'image/jpeg' })))];
    const { store, posts } = await stored((entry) => ({ ...entry, message: { ...entry.message, attachments: places }, upload: { files: entry.upload?.files.slice(0, 1) ?? [] } }));
    expect(posts.count()).toBe(0);
    const [entry] = entriesOf(store.getState(), 'c-a');
    expect(entry?.lastError?.code).toBe(UPLOAD_PARTIAL);
    expect(entry?.message.attachments?.map(({ fileUrl }) => fileUrl)).toEqual(['', '']);
  });
});
