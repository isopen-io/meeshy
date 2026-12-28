import { describe, expect, test } from 'bun:test';

import type { ApiFailure, ApiResult, HttpRequest } from '@/lib/api/http';
import { settle } from '@/test-support/kernel-bench';

import { createKernelChatsDoor, type KernelChatsAnswer } from './kernel-chats-door';

const ORIGIN = { conversationId: 'c-1', messageId: 'm-1' };
const GONE: ApiFailure = { ok: false, status: 404, error: 'Conversation not found', code: 'CONVERSATION_NOT_FOUND' };
const OFFLINE: ApiFailure = { ok: false, status: 0, error: 'réseau' };

type Served = { readonly conversation?: ApiResult<unknown>; readonly around?: ApiResult<unknown> | 'never'; readonly isKnown?: boolean };

function door({ conversation = { ok: true, data: { isActive: true } }, around = { ok: true, data: [{ id: 'm-0' }, { id: 'm-1' }] }, isKnown = false }: Served) {
  const asked: HttpRequest[] = [];
  const request = async <T>(request: HttpRequest): Promise<ApiResult<T>> => {
    asked.push(request);
    const answer = request.path.includes('/messages') ? around : conversation;
    return answer === 'never' ? new Promise(() => undefined) : (answer as ApiResult<T>);
  };
  const chats = createKernelChatsDoor({ transport: { request }, isKnown: () => isKnown, patienceMs: 20 });
  return { asked, answer: (signal = new AbortController().signal) => chats.answer(ORIGIN, signal) };
}

const verdict = (served: Served): Promise<KernelChatsAnswer> => door(served).answer();

describe('d’un message gardé à sa conversation (#26055)', () => {
  test('la conversation et le message sont là : on peut y aller', async () => {
    const d = door({});
    expect(await d.answer()).toBe('reachable');
    expect(d.asked.map(({ path }) => path.split('?')[0])).toEqual(['/api/v1/conversations/c-1', '/api/v1/conversations/c-1/messages']);
    expect(new URLSearchParams(d.asked[1]?.path.split('?')[1]).get('around')).toBe('m-1');
  });

  test('rien de ce qu’on demande depuis le Kernel ne se dépose sur le disque', async () => {
    const d = door({});
    await d.answer();
    expect(d.asked.map(({ cache }) => cache)).toEqual(['no-store', 'no-store']);
  });

  test('une conversation que l’app sait active ne se redemande pas', async () => {
    const d = door({ isKnown: true, conversation: GONE });
    expect(await d.answer()).toBe('reachable');
    expect(d.asked).toHaveLength(1);
  });

  test('refusée par la passerelle, ou servie supprimée : elle n’existe plus', async () => {
    expect(await verdict({ conversation: GONE })).toBe('gone');
    expect(await verdict({ conversation: { ...GONE, status: 410, code: 'GONE' } })).toBe('gone');
    expect(await verdict({ conversation: { ok: true, data: { isActive: false } } })).toBe('gone');
  });

  test('un réseau absent n’est jamais une disparition', async () => {
    expect(await verdict({ conversation: OFFLINE })).toBe('unreachable');
    expect(await verdict({ conversation: { ...GONE, status: 503 } })).toBe('unreachable');
  });

  test('un 404 qui ne vient pas de la passerelle ne prouve rien', async () => {
    expect(await verdict({ conversation: { ok: false, status: 404, error: 'Not Found' } })).toBe('unreachable');
  });

  test('le message manque à la page qui l’entoure : il a disparu', async () => {
    expect(await verdict({ around: { ok: true, data: [{ id: 'm-0' }, { id: 'm-2' }] } })).toBe('message-gone');
  });

  test('sans réponse à temps, ou hors ligne, on n’affirme rien du message', async () => {
    expect(await verdict({ around: OFFLINE })).toBe('reachable');
    expect(await verdict({ around: 'never' })).toBe('reachable');
  });

  test('message refermé, la question du message s’arrête', async () => {
    const leaving = new AbortController();
    const d = door({ around: 'never' });
    void d.answer(leaving.signal);
    await settle();
    leaving.abort();
    expect(d.asked[1]?.signal?.aborted).toBe(true);
  });
});
