/**
 * #18009 — l’accusé « entendu » du premier fragment : le destinataire accuse
 * une fois, au premier fragment décodé ; sans accusé dans
 * `HEARD_DEADLINE_MS` après le premier fragment relayé, la passerelle
 * dit `talkie:unheard` à l’émetteur seul et la fin porte `heard: false`.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { TalkieRelay, type TalkieRelayDeps } from '../../../../services/talkie/talkieRelay';
import type { TalkieVerdict } from '../../../../services/talkie/talkieGate';

/** La valeur du délai partagé (2 s, épinglée par le contrat partagé) — littérale ici, pour que ce fichier échoue sur le comportement, pas sur l’import. */
const HEARD_DEADLINE_MS = 2_000;

const FROM = '507f1f77bcf86cd799439011';
const TO = '507f1f77bcf86cd799439022';
const INTRUS = '507f1f77bcf86cd799439033';
const SENDER_SOCKET = 'sock-from';
const RECIPIENT_SOCKET = 'sock-to';

type Emission = { room: string; event: string; payload: Record<string, any> };

function relayWith(overrides: Partial<TalkieRelayDeps> = {}) {
  const emissions: Emission[] = [];
  let clock = Date.parse('2026-11-02T10:00:00Z');
  const cuts = new Map<string, number>();
  const probeCalls: string[] = [];
  const deps: TalkieRelayDeps = {
    io: { to: (room: string) => ({ emit: (event: string, payload: Record<string, any>) => { emissions.push({ room, event, payload }); } }) } as never,
    judge: async (): Promise<TalkieVerdict> => ({ ok: true }),
    withinStartRate: async () => true,
    cutAt: async (from, to) => cuts.get(`${from}:${to}`) ?? null,
    now: () => clock,
    report: () => undefined,
    heardCapable: async (toUserId: string) => { probeCalls.push(toUserId); return true; },
    ...overrides,
  };
  const relay = new TalkieRelay(deps);
  return {
    relay, emissions, cuts, probeCalls,
    advance: (ms: number) => { clock += ms; },
    now: () => clock,
  };
}

type Rig = ReturnType<typeof relayWith>;
const frame = (bytes = 1000) => new Uint8Array(bytes).fill(7);
const of = (t: Rig, event: string) => t.emissions.filter((e) => e.event === event);
const say = (t: Rig, talkieId: string, seq: number) => t.relay.chunk(SENDER_SOCKET, FROM, { talkieId, seq, data: frame() });

async function open(t: Rig, socket = SENDER_SOCKET) {
  const ack = await t.relay.start(socket, FROM, { toUserId: TO, codec: 'aac-adts' });
  if (!ack.success) throw new Error(`refus ${ack.code}`);
  return ack.data.talkieId;
}

afterEach(() => jest.useRealTimers());

describe('#18009 — accusé avant le délai : aucun « non reçu »', () => {
  it('un accusé du destinataire avant le délai annule tout : pas de talkie:unheard, pas de heard: false à la fin', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);

    expect(t.relay.heard(TO, { talkieId })).toBe('heard');
    jest.advanceTimersByTime(HEARD_DEADLINE_MS + 1);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });

    expect(of(t, 'talkie:unheard')).toEqual([]);
    expect(of(t, 'talkie:ended')[0].payload).not.toHaveProperty('heard');
    t.relay.dispose();
  });

  it('la capacité est sondée une fois, à l’ouverture, et jamais par fragment', async () => {
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    await say(t, talkieId, 1);

    expect(t.probeCalls).toEqual([TO]);
    t.relay.dispose();
  });

  it('un accusé doublon reste « heard », sans second effet ni erreur', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);

    expect(t.relay.heard(TO, { talkieId })).toBe('heard');
    expect(t.relay.heard(TO, { talkieId })).toBe('heard');
    jest.advanceTimersByTime(HEARD_DEADLINE_MS + 1);

    expect(of(t, 'talkie:unheard')).toEqual([]);
    t.relay.dispose();
  });
});

describe('#18009 — délai dépassé : unheard à l’émetteur seul, la session continue', () => {
  it('sans accusé dans le délai : talkie:unheard à l’émetteur seul, la voix continue, la fin porte heard: false', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);

    expect(of(t, 'talkie:unheard')).toEqual([]);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS);
    const unheard = of(t, 'talkie:unheard');
    expect(unheard.map((e) => e.room)).toEqual([`user:${FROM}`]);
    expect(unheard[0].payload).toMatchObject({ talkieId });

    await say(t, talkieId, 1);
    expect(of(t, 'talkie:chunk').map((e) => e.payload.seq)).toEqual([0, 1]);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });
    expect(of(t, 'talkie:ended')[0].payload).toMatchObject({ talkieId, heard: false });
    t.relay.dispose();
  });

  it('un accusé tardif (après le délai, avant la fin) repasse à entendu : la copie est annulée', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS);
    expect(of(t, 'talkie:unheard')).toHaveLength(1);

    expect(t.relay.heard(TO, { talkieId })).toBe('heard');
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });
    expect(of(t, 'talkie:ended')[0].payload).not.toHaveProperty('heard');
    t.relay.dispose();
  });

  it('socket morte entre annonce et premier fragment : pas d’accusé, le délai déclenche unheard puis heard: false', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS);

    expect(of(t, 'talkie:unheard').map((e) => [e.room, e.payload.talkieId])).toEqual([[`user:${FROM}`, talkieId]]);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });
    expect(of(t, 'talkie:ended')[0].payload).toMatchObject({ heard: false });
    t.relay.dispose();
  });

  it('sans premier fragment relayé, aucun délai ne démarre', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    await open(t);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS * 5);

    expect(of(t, 'talkie:unheard')).toEqual([]);
    t.relay.dispose();
  });

  it('la fin avant le délai désarme la minuterie : aucun unheard après coup', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });
    jest.advanceTimersByTime(HEARD_DEADLINE_MS * 2);

    expect(of(t, 'talkie:unheard')).toEqual([]);
    t.relay.dispose();
  });
});

describe('#18009 — ancien client : jamais traité comme une socket morte', () => {
  it('destinataire incapable : aucune minuterie, aucun unheard, aucun heard à la fin', async () => {
    jest.useFakeTimers();
    const t = relayWith({ heardCapable: async () => false });
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS * 2);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });

    expect(of(t, 'talkie:unheard')).toEqual([]);
    expect(of(t, 'talkie:ended')[0].payload).not.toHaveProperty('heard');
    t.relay.dispose();
  });

  it('sondage de capacité absent : comportement d’avant, inchangé', async () => {
    jest.useFakeTimers();
    const t = relayWith({ heardCapable: undefined });
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS * 2);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });

    expect(of(t, 'talkie:unheard')).toEqual([]);
    expect(of(t, 'talkie:ended')[0].payload).not.toHaveProperty('heard');
    t.relay.dispose();
  });

  it('sondage de capacité en panne : fail-closed, comme un destinataire incapable', async () => {
    jest.useFakeTimers();
    const t = relayWith({ heardCapable: async () => { throw new Error('fetchSockets'); } });
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS * 2);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });

    expect(of(t, 'talkie:unheard')).toEqual([]);
    expect(of(t, 'talkie:ended')[0].payload).not.toHaveProperty('heard');
    t.relay.dispose();
  });
});

describe('#18009 — falsification et formes', () => {
  it('un tiers, ou l’émetteur lui-même, ne peut pas accuser : le délai court quand même', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);

    expect(t.relay.heard(INTRUS, { talkieId })).toBe('refused');
    expect(t.relay.heard(FROM, { talkieId })).toBe('refused');
    jest.advanceTimersByTime(HEARD_DEADLINE_MS);

    expect(of(t, 'talkie:unheard')).toHaveLength(1);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });
    expect(of(t, 'talkie:ended')[0].payload).toMatchObject({ heard: false });
    t.relay.dispose();
  });

  it.each([
    ['pas-un-id', { talkieId: 'pas-un-id' }],
    ['vide', {}],
    ['nombre', { talkieId: 42 }],
    ['null', null],
  ])('une forme invalide (%s) est refusée silencieusement, sans état changé', async (_cas, payload) => {
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);

    expect(t.relay.heard(TO, payload)).toBe('refused');
    expect(t.relay.openCount).toBe(1);
    expect(of(t, 'talkie:unheard')).toEqual([]);
    t.relay.dispose();
  });

  it('un talkieId inconnu est « unknown » : rien ne part', async () => {
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);

    expect(t.relay.heard(TO, { talkieId: 'b'.repeat(24) })).toBe('unknown');
    expect(t.emissions.filter((e) => e.event !== 'talkie:incoming' && e.event !== 'talkie:chunk')).toEqual([]);
    t.relay.dispose();
  });

  it('un accusé après la fin est ignoré : aucune seconde fin, aucun unheard', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });
    const endedCount = of(t, 'talkie:ended').length;

    expect(t.relay.heard(TO, { talkieId })).toBe('unknown');
    jest.advanceTimersByTime(HEARD_DEADLINE_MS * 2);

    expect(of(t, 'talkie:ended')).toHaveLength(endedCount);
    expect(of(t, 'talkie:unheard')).toEqual([]);
    t.relay.dispose();
  });
});

describe('#18009 — l’émetteur qui se reconnecte', () => {
  it('la session reste liée à sa socket d’origine : ni accusé fantôme, ni second délai', async () => {
    jest.useFakeTimers();
    const t = relayWith();
    const first = await open(t);
    await say(t, first, 0);
    t.relay.socketGone(SENDER_SOCKET);

    expect(t.relay.heard(TO, { talkieId: first })).toBe('unknown');
    const second = await open(t, 'sock-from-2');
    await say(t, second, 0);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS);

    expect(of(t, 'talkie:unheard').map((e) => e.payload.talkieId)).toEqual([second]);
    t.relay.dispose();
  });
});

describe('#18009 — waking : le délai ne démarre qu’au premier fragment réellement émis à un join', () => {
  const wakingRig = () => relayWith({ judge: async (): Promise<TalkieVerdict> => ({ ok: true, delivery: 'waking', channel: 'push' }) });

  it('sans join, les fragments gardés ne comptent pas : aucun délai, joined inchangé', async () => {
    jest.useFakeTimers();
    const t = wakingRig();
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    await say(t, talkieId, 1);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS * 5);

    expect(of(t, 'talkie:unheard')).toEqual([]);
    expect(await t.relay.join(RECIPIENT_SOCKET, TO, { talkieId })).toBe('joined');
    expect(t.relay.heard(TO, { talkieId })).toBe('heard');
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });
    expect(of(t, 'talkie:ended').find((e) => e.room === `user:${FROM}`)?.payload).toMatchObject({ joined: true });
    expect(of(t, 'talkie:ended').find((e) => e.room === `user:${FROM}`)?.payload).not.toHaveProperty('heard');
    t.relay.dispose();
  });

  it('au join, le premier fragment émis arme le délai : sans accusé, unheard puis heard: false', async () => {
    jest.useFakeTimers();
    const t = wakingRig();
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    expect(await t.relay.join(RECIPIENT_SOCKET, TO, { talkieId })).toBe('joined');

    jest.advanceTimersByTime(HEARD_DEADLINE_MS);
    expect(of(t, 'talkie:unheard').map((e) => [e.room, e.payload.talkieId])).toEqual([[`user:${FROM}`, talkieId]]);
    t.relay.end(SENDER_SOCKET, FROM, { talkieId });
    expect(of(t, 'talkie:ended').find((e) => e.room === `user:${FROM}`)?.payload).toMatchObject({ heard: false });
    t.relay.dispose();
  });

  it('join sans fragment gardé : le délai attend le premier fragment du direct', async () => {
    jest.useFakeTimers();
    const t = wakingRig();
    const talkieId = await open(t);
    expect(await t.relay.join(RECIPIENT_SOCKET, TO, { talkieId })).toBe('joined');
    jest.advanceTimersByTime(HEARD_DEADLINE_MS * 2);
    expect(of(t, 'talkie:unheard')).toEqual([]);

    await say(t, talkieId, 0);
    jest.advanceTimersByTime(HEARD_DEADLINE_MS);
    expect(of(t, 'talkie:unheard')).toHaveLength(1);
    t.relay.dispose();
  });
});
