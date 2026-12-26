import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { conversationQueryKey } from '@/lib/api/conversations';
import { message as fixture, minutesAgo } from '@/lib/api/fixtures-base';
import { messagesQueryKey, patchThreadMessages } from '@/lib/api/messages';
import { pollQueryKey } from '@/lib/api/polls';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import type { Conversation, Message } from '@/lib/api/types';
import { chooseContentLanguage, clearTranslationChoices } from '@/lib/translation/choices';
import { menuScope } from '@/test-support/menu-viewer';

import type { ActionScope } from './message-action-scope';
import { keepsWhole, keptSourceOf, type KeepThread } from './message-keep';

const NOW = Date.now();
const message = (id: string, change: Partial<Message> = {}): Message =>
  fixture({ id, conversationId: 'c-a', senderId: 'p-awa', content: 'Bonjour', originalLanguage: 'fr', createdAt: minutesAgo(5), translations: [], attachments: [], isEncrypted: false, effectFlags: 0, ...change });

const conversation = (change: Partial<Conversation> = {}): Conversation => ({ id: 'c-a', type: 'group', title: 'Famille', isMember: true, encryptionMode: null, participants: [], ...change }) as unknown as Conversation;

const silent: ApiResult<unknown> = { ok: false, status: 0, error: 'muet' };

function thread(messages: readonly Message[], { scope = menuScope(), failed = [], answer = async () => silent }: { readonly scope?: ActionScope; readonly failed?: readonly string[]; readonly answer?: (request: HttpRequest) => Promise<ApiResult<unknown>> } = {}): KeepThread {
  const client = new QueryClient();
  client.setQueryData(conversationQueryKey('c-a'), conversation());
  client.setQueryData(messagesQueryKey('c-a'), { pages: [{ messages, hasOlder: false, nextCursor: null }], pageParams: [undefined] });
  const transport = { request: <T,>(request: HttpRequest) => answer(request) as Promise<ApiResult<T>> };
  return { client, transport, conversationId: 'c-a', scope, messageOf: (id) => messages.find((one) => one.id === id), failedOf: (id) => failed.includes(id), readerLanguages: ['fr', 'es'] };
}

describe('garder un message entier : l’entrée du menu (#26055)', () => {
  test('un message ordinaire d’un membre s’offre', () => expect(keepsWhole(thread([message('m-1')]), 'm-1')).toBe(true));

  const closed: readonly (readonly [string, () => KeepThread])[] = [
    ['supprimé', () => thread([message('m-1', { deletedAt: new Date() })])],
    ['éphémère', () => thread([message('m-1', { expiresAt: new Date(NOW + 60_000) })])],
    ['à vue unique', () => thread([message('m-1', { isViewOnce: true })])],
    ['flouté', () => thread([message('m-1', { isBlurred: true })])],
    ['un avis de Meeshy', () => thread([message('m-1', { messageSource: 'system' })])],
    ['pas encore envoyé', () => thread([message('cid_1')])],
    ['en échec', () => thread([message('m-1')], { failed: ['m-1'] })],
    ['pas lisible ici', () => thread([message('m-1', { isEncrypted: true })])],
    ['parti du fil', () => thread([])],
    ['d’un fil dont on ne fait plus partie', () => thread([message('m-1')], { scope: menuScope({ isActiveMember: false }) })],
    ['d’un fil au chiffrement pas encore lu', () => thread([message('m-1')], { scope: menuScope({}, { encryptionMode: 'unread' }) })],
  ];
  for (const [name, build] of closed) test(`${name} : rien ne s’offre`, () => expect(['m-1', 'cid_1'].filter((id) => keepsWhole(build(), id))).toEqual([]));

  test('un genre que cette version ne connaît pas s’offre : son refus dit de mettre à jour', () => {
    const later = message('m-1', { messageType: 'hologram' as Message['messageType'] });
    const from = thread([later]);
    expect([keepsWhole(from, 'm-1'), keptSourceOf(from, later, NOW).recheck()]).toEqual([true, 'unknownType']);
  });
});

describe('ce que le fil fige au geste (#26055)', () => {
  test('le message, le message cité, le sondage que l’écran montre, la conversation et l’instant', () => {
    const asked = message('m-1');
    const answer = message('m-2', { replyToId: 'm-1' });
    const from = thread([asked, answer]);
    const poll = { question: 'Où ?', options: [], myOptionIds: [] };
    from.client.setQueryData(pollQueryKey('c-a', 'm-2'), poll);
    const { recheck, readPoll, ...facts } = keptSourceOf(from, answer, NOW);
    expect(facts).toEqual({
      message: answer,
      quoted: asked,
      poll: poll as never,
      authorName: answer.sender?.displayName ?? '',
      conversationTitle: 'Famille',
      conversationType: 'group',
      wasE2EE: false,
      languages: ['fr', 'es'],
      keptAtMs: NOW,
    });
    expect(recheck()).toBeNull();
  });

  test('un sondage que l’écran n’a pas se lit comme sa carte le lit ; sans réponse, on le dit', async () => {
    const asked: string[] = [];
    const results = { pollId: 'p-1', messageId: 'm-1', conversationId: 'c-a', question: 'Où ?', multipleChoice: false, anonymous: false, closesAt: null, closedAt: null, totalVoters: 0, options: [{ id: 'o1', text: 'Ici', votes: 0 }], myOptionIds: [] };
    const answers: readonly ApiResult<unknown>[] = [{ ok: true, data: results }, silent, { ok: false, status: 404, error: 'absent' }, { ok: true, data: null }];
    const one = message('m-1', { messageType: 'poll' as never });
    const { poll, readPoll } = keptSourceOf(thread([one], { answer: async ({ path }) => answers[asked.push(path) - 1] ?? silent }), one, NOW);
    const read = () => readPoll?.(new AbortController().signal);
    expect(poll).toBeUndefined();
    expect([await read(), await read(), await read(), await read()]).toEqual([results, 'offline', 'generic', 'generic']);
    expect(new Set(asked)).toEqual(new Set(['/api/v1/conversations/c-a/messages/m-1/poll']));
  });

  test('la langue choisie sur la bulle passe devant celles du fil', () => {
    const one = message('m-1');
    chooseContentLanguage('m-1', 'en');
    const { languages } = keptSourceOf(thread([one]), one, NOW);
    clearTranslationChoices();
    expect([languages, keptSourceOf(thread([one]), one, NOW).languages]).toEqual([['en'], ['fr', 'es']]);
  });

  test('une conversation de bout en bout se dit telle', () => {
    const one = message('m-1');
    expect(keptSourceOf(thread([one], { scope: menuScope({}, { encryptionMode: 'e2ee' }) }), one, NOW).wasE2EE).toBe(true);
  });
});

describe('le portillon se relit dans le cache, même le fil quitté (#26055)', () => {
  const reread = (change: (from: KeepThread) => void) => {
    const one = message('m-1');
    const from = thread([one]);
    const { recheck } = keptSourceOf(from, one, NOW);
    change(from);
    return recheck();
  };

  test('rien n’a bougé : il se garde', () => expect(reread(() => undefined)).toBeNull());
  test('supprimé entre-temps', () => expect(reread(({ client }) => patchThreadMessages(client, 'c-a', (rows) => rows.map((one) => ({ ...one, deletedAt: new Date() }))))).toBe('gone'));
  test('devenu éphémère entre-temps', () => expect(reread(({ client }) => patchThreadMessages(client, 'c-a', (rows) => rows.map((one) => ({ ...one, expiresAt: new Date(NOW + 60_000) }))))).toBe('protected'));
  test('masqué pour soi, la rangée n’est plus là', () => expect(reread(({ client }) => client.setQueryData(messagesQueryKey('c-a'), { pages: [], pageParams: [] }))).toBe('gone'));
  test('retiré de la conversation entre-temps', () => expect(reread(({ client }) => client.setQueryData(conversationQueryKey('c-a'), conversation({ isMember: false })))).toBe('gone'));
  test('conversation quittée', () => expect(reread(({ client }) => client.removeQueries({ queryKey: conversationQueryKey('c-a') }))).toBe('gone'));
});
