/**
 * `mentionedUsers` ne décrit que les comptes que la validation a RETENUS (#24656).
 *
 * `resolveMentionedUsers` relisait le texte BRUT d'un message et servait id,
 * pseudo, nom affiché et avatar de tout compte actif dont le pseudo y figurait,
 * sans passer ni par le blocage ni par la découvrabilité (#8104). Taper
 * « @bob » dans n'importe quelle conversation, puis lire `mentionedUsers` sur
 * `message:new` ou sur `GET /conversations/:id/messages`, servait donc d'oracle
 * d'existence et de nom — la mention elle-même étant refusée (#24602).
 *
 * La liste servie est désormais l'intersection des pseudos du texte avec
 * `Message.validatedMentions`, que seule la validation écrit.
 *
 * @jest-environment node
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Message } from '@meeshy/shared/types/index';
import { resolveMentionedUsers } from '../../../services/MentionService';
import { buildNewMessagePayload } from '../../../socketio/newMessage/buildNewMessagePayload';
import { accountsByHandle } from '../../helpers/accounts-by-handle';

type FakeUser = { id: string; username: string; displayName: string | null; avatar: string | null };

const alice: FakeUser = { id: 'u-alice', username: 'Alice_B', displayName: 'Alice', avatar: null };
const bob: FakeUser = { id: 'u-bob', username: 'bob', displayName: 'Bob Caché', avatar: 'bob.png' };

const prismaOver = (db: readonly FakeUser[]) => {
  const findMany = jest.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
    db.filter((u) => where.id.in.includes(u.id)).map((u) => ({ ...u, firstName: null, lastName: null }))
  );
  const aggregateRaw = jest.fn(accountsByHandle(() => db));
  return { prisma: { user: { findMany, aggregateRaw } } as never, aggregateRaw };
};

describe('resolveMentionedUsers — restreint aux mentions validées (#24656)', () => {
  it('un pseudo tapé mais refusé par la validation ne livre ni id ni nom', async () => {
    const { prisma } = prismaOver([alice, bob]);

    const served = await resolveMentionedUsers(prisma, ['salut @Alice_B et @bob'], { validated: ['Alice_B'] });

    expect(served.map((u) => u.userId)).toEqual(['u-alice']);
    expect(JSON.stringify(served)).not.toContain('Bob Caché');
  });

  it('aucune mention validée ⇒ aucune lecture de la collection User', async () => {
    const { prisma, aggregateRaw } = prismaOver([bob]);

    const served = await resolveMentionedUsers(prisma, ['coucou @bob'], { validated: [] });

    expect(served).toEqual([]);
    expect(aggregateRaw).not.toHaveBeenCalled();
  });

  it('l’intersection ignore la casse, comme la résolution', async () => {
    const { prisma } = prismaOver([alice]);

    const served = await resolveMentionedUsers(prisma, ['@alice_b'], { validated: ['ALICE_B'] });

    expect(served.map((u) => u.username)).toEqual(['Alice_B']);
  });

  it('un pseudo validé absent du texte n’est pas servi (le texte reste ce qui est rendu)', async () => {
    const { prisma, aggregateRaw } = prismaOver([alice, bob]);

    const served = await resolveMentionedUsers(prisma, ['pas de pseudo ici'], { validated: ['bob'] });

    expect(served).toEqual([]);
    expect(aggregateRaw).not.toHaveBeenCalled();
  });
});

describe('message:new ne nomme que les personnes retenues par la validation (#24656)', () => {
  const sent = (validatedMentions: readonly string[] | null): Message => ({
    id: 'm-1', conversationId: 'c-1', senderId: 'p-1', content: 'salut @Alice_B et @bob', originalLanguage: 'fr', messageType: 'text',
    validatedMentions, attachments: [], metadata: null, createdAt: new Date('2026-12-20T10:00:00.000Z'),
  }) as unknown as Message;

  it.each([
    ['une seule retenue', ['Alice_B'], ['u-alice']],
    ['aucune retenue', [], []],
    ['une ligne ancienne, sans liste', null, []],
  ])('%s', async (_name, validated, expected) => {
    const { prisma } = prismaOver([alice, bob]);

    const payload = await buildNewMessagePayload(prisma, sent(validated), { conversationId: 'c-1', translations: [] });

    expect(('mentionedUsers' in payload ? payload.mentionedUsers ?? [] : []).map(({ userId }) => userId)).toEqual(expected);
    expect(JSON.stringify(payload)).not.toContain('Bob Caché');
  });
});

describe('les deux chemins de messages passent la liste validée (#24656)', () => {
  const gatewaySrc = join(__dirname, '..', '..', '..');
  const callsIn = (relative: string): string[] => {
    const source = readFileSync(join(gatewaySrc, relative), 'utf8');
    return [...source.matchAll(/resolveMentionedUsers\(([^;]*?)\)(?:\.catch|;|\s*:)/gs)].map((m) => m[1] ?? '');
  };

  it.each([
    ['socketio/newMessage/buildNewMessagePayload.ts', 'message:new'],
    ['routes/conversations/messages-list.ts', 'GET /conversations/:id/messages'],
  ])('%s (%s) ne résout jamais le texte brut seul', (relative) => {
    const calls = callsIn(relative);

    expect(calls.length).toBeGreaterThan(0);
    calls.forEach((args) => expect(args).toMatch(/validated\s*:/));
  });
});
