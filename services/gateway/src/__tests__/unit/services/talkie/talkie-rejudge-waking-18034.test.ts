/**
 * #18034 — une voix réveillée (#17142) a déjà envoyé son push : la rejuger ne relit pas les jetons
 * du destinataire. Une lecture des jetons lente ou en panne pendant la prise de parole ne coupe plus
 * une voix légitime, et le rejugement ne paie plus cette vague de lectures toutes les deux secondes.
 * Les gardes, elles, restent rejugées (loi, coupure, chiffrement, présence, appel, Ne pas déranger).
 * Chaque rejugement trace sa durée, pour mesurer son p99 sur le staging.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { judgeTalkie, type TalkieGateDb, type TalkieVerdict, type TalkieWakeChannel } from '../../../../services/talkie/talkieGate';
import { TalkieRelay, REJUDGE_EVERY_MS, REJUDGE_TIMEOUT_MS, type TalkieRelayDeps } from '../../../../services/talkie/talkieRelay';
import { TALKIE_ERROR_CODES } from '@meeshy/shared/types/talkie';
import { relationStore } from '../../../helpers/user-relation-store';
import { AUTRE, MOI, NOW, lien } from '../../../helpers/relation-app';

type GateCase = {
  readonly connected?: boolean;
  readonly inCall?: boolean;
  readonly notification?: Record<string, unknown>;
  readonly level?: string;
  readonly held?: TalkieWakeChannel;
  readonly wake?: 'push' | 'throws' | null;
  /** La paire partage un tête-à-tête chiffré de bout en bout. */
  readonly e2ee?: boolean;
  readonly presenceServed?: boolean;
};

function gateDb(c: GateCase): TalkieGateDb {
  const store = relationStore({ relations: [lien(c.level ?? 'CLOSE', c.level ?? 'CLOSE')] });
  const user = (id: string) => ({ id, role: 'USER', isActive: true, deletedAt: null, deactivatedAt: null, birthDate: null, blockedUserIds: [] });
  return {
    user: {
      findUnique: async (args: { where: { id: string } }) => user(args.where.id),
      findFirst: async () => null,
    },
    friendRequest: store.prisma.friendRequest,
    userRelation: store.prisma.userRelation,
    relationFeatureSetting: { findUnique: async () => null },
    userPreferences: { findUnique: async () => (c.notification ? { notification: c.notification } : null) },
    participant: {
      findMany: async (args: { where: Record<string, unknown> }) =>
        'conversation' in args.where
          ? c.e2ee
            ? [{ userId: MOI, conversationId: 'c1' }, { userId: AUTRE, conversationId: 'c1' }]
            : []
          : [{ id: 'p-autre' }],
      findFirst: async () => (c.e2ee ? { id: 'p-autre' } : null),
    },
    callParticipant: { findFirst: async () => (c.inCall ? { id: 'cp' } : null) },
  } as unknown as TalkieGateDb;
}

async function judgeGate(c: GateCase) {
  const wakeChannel = jest.fn(async (_userId: string) => {
    if (c.wake === 'throws') throw new Error('mongo');
    return c.wake === undefined ? 'push' : c.wake;
  });
  const verdict = await judgeTalkie(
    {
      prisma: gateDb(c),
      now: () => NOW,
      recipientConnected: async () => c.connected ?? false,
      presenceServed: async () => c.presenceServed ?? true,
      wakeChannel,
    },
    MOI,
    AUTRE,
    { sealed: false, ...(c.held === undefined ? {} : { held: c.held }) },
  );
  return { verdict, wakeChannel };
}

describe('#18034 — la porte rejuge une voix réveillée sans relire les jetons', () => {
  it.each(['push', 'pushtotalk'] as const)('déjà réveillée par %s, toujours sans socket : elle reste réveillée, aucun jeton relu', async (held) => {
    const { verdict, wakeChannel } = await judgeGate({ held });

    expect(verdict).toEqual({ ok: true, delivery: 'waking', channel: held });
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it('une lecture des jetons en panne ne coupe plus une voix déjà réveillée', async () => {
    const { verdict } = await judgeGate({ held: 'push', wake: 'throws' });

    expect(verdict).toEqual({ ok: true, delivery: 'waking', channel: 'push' });
  });

  it('le destinataire a rejoint : la voix est en direct', async () => {
    const { verdict, wakeChannel } = await judgeGate({ held: 'push', connected: true });

    expect(verdict).toEqual({ ok: true });
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it.each([
    ['entré en appel', { inCall: true }],
    ['passé en Ne pas déranger', { notification: { dndEnabled: true, dndStartTime: '00:00', dndEndTime: '23:59', dndDays: [] } }],
    ['descendu sous Proche', { level: 'FRIEND' }],
  ])('le destinataire est %s : la voix réveillée est refusée, comme à l’ouverture', async (_cas, c) => {
    const { verdict } = await judgeGate({ held: 'push', ...c } as GateCase);

    expect(verdict.ok).toBe(false);
  });

  it('déjà réveillée, la paire passée en chiffrement de bout en bout : refusée, sans relire les jetons', async () => {
    const { verdict, wakeChannel } = await judgeGate({ held: 'push', e2ee: true });

    expect(verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.E2EE_CONVERSATION });
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it('déjà réveillée, la présence masquée : le même repli, sans relire les jetons', async () => {
    const { verdict, wakeChannel } = await judgeGate({ held: 'push', presenceServed: false });

    expect(verdict).toMatchObject({ ok: false, code: TALKIE_ERROR_CODES.FALLBACK_VOICE, cause: 'presence-masked' });
    expect(wakeChannel).not.toHaveBeenCalled();
  });

  it('sans voix réveillée, la porte lit les jetons comme avant (ouverture)', async () => {
    const { verdict, wakeChannel } = await judgeGate({ wake: null });

    expect(verdict).toMatchObject({ ok: false, code: 'TALKIE_FALLBACK_VOICE', cause: 'not-connected' });
    expect(wakeChannel).toHaveBeenCalledTimes(1);
  });
});

const FROM = '507f1f77bcf86cd799439011';
const TO = '507f1f77bcf86cd799439022';
const SENDER_SOCKET = 'sock-from';

function relayWith(first: TalkieVerdict) {
  let clock = Date.parse('2026-12-05T10:00:00Z');
  const judge = jest.fn<TalkieRelayDeps['judge']>(async () => first);
  const trace = jest.fn((_event: string, _fields: Record<string, unknown>) => undefined);
  const relay = new TalkieRelay({
    io: { to: () => ({ emit: () => undefined }) } as never,
    judge,
    withinStartRate: async () => true,
    cutAt: async () => null,
    now: () => clock,
    report: () => undefined,
    wake: async () => undefined,
    trace,
  });
  return { relay, judge, trace, advance: (ms: number) => { clock += ms; } };
}

async function speakPastRejudge(t: ReturnType<typeof relayWith>) {
  const ack = await t.relay.start(SENDER_SOCKET, FROM, { toUserId: TO, codec: 'aac-adts' });
  if (!ack.success) throw new Error(`refus ${ack.code}`);
  t.advance(REJUDGE_EVERY_MS);
  await t.relay.chunk(SENDER_SOCKET, FROM, { talkieId: ack.data.talkieId, seq: 0, data: new Uint8Array(100).fill(1) });
  await new Promise((resolve) => setImmediate(resolve));
  return ack.data.talkieId;
}

describe('#18034 — le relais dit à la porte qu’une voix est déjà réveillée', () => {
  it('le rejugement d’une voix réveillée porte son canal : la porte ne relit pas les jetons', async () => {
    const t = relayWith({ ok: true, delivery: 'waking', channel: 'pushtotalk' });
    await speakPastRejudge(t);

    expect(t.judge).toHaveBeenCalledTimes(2);
    expect(t.judge.mock.calls[0]).toEqual([FROM, TO, false]);
    expect(t.judge.mock.calls[1]).toEqual([FROM, TO, false, 'pushtotalk']);
    t.relay.dispose();
  });

  it('le rejugement d’une voix en direct ne porte aucun canal', async () => {
    const t = relayWith({ ok: true });
    await speakPastRejudge(t);

    expect(t.judge.mock.calls[1]).toEqual([FROM, TO, false]);
    t.relay.dispose();
  });

  it('rejoindre une voix réveillée la rejuge avec son canal', async () => {
    const t = relayWith({ ok: true, delivery: 'waking', channel: 'push' });
    const ack = await t.relay.start(SENDER_SOCKET, FROM, { toUserId: TO, codec: 'aac-adts' });
    if (!ack.success) throw new Error('refus');
    await t.relay.join('sock-to', TO, { talkieId: ack.data.talkieId });

    expect(t.judge.mock.calls[1]).toEqual([FROM, TO, false, 'push']);
    t.relay.dispose();
  });

  it('chaque rejugement trace sa durée et son issue, sans un octet de voix', async () => {
    const t = relayWith({ ok: true, delivery: 'waking', channel: 'push' });
    const talkieId = await speakPastRejudge(t);

    expect(t.trace).toHaveBeenCalledWith('[TALKIE_REJUDGED]', { talkieId, fromUserId: FROM, toUserId: TO, delivery: 'waking', tookMs: 0, ok: true });
    t.relay.dispose();
  });
});

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason?: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

type RejudgeFixture = {
  readonly relay: TalkieRelay;
  readonly reports: string[];
  readonly traces: Array<{ readonly event: string; readonly fields: Record<string, unknown> }>;
  readonly advance: (ms: number) => void;
  readonly rejudged: () => Array<Record<string, unknown>>;
};

function relayForRejudge(judge: TalkieRelayDeps['judge']): RejudgeFixture {
  let clock = Date.parse('2026-12-05T10:00:00Z');
  const reports: string[] = [];
  const traces: RejudgeFixture['traces'] = [];
  const relay = new TalkieRelay({
    io: { to: () => ({ emit: () => undefined }) } as never,
    judge,
    withinStartRate: async () => true,
    cutAt: async () => null,
    now: () => clock,
    report: (message) => { reports.push(message); },
    wake: async () => undefined,
    trace: (event, fields) => { traces.push({ event, fields: { ...fields } }); },
  });
  return {
    relay,
    reports,
    traces,
    advance: (ms: number) => { clock += ms; },
    rejudged: () => traces.filter((t) => t.event === '[TALKIE_REJUDGED]').map((t) => t.fields),
  };
}

async function openAndTriggerRejudge(t: RejudgeFixture): Promise<string> {
  const ack = await t.relay.start(SENDER_SOCKET, FROM, { toUserId: TO, codec: 'aac-adts' });
  if (!ack.success) throw new Error(`refus ${ack.code}`);
  t.advance(REJUDGE_EVERY_MS);
  await t.relay.chunk(SENDER_SOCKET, FROM, { talkieId: ack.data.talkieId, seq: 0, data: new Uint8Array(100).fill(1) });
  return ack.data.talkieId;
}

const flushMicrotasks = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

describe('#18034 — chaque rejugement trace exactement une fois, même au dépassement', () => {
  afterEach(() => jest.useRealTimers());

  it('un rejugement qui ne rend pas trace une fois au délai, coupe et libère le tampon réveillé', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    const pending = deferred<TalkieVerdict>();
    let calls = 0;
    const judge = jest.fn<TalkieRelayDeps['judge']>(async (): Promise<TalkieVerdict> => {
      calls += 1;
      return calls === 1 ? { ok: true, delivery: 'waking', channel: 'push' } : pending.promise;
    });
    const t = relayForRejudge(judge);
    const talkieId = await openAndTriggerRejudge(t);

    expect(t.relay.openCount).toBe(1);
    expect(t.relay.recipientOf(talkieId)).toBe(TO);
    jest.advanceTimersByTime(REJUDGE_TIMEOUT_MS - 1);
    expect(t.rejudged()).toEqual([]);
    expect(t.relay.openCount).toBe(1);

    jest.advanceTimersByTime(1);
    expect(t.rejudged()).toEqual([{ talkieId, fromUserId: FROM, toUserId: TO, delivery: 'waking', tookMs: REJUDGE_TIMEOUT_MS, ok: false }]);
    expect(t.reports).toEqual(['Talkie rejudge timed out']);
    expect(t.relay.openCount).toBe(0);
    expect(t.relay.recipientOf(talkieId)).toBeNull();
    t.relay.dispose();
  });

  it('une voix en direct qui dépasse le délai trace aussi, une fois, avant la coupure', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    const pending = deferred<TalkieVerdict>();
    let calls = 0;
    const judge = jest.fn<TalkieRelayDeps['judge']>(async (): Promise<TalkieVerdict> => {
      calls += 1;
      return calls === 1 ? { ok: true } : pending.promise;
    });
    const t = relayForRejudge(judge);
    const talkieId = await openAndTriggerRejudge(t);

    jest.advanceTimersByTime(REJUDGE_TIMEOUT_MS);

    expect(t.rejudged()).toEqual([{ talkieId, fromUserId: FROM, toUserId: TO, delivery: 'live', tookMs: REJUDGE_TIMEOUT_MS, ok: false }]);
    expect(t.relay.openCount).toBe(0);
    t.relay.dispose();
  });

  it('une résolution tardive, après le dépassement, ne produit pas de seconde trace', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    const pending = deferred<TalkieVerdict>();
    let calls = 0;
    const judge = jest.fn<TalkieRelayDeps['judge']>(async (): Promise<TalkieVerdict> => {
      calls += 1;
      return calls === 1 ? { ok: true, delivery: 'waking', channel: 'push' } : pending.promise;
    });
    const t = relayForRejudge(judge);
    const talkieId = await openAndTriggerRejudge(t);
    jest.advanceTimersByTime(REJUDGE_TIMEOUT_MS);
    expect(t.rejudged()).toHaveLength(1);

    pending.resolve({ ok: true, delivery: 'waking', channel: 'push' });
    await flushMicrotasks();

    expect(t.rejudged()).toHaveLength(1);
    expect(t.relay.openCount).toBe(0);
    expect(t.relay.recipientOf(talkieId)).toBeNull();
    t.relay.dispose();
  });

  it('un verdict rendu juste avant le délai maintient la voix et trace une fois', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
    const pending = deferred<TalkieVerdict>();
    let calls = 0;
    const judge = jest.fn<TalkieRelayDeps['judge']>(async (): Promise<TalkieVerdict> => {
      calls += 1;
      return calls === 1 ? { ok: true, delivery: 'waking', channel: 'push' } : pending.promise;
    });
    const t = relayForRejudge(judge);
    const talkieId = await openAndTriggerRejudge(t);
    jest.advanceTimersByTime(REJUDGE_TIMEOUT_MS - 1);

    pending.resolve({ ok: true, delivery: 'waking', channel: 'push' });
    await flushMicrotasks();
    jest.advanceTimersByTime(REJUDGE_TIMEOUT_MS * 2);

    expect(t.rejudged()).toEqual([{ talkieId, fromUserId: FROM, toUserId: TO, delivery: 'waking', tookMs: 0, ok: true }]);
    expect(t.relay.openCount).toBe(1);
    expect(t.reports).toEqual([]);
    t.relay.dispose();
  });

  it('un refus au rejugement trace une fois et libère le tampon réveillé', async () => {
    let calls = 0;
    const judge = jest.fn<TalkieRelayDeps['judge']>(async (): Promise<TalkieVerdict> => {
      calls += 1;
      return calls === 1
        ? { ok: true, delivery: 'waking', channel: 'push' }
        : { ok: false, code: TALKIE_ERROR_CODES.FALLBACK_VOICE, message: 'Envoie un message vocal' };
    });
    const t = relayForRejudge(judge);
    const talkieId = await openAndTriggerRejudge(t);
    await new Promise((resolve) => setImmediate(resolve));

    expect(t.rejudged()).toEqual([{ talkieId, fromUserId: FROM, toUserId: TO, delivery: 'waking', tookMs: 0, ok: false }]);
    expect(t.relay.openCount).toBe(0);
    expect(t.relay.recipientOf(talkieId)).toBeNull();
    t.relay.dispose();
  });

  it('une exception au rejugement trace une fois, signale la panne et libère le tampon réveillé', async () => {
    let calls = 0;
    const judge = jest.fn<TalkieRelayDeps['judge']>(async (): Promise<TalkieVerdict> => {
      calls += 1;
      if (calls === 1) return { ok: true, delivery: 'waking', channel: 'push' };
      throw new Error('mongo');
    });
    const t = relayForRejudge(judge);
    const talkieId = await openAndTriggerRejudge(t);
    await new Promise((resolve) => setImmediate(resolve));

    expect(t.rejudged()).toEqual([{ talkieId, fromUserId: FROM, toUserId: TO, delivery: 'waking', tookMs: 0, ok: false }]);
    expect(t.reports).toEqual(['Talkie rejudge failed']);
    expect(t.relay.openCount).toBe(0);
    expect(t.relay.recipientOf(talkieId)).toBeNull();
    t.relay.dispose();
  });
});
