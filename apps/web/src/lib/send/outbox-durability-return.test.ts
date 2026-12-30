import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { createAccountHolds } from '@/lib/api/account-hold';
import { createHttpTransport } from '@/lib/api/http';

import { memoryDeviceRecords } from './device-records';
import { createOutboxDurability } from './outbox-durability';
import { createOutboxStore } from './outbox-store';
import { performSend, type SendDeps } from './perform-send';

/**
 * LE COMPTE CHANGE PENDANT UN REJEU (#8682) — la réponse d'une identité
 * quittée ne se règle jamais (#8674) : la file du fil ne doit pas l'attendre.
 */
const tick = async (n = 20): Promise<void> => {
  for (let i = 0; i < n; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

function world() {
  let who = 'ada';
  let online = false;
  let release: () => void = () => undefined;
  const listeners: (() => void)[] = [];
  const sent: string[] = [];
  const outbox = createOutboxStore();
  const identity = () => `u:${who}`;
  const hold = createAccountHolds({ read: identity, subscribe: (listener) => void listeners.push(listener) });
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { readonly content: string; readonly clientMessageId: string };
    sent.push(`${who}:${body.content}`);
    if (sent.length === 1) await new Promise<void>((resolve) => (release = resolve));
    const data = { id: `srv-${sent.length}`, clientMessageId: body.clientMessageId, conversationId: 'c-a', senderId: 'x', createdAt: '2026-12-30T10:00:00.000Z' };
    return new Response(JSON.stringify({ success: true, data }), { status: 200 });
  }) as unknown as typeof fetch;
  const transport = createHttpTransport({ base: '', credential: () => ({ kind: 'registered', token: who }), identity, fetchImpl });
  const deps = (): SendDeps => ({ source: 'gateway', transport, queryClient: new QueryClient(), outbox, online, owner: hold() });
  const durability = createOutboxDurability({ outbox, records: memoryDeviceRecords(), activeViewer: () => who, deps });
  /* L'ordre de l'application : la mémoire se vide, puis la file du compte arrivé se relit. */
  listeners.push(() => outbox.setState({ entries: {}, confirmed: {} }));
  listeners.push(() => void durability.start());
  return {
    durability,
    sent,
    become: async (next: string) => {
      who = next;
      listeners.forEach((listener) => listener());
      await tick();
    },
    send: (content: string) => performSend({ conversationId: 'c-a', draft: { content, originalLanguage: 'fr' }, viewerId: who, deps: deps() }),
    setOnline: (value: boolean) => void (online = value),
    release: () => release(),
  };
}

describe('la file du fil quand le compte change pendant un rejeu', () => {
  test('le message que Bob pose ensuite hors ligne part au retour du réseau', async () => {
    const w = world();
    await w.durability.start();
    await w.send('un');
    w.setOnline(true);
    void w.durability.flush();
    await tick();
    await w.become('bob');
    w.release();
    w.setOnline(false);
    await w.send('salut');
    w.setOnline(true);
    void w.durability.flush();
    await tick();
    expect(w.sent).toEqual(['ada:un', 'bob:salut']);
  });

  test('Ada revient : ce qui attendait derrière la réponse perdue part, sous elle', async () => {
    const w = world();
    await w.durability.start();
    await w.send('un');
    await w.send('deux');
    w.setOnline(true);
    void w.durability.flush();
    await tick();
    await w.become('bob');
    w.release();
    await tick();
    await w.become('ada');
    void w.durability.flush();
    await tick();
    expect(w.sent).toEqual(['ada:un', 'ada:un', 'ada:deux']);
  });
});
