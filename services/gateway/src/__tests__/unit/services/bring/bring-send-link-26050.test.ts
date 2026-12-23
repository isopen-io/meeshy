/**
 * #26050 — un message envoyé par l'app nomme le Bring qu'il porte (`bringSent`) ou auquel il répond (`bringReplyTo`).
 * La passerelle pose l'indicateur seulement si tout concorde ; sinon le message part sans lui, et rien ne le dit. Un
 * blocage ne se devine pas : la bulle de départ passe, masquée à qui a bloqué.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

import { admitBringSend, bringSentGoesThrough, rememberLinkable, type BringSendDeps } from '../../../../services/bring/bringSendLink';
import { sendBring, stopBring, stopBringsOnBlock } from '../../../../services/bring/bringService';
import { recordBringPhrase } from '../../../../services/bring/bringPhrases';
import { memCache, world } from '../../../helpers/bring-world';
import { AUTRE, MOI } from '../../../helpers/relation-app';
import { monde, reply as spokenReply, sent as spokenSent } from '../../../helpers/bring-phrases-world';

const BRING = '0123456789abcdef01234567';
const CONV = '507f1f77bcf86cd799439012';
type Options = { blocked?: boolean; allowed?: () => Promise<boolean>; type?: string; members?: readonly (string | null)[]; unheard?: boolean; rung?: boolean; cache?: ReturnType<typeof memCache> };

async function scene({ blocked = false, allowed = async () => true, type = 'direct', members = [MOI, AUTRE], unheard = false, rung = true, cache = memCache() }: Options = {}) {
  if (rung) await rememberLinkable(cache, { bringId: BRING, fromUserId: MOI, toUserId: AUTRE, ...(unheard ? { unheard: true as const } : {}) });
  const reads: string[] = [];
  const deps: BringSendDeps = {
    prisma: {
      conversation: { findUnique: async () => { reads.push('conversation'); return { type, participants: members.map((userId) => ({ id: `p-${userId}`, userId })) }; } },
      user: { findFirst: async () => (blocked ? { id: MOI } : null) },
    } as never,
    cache, allowed, report: () => undefined,
  };
  const send = (author: string, request: Record<string, unknown>) => admitBringSend(deps, { request: { clientMessageId: 'cid_0', ...request }, conversationId: CONV, participantId: `p-${author}` });
  return { deps, cache, send, reads };
}

describe('#26050 — l’indicateur ne se pose que si tout concorde', () => {
  it('la bulle de départ de celui qui a fait sonner', async () => {
    const { send } = await scene();
    expect(await send(MOI, { bringSent: BRING })).toMatchObject({ kind: 'marked', link: { bringId: BRING, direction: 'sent', fromUserId: MOI, toUserId: AUTRE } });
  });

  it('la réponse de celui qui l’a reçu', async () => {
    const { send } = await scene();
    expect(await send(AUTRE, { bringReplyTo: BRING })).toMatchObject({ kind: 'marked', link: { bringId: BRING, direction: 'reply' } });
  });

  it.each([
    ['l’auteur n’est pas celui qui a sonné', {}, AUTRE, { bringSent: BRING }],
    ['l’auteur n’est pas celui qui a reçu', {}, MOI, { bringReplyTo: BRING }],
    ['une conversation de groupe', { type: 'group' }, MOI, { bringSent: BRING }],
    ['un tiers dans la conversation', { members: [MOI, AUTRE, 'x'] }, MOI, { bringSent: BRING }],
    ['le tête-à-tête d’une autre paire', { members: [MOI, 'x'] }, MOI, { bringSent: BRING }],
    ['un Bring qui n’a pas sonné, ou trop ancien', { rung: false }, AUTRE, { bringReplyTo: BRING }],
    ['une loi fermée', { allowed: async () => false }, AUTRE, { bringReplyTo: BRING }],
    ['une loi illisible', { allowed: async () => { throw new Error('db'); } }, AUTRE, { bringReplyTo: BRING }],
    ['une réponse à un Bring que personne n’a entendu', { unheard: true }, AUTRE, { bringReplyTo: BRING }],
    ['les deux champs à la fois', {}, MOI, { bringSent: BRING, bringReplyTo: BRING }],
    ['un transfert', {}, MOI, { bringSent: BRING, forwardedFromId: '507f1f77bcf86cd799439011' }],
  ] as const)('%s : aucun indicateur, aucune erreur', async (_name, options, author, request) => {
    const { send } = await scene(options as Options);
    expect(await send(author, request)).toEqual({ kind: 'none' });
  });

  it.each([[undefined], [null], [3], ['x'], [{ bringId: BRING }], [BRING.toUpperCase()]])('%j : ignoré, sans une seule lecture', async (value) => {
    const { send, reads } = await scene();
    expect(await send(MOI, { bringSent: value })).toEqual({ kind: 'none' });
    expect(reads).toEqual([]);
  });

  it('un seul message par Bring et par sens ; un échec d’écriture rend la place, un rejeu garde la sienne', async () => {
    const { send } = await scene();
    const first = await send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' });
    expect(await send(MOI, { bringSent: BRING, clientMessageId: 'cid_b' })).toEqual({ kind: 'none' });
    expect((await send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' })).kind).toBe('marked');
    expect((await send(AUTRE, { bringReplyTo: BRING, clientMessageId: 'cid_c' })).kind).toBe('marked');
    if (first.kind === 'marked') await first.release();
    expect((await send(MOI, { bringSent: BRING, clientMessageId: 'cid_b' })).kind).toBe('marked');
  });

  it('sans clientMessageId, le Bring nommé s’ignore : deux envois ne pourraient pas se distinguer', async () => {
    const { send, reads, deps } = await scene({ blocked: true });
    expect(await send(MOI, { bringSent: BRING, clientMessageId: undefined })).toEqual({ kind: 'none' });
    expect(await bringSentGoesThrough(deps, { conversationId: CONV, userId: MOI, bringSent: BRING })).toBe(false);
    expect(reads).toEqual([]);
  });

  it('seul l’envoi qui a pris la place la rend : son jumeau simultané qui échoue ne la libère pas', async () => {
    const { send } = await scene();
    await send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' });
    const twin = await send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' });
    if (twin.kind === 'marked') await twin.release();
    expect(await send(MOI, { bringSent: BRING, clientMessageId: 'cid_b' })).toEqual({ kind: 'none' });
  });
});

describe('#26050 — un blocage ne se devine pas', () => {
  const goes = async (scenery: Awaited<ReturnType<typeof scene>>, extra: Record<string, unknown> = {}, userId = MOI) =>
    bringSentGoesThrough(scenery.deps, { conversationId: CONV, userId, bringSent: BRING, clientMessageId: 'cid_a', ...extra });

  it.each([['bloqué pendant la sonnerie', { blocked: true }], ['tenu dans le silence', { blocked: true, unheard: true }]])(
    '%s : la bulle de départ passe, masquée à l’autre', async (_name, options) => {
      const s = await scene(options);
      expect(await goes(s)).toBe(true);
      expect(await s.send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' })).toMatchObject({ kind: 'marked', link: { direction: 'sent', hiddenFrom: AUTRE } });
    });

  it('le Bring seul est coupé, sans blocage : la bulle arrive comme un message ordinaire, que rien n’a annoncé', async () => {
    const s = await scene({ unheard: true });
    const admitted = await s.send(MOI, { bringSent: BRING });
    expect(admitted).toMatchObject({ kind: 'marked', link: { direction: 'sent', unannounced: true } });
    expect(admitted.link).not.toHaveProperty('hiddenFrom');
    expect((await (await scene()).send(MOI, { bringSent: BRING })).link).not.toHaveProperty('unannounced');
    expect((await (await scene({ blocked: true, unheard: true })).send(MOI, { bringSent: BRING })).link).not.toHaveProperty('unannounced');
  });

  it('rejouée après le délai, la bulle déjà partie repasse la porte ; un autre message, non', async () => {
    const s = await scene({ blocked: true });
    await s.send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' });
    await s.cache.del(`bring:linkable:${BRING}`);
    expect(await goes(s)).toBe(true);
    expect(await goes(s, { clientMessageId: 'cid_b' })).toBe(false);
    expect(await s.send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' })).toEqual({ kind: 'blocked' });
  });

  it('le même identifiant, dans une autre conversation ou sous un autre compte, ne passe pas la porte de qui bloque', async () => {
    const s = await scene({ blocked: true });
    await s.send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' });
    expect(await goes(s, { conversationId: '507f1f77bcf86cd799439099' })).toBe(false);
    expect(await goes(s, {}, AUTRE)).toBe(false);
    expect(await goes(s)).toBe(true);
  });

  it('une place posée à l’ancien format se lit encore, si la conversation et l’auteur se vérifient', async () => {
    const s = await scene({ blocked: true });
    await s.cache.set(`bring:said:${BRING}:sent`, 'app:cid_a');
    expect(await goes(s)).toBe(true);
    expect(await s.send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' })).toMatchObject({ kind: 'marked', link: { hiddenFrom: AUTRE } });
    expect(await goes(s, { clientMessageId: 'cid_b' })).toBe(false);
    await s.cache.del(`bring:linkable:${BRING}`);
    expect(await goes(s)).toBe(false);
  });

  it('un second message n’en profite pas : refusé comme tout envoi', async () => {
    const s = await scene({ blocked: true });
    await s.send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' });
    expect(await goes(s, { clientMessageId: 'cid_b' })).toBe(false);
    expect(await s.send(MOI, { bringSent: BRING, clientMessageId: 'cid_b' })).toEqual({ kind: 'blocked' });
  });

  it('ni celui qui a reçu, ni un Bring inconnu, ni un transfert ne passent la porte', async () => {
    expect(await goes(await scene({ blocked: true }), {}, AUTRE)).toBe(false);
    expect(await goes(await scene({ blocked: true, rung: false }))).toBe(false);
    expect(await goes(await scene({ blocked: true }), { forwardedFromId: 'm' })).toBe(false);
  });

  it('un blocage illisible ne laisse rien partir', async () => {
    const s = await scene();
    const deps = { ...s.deps, prisma: { ...s.deps.prisma, user: { findFirst: async () => { throw new Error('db'); } } } as never };
    await expect(admitBringSend(deps, { request: { bringSent: BRING, clientMessageId: 'cid_a' }, conversationId: CONV, participantId: `p-${MOI}` })).rejects.toThrow('db');
  });
});

describe('#26050 — le Bring se laisse nommer dès qu’il a sonné', () => {
  const idOf = (outcome: Awaited<ReturnType<typeof sendBring>>) => (outcome.ok === true ? outcome.data.bringId : '');

  it('à l’ordinaire, et après son arrêt', async () => {
    const w = world();
    const bringId = idOf(await sendBring(w.deps, MOI, AUTRE));
    await stopBring(w.deps, AUTRE, bringId);
    const { send } = await scene({ rung: false, cache: w.cache });
    expect((await send(AUTRE, { bringReplyTo: bringId })).kind).toBe('marked');
  });

  it('tenu dans le silence : la bulle du renvoi ne se voit que chez lui', async () => {
    const w = world();
    const first = idOf(await sendBring(w.deps, MOI, AUTRE));
    await stopBringsOnBlock(w.deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    await stopBring(w.deps, MOI, first);
    const blocked = { ...w.deps, prisma: { ...w.deps.prisma, user: { ...(w.deps.prisma.user as object), findFirst: async () => ({ id: AUTRE }) } } as never };
    const second = idOf(await sendBring(blocked, MOI, AUTRE));
    expect(second).not.toBe('');
    const { send } = await scene({ rung: false, blocked: true, cache: w.cache });
    expect(await send(MOI, { bringSent: second })).toMatchObject({ kind: 'marked', link: { hiddenFrom: AUTRE } });
  });
});

describe('#26050 — l’app et le serveur ne disent pas deux fois la même chose', () => {
  it('le serveur a écrit la phrase : le message de l’app part sans indicateur', async () => {
    const s = await scene();
    const m = monde({ cache: s.cache });
    await recordBringPhrase(m.deps, spokenSent());
    expect(m.rows).toHaveLength(1);
    expect(await s.send(MOI, { bringSent: BRING, clientMessageId: 'cid_a' })).toEqual({ kind: 'none' });
  });

  it('l’app a déjà répondu : le serveur n’écrit ni ne notifie la réponse prête', async () => {
    const s = await scene();
    await s.send(AUTRE, { bringReplyTo: BRING, clientMessageId: 'cid_a' });
    const m = monde({ cache: s.cache });
    await recordBringPhrase(m.deps, spokenReply('ok'));
    expect(m.rows).toEqual([]);
    expect(m.notes).toEqual([]);
  });

  it('une phrase que le serveur n’a pas pu écrire laisse la place à l’app', async () => {
    const s = await scene();
    await recordBringPhrase(monde({ cache: s.cache, failWrite: new Error('db') }).deps, spokenSent());
    expect((await s.send(MOI, { bringSent: BRING })).kind).toBe('marked');
  });
});
