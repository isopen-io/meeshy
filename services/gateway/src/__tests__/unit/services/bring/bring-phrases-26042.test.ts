/**
 * #26042 — le message d'un Bring et sa réponse s'écrivent dans la conversation privée, signés de leur auteur, une fois
 * par Bring et par sens ; la réponse se notifie une fois. Rien en clair dans une conversation chiffrée de bout en bout,
 * et l'expéditeur tenu dans le silence voit la même chose qu'à l'ordinaire.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));

import { sendBring, stopBring, stopBringsOnBlock, type BringSpokenPhrase } from '../../../../services/bring/bringService';
import { recordBringPhrase, type BringPhraseDeps, type WrittenBringMessage } from '../../../../services/bring/bringPhrases';
import { world } from '../../../helpers/bring-world';
import { AUTRE, MOI } from '../../../helpers/relation-app';

const BRING = '0123456789abcdef01234567';
const T0 = new Date('2026-12-23T10:00:00.000Z');
const CONV = 'conv-1';
type Row = Record<string, unknown>;
type Conversation = { id: string; encryptionMode: string | null; closedAt?: Date | null };

const sent = (extra: Partial<BringSpokenPhrase> = {}) => ({ bringId: BRING, direction: 'sent', phrase: 'need_help', fromUserId: MOI, toUserId: AUTRE, ...extra }) as BringSpokenPhrase;
const reply = (phrase: string) => ({ bringId: BRING, direction: 'reply', phrase, fromUserId: MOI, toUserId: AUTRE }) as BringSpokenPhrase;

function monde(opts: { conversation?: Conversation | null; blind?: Conversation; langs?: Record<string, string>; member?: boolean; failWrite?: unknown; failLookup?: boolean } = {}) {
  const rows: Row[] = [];
  const broadcasts: Row[] = [];
  const delivered: Array<{ message: Row; recipients: unknown }> = [];
  const notes: Row[] = [];
  const reports: string[] = [];
  const effects: WrittenBringMessage[] = [];
  const created: unknown[] = [];
  const clocks: Row[] = [];
  const started: Row[] = [];
  const readable = opts.conversation === undefined ? { id: CONV, encryptionMode: 'server' } : opts.conversation;
  const deps: BringPhraseDeps = {
    prisma: {
      user: { findUnique: async ({ where }: { where: { id: string } }) => ({
        id: where.id, username: where.id === MOI ? 'awa' : 'mina', displayName: where.id === MOI ? 'Awa' : 'Mina', avatar: null,
        systemLanguage: opts.langs?.[where.id] ?? 'fr', regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null,
      }) },
      conversation: {
        findFirst: async ({ where }: { where: { AND: unknown[] } }) => {
          if (opts.failLookup) throw new Error('db');
          const row = where.AND.length === 4 ? opts.blind : opts.blind ?? readable;
          return row ? { lastMessageAt: T0, lastActivityAt: null, isActive: true, closedAt: null, ...row } : null;
        },
        findUnique: async () => ({ deletedAt: null }),
        count: async () => 0,
        update: async (args: Row) => { clocks.push(args); return {}; },
        updateMany: async (args: Row) => { started.push(args); return { count: 1 }; },
      },
      participant: {
        findFirst: async ({ where }: { where: { userId: string } }) => (opts.member === false ? null : { id: `p-${where.userId}`, userId: where.userId }),
        findMany: async () => [],
      },
      message: {
        create: async ({ data }: { data: Row }) => {
          if (opts.failWrite) throw opts.failWrite;
          if (rows.some((r) => r.clientMessageId === data.clientMessageId)) throw Object.assign(new Error('dup'), { code: 'P2002' });
          const row = { id: `m-${rows.length + 1}`, createdAt: T0, ...data };
          rows.push(row);
          return row;
        },
      },
    } as never,
    notice: {
      broadcast: async (message) => { broadcasts.push(message as Row); },
      deliverTo: async (message, _conversationId, recipients) => { delivered.push({ message: message as Row, recipients }); },
    },
    createConversation: async (pair) => { created.push(pair); return { id: 'conv-new' }; },
    notifications: { createNotification: async (n: Row) => { notes.push(n); return null; } } as never,
    afterWrite: async (written) => { effects.push(written); },
    now: () => T0,
    report: (message) => { reports.push(message); },
  };
  return { deps, rows, broadcasts, delivered, notes, reports, effects, created, clocks, started };
}

describe('#26042 — la phrase s’écrit dans la conversation privée', () => {
  it('le message de celui qui sonne : texte de son auteur, dans SA langue, déjà traduit, sous l’indicateur', async () => {
    const m = monde({ langs: { [MOI]: 'en' } });
    await recordBringPhrase(m.deps, sent());

    expect(m.rows).toHaveLength(1);
    expect(m.rows[0]).toMatchObject({
      conversationId: CONV, senderId: `p-${MOI}`, content: 'I need help', originalLanguage: 'en', messageType: 'text', messageSource: 'user',
      metadata: { kind: 'bring', bringId: BRING, direction: 'sent', phrase: 'need_help' },
    });
    const translations = m.rows[0].translations as Record<string, { text: string }>;
    expect(Object.keys(translations).sort()).toEqual(['ar', 'de', 'es', 'fr', 'it', 'pt', 'zh']);
    expect(translations.fr.text).toBe('J’ai besoin d’aide');
    expect(m.broadcasts).toHaveLength(1);
    expect(m.clocks).toHaveLength(1);
    expect(m.started).toHaveLength(1);
    expect(m.notes).toEqual([]);
    expect(m.effects).toEqual([expect.objectContaining({ conversationId: CONV, messageId: 'm-1' })]);
  });

  it('la réponse est écrite par qui répond', async () => {
    const m = monde();
    await recordBringPhrase(m.deps, reply('yo_bro'));
    expect(m.rows[0]).toMatchObject({ senderId: `p-${AUTRE}`, content: 'Yo Bro', metadata: { kind: 'bring', bringId: BRING, direction: 'reply', phrase: 'yo_bro' } });
  });

  it('une reprise n’écrit ni ne diffuse deux fois ; les deux sens coexistent', async () => {
    const m = monde();
    await recordBringPhrase(m.deps, sent());
    await recordBringPhrase(m.deps, sent());
    await recordBringPhrase(m.deps, reply('ok'));
    expect(m.rows).toHaveLength(2);
    expect(m.broadcasts).toHaveLength(2);
    expect(m.reports).toEqual([]);
  });

  it('sans conversation privée, elle naît par le chemin de l’amitié acceptée', async () => {
    const m = monde({ conversation: null });
    await recordBringPhrase(m.deps, sent());
    expect(m.created).toEqual([{ userId: MOI, peerId: AUTRE }]);
    expect(m.rows[0]).toMatchObject({ conversationId: 'conv-new' });
  });

  it.each([
    ['chiffrée de bout en bout, même avec une conversation lisible à côté', { blind: { id: 'conv-e2ee', encryptionMode: 'e2ee' } }, 'conv-e2ee'],
    ['d’un régime inconnu', { conversation: { id: CONV, encryptionMode: 'futur' } }, CONV],
    ['fermée', { conversation: { id: CONV, encryptionMode: 'server', closedAt: T0 } }, CONV],
  ])('conversation %s : rien d’écrit, et la réponse se notifie quand même', async (_label, opts, conversationId) => {
    const m = monde(opts);
    await recordBringPhrase(m.deps, sent());
    await recordBringPhrase(m.deps, reply('coming'));
    expect(m.rows).toEqual([]);
    expect(m.broadcasts).toEqual([]);
    expect(m.created).toEqual([]);
    expect(m.notes).toHaveLength(1);
    expect(m.notes[0].context).toEqual({ conversationId });
  });

  it('un auteur qui n’est plus membre vivant n’écrit rien', async () => {
    const m = monde({ member: false });
    await recordBringPhrase(m.deps, sent());
    expect(m.rows).toEqual([]);
  });
});

describe('#26042 — une seule notification, qui dit la réponse', () => {
  it('« ok » garde « Mina va bien » et ouvre la conversation', async () => {
    const m = monde();
    await recordBringPhrase(m.deps, reply('ok'));
    expect(m.notes).toEqual([expect.objectContaining({
      userId: MOI, type: 'wellbeing_answered', title: 'Mina va bien', content: 'C’est sa réponse à ton Bring', context: { conversationId: CONV },
      metadata: { action: 'view_conversation', userId: AUTRE, kind: 'wellbeing', answer: 'fine', via: 'bring', bringId: BRING, reply: 'ok' },
    })]);
  });

  it('les autres réponses se lisent dans la langue de celui qui sonne', async () => {
    const m = monde({ langs: { [MOI]: 'en', [AUTRE]: 'es' } });
    await recordBringPhrase(m.deps, reply('coming'));
    expect(m.rows[0]).toMatchObject({ originalLanguage: 'es', content: 'Ya voy' });
    expect(m.notes).toHaveLength(1);
    expect(m.notes[0]).toMatchObject({ title: 'Mina is answering your Bring', content: 'I’m on my way' });
    expect(m.notes[0].metadata).not.toHaveProperty('answer');
  });

  it('une écriture en panne se journalise, et la réponse arrive quand même, sur la carte de la personne', async () => {
    const lost = monde({ failLookup: true });
    await expect(recordBringPhrase(lost.deps, reply('yep'))).resolves.toBeUndefined();
    expect(lost.reports).toHaveLength(1);
    expect(lost.notes[0]).toMatchObject({ content: 'Yep', context: {}, metadata: { action: 'view_profile' } });

    const unwritten = monde({ failWrite: new Error('db') });
    await recordBringPhrase(unwritten.deps, reply('yep'));
    expect(unwritten.reports).toHaveLength(1);
    expect(unwritten.notes).toHaveLength(1);
  });
});

describe('#26042 — le silence ne se devine pas', () => {
  it('`unheard` : la ligne naît masquée au destinataire et n’est remise qu’à son auteur', async () => {
    const m = monde();
    await recordBringPhrase(m.deps, sent({ unheard: true } as never));
    expect(m.rows[0]).toMatchObject({ content: 'J’ai besoin d’aide', userDeletions: { create: { userId: AUTRE } } });
    expect(m.broadcasts).toEqual([]);
    expect(m.delivered.map((d) => d.recipients)).toEqual([[{ id: `p-${MOI}`, userId: MOI }]]);
    expect(m.clocks).toHaveLength(1);
    expect(m.started).toEqual([]);
  });

  it('`unheard` sans conversation : rien ne naît', async () => {
    const m = monde({ conversation: null });
    await recordBringPhrase(m.deps, sent({ unheard: true } as never));
    expect([...m.created, ...m.rows]).toEqual([]);
  });

  it('renvoyer un Bring après un blocage : même réponse, message compris, et le message n’est dit qu’à soi', async () => {
    const w = world();
    const phrases: BringSpokenPhrase[] = [];
    const deps = { ...w.deps, onPhrase: (spoken: BringSpokenPhrase) => { phrases.push(spoken); } };
    const first = await sendBring(deps, MOI, AUTRE, 'call_me');
    if (first.ok === false) throw new Error(first.code);
    await stopBringsOnBlock(deps, { blockerId: AUTRE, blockedId: MOI, scope: 'user' });
    await stopBring(deps, MOI, first.data.bringId);
    const blocked = { ...deps, prisma: { ...deps.prisma, user: { ...(deps.prisma.user as object), findFirst: async () => ({ id: AUTRE }) } } as never };
    const again = await sendBring(blocked, MOI, AUTRE, 'where_are_you');
    if (again.ok === false) throw new Error(again.code);

    expect(Object.keys(again.data).sort()).toEqual(Object.keys(first.data).sort());
    expect(again.data.message).toBe('where_are_you');
    expect(phrases.map((p) => [p.phrase, p.unheard ?? false])).toEqual([['call_me', false], ['where_are_you', true]]);
  });

  it('un Bring sans message, ou refusé, ne dit rien', async () => {
    const phrases: BringSpokenPhrase[] = [];
    const listen = (w: ReturnType<typeof world>) => ({ ...w.deps, onPhrase: (spoken: BringSpokenPhrase) => { phrases.push(spoken); } });
    await sendBring(listen(world()), MOI, AUTRE);
    const spent = listen(world());
    const refused = await sendBring({ ...spent, quota: { ...spent.quota, consume: async () => ({ remaining: 0, exceeded: true }) } }, MOI, AUTRE, 'need_help');
    expect(refused.ok).toBe(false);
    expect(phrases).toEqual([]);
  });

  it('l’aperçu masqué par le destinataire : le push ne porte ni la phrase ni son identifiant, l’app la reçoit', async () => {
    const w = world();
    const datas: Row[] = [];
    const rings: Row[] = [];
    const deps = {
      ...w.deps,
      prisma: { ...w.deps.prisma, userPreferences: { findUnique: async () => ({ notification: { showPreview: false } }) } } as never,
      push: { sendToUser: async (p: { payload: { data: Row } }) => { datas.push(p.payload.data); return []; } } as never,
      io: { to: () => ({ emit: (event: string, payload: Row) => { if (event === 'bring:ring') rings.push(payload); } }) } as never,
    };
    await sendBring(deps, MOI, AUTRE, 'need_help');
    expect(datas.length).toBeGreaterThan(0);
    datas.forEach((data) => { expect(data).not.toHaveProperty('message'); expect(data.body).not.toBe('J’ai besoin d’aide'); });
    expect(rings).toEqual([expect.objectContaining({ message: 'need_help' })]);
  });
});
