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
type Conversation = { id: string; encryptionMode: string | null; closedAt?: Date | null; encryptionEnabledAt?: Date | null };
type Monde = { conversation?: Conversation | null; blind?: Conversation; langs?: Record<string, string>; member?: boolean; failWrite?: unknown; failLookup?: boolean; creators?: readonly string[]; allowed?: () => Promise<boolean>; preview?: boolean; modeAfterWrite?: string; noKey?: boolean };

const sent = (extra: Partial<BringSpokenPhrase> = {}) => ({ bringId: BRING, direction: 'sent', phrase: 'need_help', fromUserId: MOI, toUserId: AUTRE, ...extra }) as BringSpokenPhrase;
const reply = (phrase: string) => ({ bringId: BRING, direction: 'reply', phrase, fromUserId: MOI, toUserId: AUTRE }) as BringSpokenPhrase;

function monde(opts: Monde = {}) {
  const born: Conversation[] = [];
  const removed: unknown[] = [];
  let queue: Promise<unknown> = Promise.resolve();
  const rows: Row[] = [];
  const broadcasts: Row[] = [];
  const delivered: Array<{ message: Row; recipients: unknown }> = [];
  const notes: Row[] = [];
  const reports: string[] = [];
  const effects: WrittenBringMessage[] = [];
  const created: unknown[] = [];
  const clocks: Row[] = [];
  const started: Row[] = [];
  const own: Row[] = [];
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
          const row = where.AND.length === 4 ? opts.blind : opts.blind ?? readable ?? born[0];
          return row ? { lastMessageAt: T0, lastActivityAt: null, isActive: true, closedAt: null, ...row } : null;
        },
        findUnique: async ({ where }: { where: { id: string } }) => ({
          deletedAt: null, encryptionEnabledAt: null, serverEncryptionKeyId: null, ...(where.id === opts.blind?.id ? opts.blind : readable ?? born[0]),
          ...(rows.length > 0 && opts.modeAfterWrite ? { encryptionMode: opts.modeAfterWrite } : {}),
        }),
        count: async () => 0,
        update: async (args: Row) => { clocks.push(args); return {}; },
        updateMany: async (args: Row) => { started.push(args); return { count: 1 }; },
      },
      participant: {
        findFirst: async ({ where }: { where: { userId: string } }) => (opts.member === false ? null : { id: `p-${where.userId}`, userId: where.userId }),
        findMany: async () => (opts.creators ?? []).map((id) => ({ id: `p-${id}` })),
      },
      ownConversationClock: { upsert: async (args: Row) => { own.push(args); return {}; } },
      message: {
        deleteMany: async ({ where }: { where: { id: string } }) => { removed.push(where.id); rows.splice(rows.findIndex((r) => r.id === where.id), 1); return { count: 1 }; },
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
    createConversation: async (pair, birth) => {
      created.push({ ...pair, ...birth });
      await new Promise((resolve) => setImmediate(resolve));
      born.push({ id: 'conv-new', encryptionMode: 'server' });
      return { id: 'conv-new' };
    },
    allowed: opts.allowed ?? (async () => true),
    showsPreview: async () => opts.preview !== false,
    exclusively: (_key, run) => { const turn = queue.then(run); queue = turn.catch(() => undefined); return turn; },
    seal: async ({ content, translations, mode }) => {
      if (opts.noKey) throw new Error('no key');
      return {
        encryptionMode: mode, encryptedContent: `scelle(${content.length})`, encryptionMetadata: { mode },
        translations: Object.fromEntries(Object.entries(translations).map(([lang, t]) => [lang, { ...t, text: 'scelle', isEncrypted: true }])),
      };
    },
    notifications: { createNotification: async (n: Row) => { notes.push(n); return null; } } as never,
    afterWrite: async (written) => { effects.push(written); },
    now: () => T0,
    report: (message) => { reports.push(message); },
  };
  return { deps, removed, rows, broadcasts, delivered, notes, reports, effects, created, clocks, started, own };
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
    expect(m.created).toEqual([{ userId: MOI, peerId: AUTRE, unspoken: true, peerUnaware: false }]);
    expect(m.started).toHaveLength(1);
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
    const lisible = 'conversation' in opts && opts.conversation.encryptionMode === 'server';
    expect(m.notes[0].content).toBe(lisible ? 'J’arrive' : 'Nouvelle notification');
    expect('reply' in (m.notes[0].metadata as object)).toBe(lisible);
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
    expect(lost.notes[0]).toMatchObject({ content: 'Nouvelle notification', context: {}, metadata: { action: 'view_profile' } });
    expect(JSON.stringify(lost.notes)).not.toMatch(/yep/i);

    const unwritten = monde({ failWrite: new Error('db') });
    await recordBringPhrase(unwritten.deps, reply('yep'));
    expect(unwritten.reports).toHaveLength(1);
    expect(unwritten.notes).toHaveLength(1);
  });
});

describe('#26042 — le silence ne se devine pas', () => {
  const heard = async (unheard: boolean, opts: Monde) => {
    const m = monde(opts);
    await recordBringPhrase(m.deps, sent(unheard ? ({ unheard: true } as never) : {}));
    return m;
  };

  it('`unheard` : la ligne naît masquée au destinataire et part par la même diffusion que l’ordinaire', async () => {
    const [m, ordinary] = [await heard(true, {}), await heard(false, {})];
    expect(m.rows[0]).toMatchObject({ content: 'J’ai besoin d’aide', userDeletions: { create: { userId: AUTRE, deletedAt: new Date(0) } } });
    const { userDeletions: _masked, ...line } = m.broadcasts[0];
    expect([line]).toEqual(ordinary.broadcasts);
    expect(m.delivered).toEqual([]);
    expect([m.clocks, m.started]).toEqual([[], []]);
    expect(m.own).toEqual([expect.objectContaining({ where: { id: `${MOI}:${CONV}` }, update: { lineAt: T0 } })]);
    expect(ordinary.own).toEqual([]);
    expect(m.effects).toEqual([{ ...ordinary.effects[0], unheard: true }]);
  });

  it('`unheard` sans conversation : la même naît, sans démarrer ni prévenir l’autre', async () => {
    const m = await heard(true, { conversation: null, creators: [MOI] });
    expect(m.created).toEqual([{ userId: MOI, peerId: AUTRE, unspoken: true, peerUnaware: true }]);
    expect(m.rows).toHaveLength(1);
    expect(m.broadcasts).toHaveLength(1);
    expect(m.started).toEqual([]);
  });

  it('`unheard` dans une conversation silencieuse créée par l’autre : elle ne démarre pas, l’auteur la tient de son horloge', async () => {
    const m = await heard(true, { creators: [AUTRE] });
    expect(m.started).toEqual([]);
    expect(m.own).toHaveLength(1);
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

describe('#26042 — la loi de la paire est relue à la réponse', () => {
  const answered = async (cut: Record<string, unknown>) => {
    const w = world();
    const stops: Row[] = [];
    const phrases: BringSpokenPhrase[] = [];
    const deps = {
      ...w.deps,
      io: { to: () => ({ emit: (event: string, payload: Row) => { if (event === 'bring:stopped') stops.push(payload); } }) } as never,
      onPhrase: (spoken: BringSpokenPhrase) => { phrases.push(spoken); },
    };
    const first = await sendBring(deps, MOI, AUTRE);
    if (first.ok === false) throw new Error(first.code);
    const bringId = first.data.bringId;
    const outcome = await stopBring({ ...deps, prisma: { ...deps.prisma, ...cut } as never }, AUTRE, bringId, 'coming');
    return { outcome, stops, phrases, bringId };
  };

  it.each([
    ['lien rompu', { userRelation: { findUnique: async () => null }, friendRequest: { findFirst: async () => null, findMany: async () => [] } }],
    ['loi illisible', { relationFeatureSetting: { findUnique: async () => { throw new Error('db'); } } }],
  ])('%s : même réponse HTTP, rien de dit à l’expéditeur', async (_label, cut) => {
    const { outcome, stops, phrases, bringId } = await answered(cut);
    expect(outcome).toEqual({ ok: true, status: 200, data: { bringId, stopped: true, reply: 'coming' } });
    expect(stops).toHaveLength(2);
    stops.forEach((stop) => expect(stop).not.toHaveProperty('reply'));
    expect(phrases).toEqual([]);
  });

  it.each([
    ['fermée', async () => false],
    ['illisible', async () => { throw new Error('db'); }],
  ])('loi %s au moment d’écrire : ni conversation, ni message, ni notification', async (_label, allowed) => {
    const m = monde({ conversation: null, allowed });
    await recordBringPhrase(m.deps, reply('coming'));
    expect([...m.created, ...m.rows, ...m.notes, ...m.broadcasts]).toEqual([]);
  });

  it.each([
    ['chiffrée de bout en bout', async () => ({ id: 'c', encryptionMode: 'e2ee', isActive: true, closedAt: null, lastMessageAt: T0, lastActivityAt: null })],
    ['au régime illisible', async () => { throw new Error('db'); }],
  ])('conversation %s : le serveur n’apprend pas la réponse, et une réponse est quand même annoncée', async (_label, findFirst) => {
    const { outcome, stops, phrases, bringId } = await answered({ conversation: { findFirst } });
    expect(outcome).toEqual({ ok: true, status: 200, data: { bringId, stopped: true } });
    expect(JSON.stringify([stops, phrases])).not.toContain('coming');
    expect(phrases).toEqual([expect.objectContaining({ direction: 'reply', bringId })]);

    const m = monde({ blind: { id: 'conv-e2ee', encryptionMode: 'e2ee' } });
    await recordBringPhrase(m.deps, phrases[0]);
    expect(m.rows).toEqual([]);
    expect(m.notes).toEqual([expect.objectContaining({
      title: 'Mina répond à ton Bring', content: 'Nouvelle notification', context: { conversationId: 'conv-e2ee' },
      metadata: { action: 'view_conversation', userId: AUTRE, kind: 'wellbeing', via: 'bring', bringId },
    })]);
  });
});

describe('#26042 — ce qui se range, et sous quel régime', () => {
  const SEALED = { conversation: { id: CONV, encryptionMode: 'server', encryptionEnabledAt: T0 } };

  it('chiffrée au repos : ni la phrase, ni ses traductions, ni son identifiant en base ; le direct part en clair', async () => {
    const m = monde(SEALED);
    await recordBringPhrase(m.deps, sent());
    expect(m.rows[0]).toMatchObject({ content: '', isEncrypted: true, encryptionMode: 'server', metadata: { kind: 'bring', bringId: BRING, direction: 'sent' } });
    expect(JSON.stringify(m.rows[0])).not.toMatch(/besoin|need/);
    expect(m.broadcasts[0]).toMatchObject({ content: 'J’ai besoin d’aide', isEncrypted: false, encryptedContent: null });
    expect((m.broadcasts[0].translations as Record<string, { text: string }>).en.text).toBe('I need help');
  });

  it('sans clé : rien d’écrit en clair, et la réponse se notifie', async () => {
    const m = monde({ ...SEALED, noKey: true });
    await recordBringPhrase(m.deps, reply('yep'));
    expect(m.rows).toEqual([]);
    expect(m.reports).toHaveLength(1);
    expect(m.notes).toHaveLength(1);
  });

  it.each([
    ['en clair', {}],
    ['scellée', SEALED],
  ])('ligne %s, conversation passée de bout en bout pendant l’écriture : retirée, rien ne part', async (_label, opts) => {
    const m = monde({ ...opts, modeAfterWrite: 'e2ee' });
    await recordBringPhrase(m.deps, sent());
    expect(m.removed).toEqual(['m-1']);
    expect([...m.rows, ...m.broadcasts, ...m.clocks, ...m.effects]).toEqual([]);
  });

  it.each([
    ['après l’écriture', { modeAfterWrite: 'e2ee' }],
    ['avant l’écriture', { conversation: { id: CONV, encryptionMode: 'e2ee' } }],
  ])('conversation passée de bout en bout %s : la réponse se notifie sans se dire', async (_label, opts) => {
    const m = monde(opts);
    await recordBringPhrase(m.deps, reply('coming'));
    expect([...m.rows, ...m.broadcasts]).toEqual([]);
    expect(m.notes).toEqual([expect.objectContaining({ title: 'Mina répond à ton Bring', content: 'Nouvelle notification', context: { conversationId: CONV } })]);
    expect(JSON.stringify(m.notes)).not.toMatch(/coming|arrive/);
  });

  it('message et réponse ensemble, sans conversation : une seule naît', async () => {
    const m = monde({ conversation: null });
    await Promise.all([recordBringPhrase(m.deps, sent()), recordBringPhrase(m.deps, reply('ok'))]);
    expect(m.created).toHaveLength(1);
    expect(m.rows.map((row) => row.conversationId)).toEqual(['conv-new', 'conv-new']);
  });

  it('aperçu masqué : le titre ne dit pas « va bien »', async () => {
    const m = monde({ preview: false });
    await recordBringPhrase(m.deps, reply('ok'));
    expect(m.notes[0]).toMatchObject({ title: 'Mina répond à ton Bring' });
  });
});
