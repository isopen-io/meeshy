import { describe, expect, test } from 'bun:test';

import { createAccountHolds } from '@/lib/api/account-hold';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { createHttpTransport } from '@/lib/api/http';

import { createSendQueue, memorySendQueueStorage, type SendQueue, type StoredSendJob } from './send-queue';
import { createSendSheetPorts } from './send-sheet-ports';

/**
 * LE COMPTE PART, PUIS REVIENT (#8682) — la file de partage jouée avec le VRAI
 * transport, qui ne règle jamais la réponse d'une identité quittée (#8674), et
 * la vraie prise de compte, qui tombe pour toujours au départ.
 */
const tick = async (n = 30): Promise<void> => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

type Sent = { readonly who: string | null; readonly content: unknown; readonly clientMessageId: unknown };

function world(options: { readonly hangFirst?: boolean } = {}) {
  let who: string | null = 'u:ada';
  let online = false;
  let release: () => void = () => undefined;
  const listeners: (() => void)[] = [];
  const sent: Sent[] = [];
  const hold = createAccountHolds({ read: () => who, subscribe: (listener) => void listeners.push(listener) });
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    sent.push({ who, content: body['content'], clientMessageId: body['clientMessageId'] });
    if (options.hangFirst === true && sent.length === 1) await new Promise<void>((resolve) => (release = resolve));
    const data = { id: `m${sent.length}`, conversationId: 'c1', createdAt: '2026-12-30T10:00:00.000Z' };
    return new Response(JSON.stringify({ success: true, data }), { status: 201, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  const transport = createHttpTransport({
    base: 'http://gate.test',
    credential: () => (who === null ? null : { kind: 'registered', token: who }),
    identity: () => who,
    fetchImpl,
  });
  const deps: ConversationsDeps = { source: 'gateway', transport };
  const ports = () => createSendSheetPorts({ language: 'fr', owner: hold(), deps, online: () => online });
  const queue: SendQueue = createSendQueue({
    storage: memorySendQueueStorage(),
    portsFor: async () => ports(),
    activeViewer: () => who?.slice(2) ?? null,
    schedule: () => undefined,
  });
  const job = (viewerId: string, text: string): Omit<StoredSendJob, 'id' | 'createdAt' | 'snapshot'> => ({
    entries: [{ key: 'c1', target: { kind: 'conversation', conversationId: 'c1', label: 'c1' }, steps: [{ kind: 'text', text }] }],
    payload: { kind: 'text', text },
    language: 'fr',
    labels: {},
    viewerId,
  });
  return {
    queue,
    sent,
    submit: (viewerId: string, text: string) => void queue.submit(job(viewerId, text), ports()),
    become: (next: string | null) => {
      who = next;
      listeners.forEach((listener) => listener());
    },
    setOnline: (value: boolean) => void (online = value),
    release: () => release(),
  };
}

describe('la file de partage quand son compte part puis revient', () => {
  test('partagé hors ligne, le compte passe à Bob puis revient : au retour du réseau, le partage part', async () => {
    const w = world();
    w.submit('ada', 'coucou');
    await tick();
    w.become('u:bob');
    await w.queue.flush();
    expect(w.queue.jobs()).toEqual([]);
    w.become('u:ada');
    w.setOnline(true);
    await w.queue.flush();
    expect(w.sent.map(({ who, content }) => [who, content])).toEqual([['u:ada', 'coucou']]);
  });

  test('la réponse d’Ada se perd avec son départ : la file de Bob joue quand même', async () => {
    const w = world({ hangFirst: true });
    w.setOnline(true);
    w.submit('ada', 'coucou');
    await tick();
    w.become('u:bob');
    w.release();
    await tick();
    w.submit('bob', 'salut');
    await tick();
    expect(w.sent.map(({ who, content }) => [who, content])).toEqual([['u:ada', 'coucou'], ['u:bob', 'salut']]);
  });

  test('revenue, Ada renvoie ce dont l’accusé s’est perdu sous le MÊME identifiant : jamais de doublon', async () => {
    const w = world({ hangFirst: true });
    w.setOnline(true);
    w.submit('ada', 'coucou');
    await tick();
    w.become('u:bob');
    await w.queue.flush();
    w.release();
    w.become('u:ada');
    await w.queue.flush();
    const [first, second, ...more] = w.sent;
    expect(more).toEqual([]);
    expect(second?.clientMessageId).toBe(first?.clientMessageId);
    expect(first?.clientMessageId).toEqual(expect.any(String));
  });

  test('deux réveils simultanés au retour ne jouent l’envoi qu’une fois', async () => {
    const w = world();
    w.submit('ada', 'coucou');
    await tick();
    w.become('u:bob');
    await w.queue.flush();
    w.become('u:ada');
    w.setOnline(true);
    await Promise.all([w.queue.flush(), w.queue.flush()]);
    expect(w.sent).toHaveLength(1);
  });
});
