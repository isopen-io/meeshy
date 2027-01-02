/**
 * #17252 — l'émetteur ne croit pas parler à vide : au premier fragment en direct,
 * la présence du destinataire est vérifiée. Room vide : rien ne repart, la fin dit
 * `cut` et `joined: false` aux deux, le journal compte reçu sans relayé. Erreur de
 * présence : relais comme aujourd'hui, sans verdict. Témoins de reconnexion de
 * l'émetteur, déjà couverts par le relais.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { TalkieRelay, type TalkieRelayDeps } from '../../../../services/talkie/talkieRelay';
import type { TalkieVerdict } from '../../../../services/talkie/talkieGate';

const FROM = '507f1f77bcf86cd799439011';
const TO = '507f1f77bcf86cd799439022';
const SOCKET = 'sock-1';

type Emission = { room: string; event: string; payload: Record<string, unknown> };
type Traced = { readonly event: string; readonly fields: Readonly<Record<string, unknown>> };

/** La dépendance de présence du relais : `true` quand le destinataire a une socket dans sa room. */
type Presence = (userId: string) => Promise<boolean>;
type Overrides = Partial<TalkieRelayDeps> & { readonly recipientPresent?: Presence };

function relayWith(overrides: Overrides = {}) {
  const emissions: Emission[] = [];
  const traced: Traced[] = [];
  let clock = Date.parse('2026-11-02T10:00:00Z');
  const deps: TalkieRelayDeps & { readonly recipientPresent?: Presence } = {
    io: { to: (room: string) => ({ emit: (event: string, payload: Record<string, unknown>) => { emissions.push({ room, event, payload }); } }) } as never,
    judge: async (): Promise<TalkieVerdict> => ({ ok: true }),
    withinStartRate: async () => true,
    cutAt: async () => null,
    now: () => clock,
    report: () => undefined,
    trace: (event, fields) => { traced.push({ event, fields }); },
    ...overrides,
  };
  return { relay: new TalkieRelay(deps), emissions, traced, advance: (ms: number) => { clock += ms; } };
}

const frame = (bytes = 4000) => new Uint8Array(bytes).fill(7);

async function open(t: ReturnType<typeof relayWith>): Promise<string> {
  const ack = await t.relay.start(SOCKET, FROM, { toUserId: TO, codec: 'aac-adts' });
  if (!ack.success) throw new Error(`refus ${ack.code}`);
  return ack.data.talkieId;
}

const say = (t: ReturnType<typeof relayWith>, talkieId: string, seq: number) =>
  t.relay.chunk(SOCKET, FROM, { talkieId, seq, data: frame() });

const of = (t: ReturnType<typeof relayWith>, event: string) => t.emissions.filter((e) => e.event === event);
const tracedOf = (t: ReturnType<typeof relayWith>, event: string) => t.traced.filter((e) => e.event === event).map((e) => e.fields);

describe('#17252 — premier fragment en direct : la présence du destinataire', () => {
  it('room vide au premier fragment : rien ne repart, la fin dit cut et joined:false aux deux, le journal compte reçu sans relayé', async () => {
    const recipientPresent = jest.fn(async (): Promise<boolean> => false);
    const t = relayWith({ recipientPresent });
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    await say(t, talkieId, 1);

    expect(recipientPresent).toHaveBeenCalledTimes(1);
    expect(recipientPresent).toHaveBeenCalledWith(TO);
    expect(of(t, 'talkie:chunk')).toEqual([]);
    expect(t.relay.openCount).toBe(0);
    const ended = of(t, 'talkie:ended');
    expect(ended.map((e) => e.room).sort()).toEqual([`user:${FROM}`, `user:${TO}`].sort());
    expect(ended[0].payload).toMatchObject({ talkieId, fromUserId: FROM, toUserId: TO, reason: 'cut', joined: false });
    expect(tracedOf(t, '[TALKIE_RELAYED]')).toEqual([]);
    expect(tracedOf(t, '[TALKIE_ENDED]')).toEqual([
      expect.objectContaining({ talkieId, delivery: 'live', reason: 'cut', joined: false, relayedChunks: 0 }),
    ]);
    expect(tracedOf(t, '[TALKIE_ENDED]')[0]?.chunks).toBeGreaterThan(0);
  });

  it('room présente : le fragment repart, la session continue, un seul contrôle de présence', async () => {
    const recipientPresent = jest.fn(async (): Promise<boolean> => true);
    const t = relayWith({ recipientPresent });
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    await say(t, talkieId, 1);
    await say(t, talkieId, 2);

    expect(recipientPresent).toHaveBeenCalledTimes(1);
    expect(recipientPresent).toHaveBeenCalledWith(TO);
    expect(of(t, 'talkie:chunk').map((e) => e.payload.seq)).toEqual([0, 1, 2]);
    expect(tracedOf(t, '[TALKIE_RELAYED]')).toEqual([{ talkieId, seq: 0, afterMs: 0 }]);
    expect(t.relay.openCount).toBe(1);
    t.relay.dispose();
  });

  it('après un premier fragment relayé, la présence n’est plus vérifiée', async () => {
    let present = true;
    const recipientPresent = jest.fn(async (): Promise<boolean> => present);
    const t = relayWith({ recipientPresent });
    const talkieId = await open(t);
    await say(t, talkieId, 0);
    present = false;
    await say(t, talkieId, 1);

    expect(recipientPresent).toHaveBeenCalledTimes(1);
    expect(of(t, 'talkie:chunk').map((e) => e.payload.seq)).toEqual([0, 1]);
    expect(of(t, 'talkie:ended')).toEqual([]);
    t.relay.dispose();
  });

  it('présence en erreur : le fragment repart comme aujourd’hui, sans verdict', async () => {
    const recipientPresent = jest.fn(async (): Promise<boolean> => { throw new Error('adaptateur'); });
    const t = relayWith({ recipientPresent });
    const talkieId = await open(t);
    await say(t, talkieId, 0);

    expect(recipientPresent).toHaveBeenCalledTimes(1);
    expect(of(t, 'talkie:chunk')).toHaveLength(1);
    expect(of(t, 'talkie:ended')).toEqual([]);
    expect(t.relay.openCount).toBe(1);
    expect(tracedOf(t, '[TALKIE_RELAYED]')).toEqual([{ talkieId, seq: 0, afterMs: 0 }]);
    t.relay.end(SOCKET, FROM, { talkieId });
    expect(of(t, 'talkie:ended')[0].payload).not.toHaveProperty('joined');
  });

  it('sans dépendance de présence, le relais d’aujourd’hui : le fragment repart', async () => {
    const t = relayWith();
    const talkieId = await open(t);
    await say(t, talkieId, 0);

    expect(of(t, 'talkie:chunk')).toHaveLength(1);
    expect(of(t, 'talkie:ended')).toEqual([]);
    t.relay.dispose();
  });

  it('une voix réveillée ne consulte pas la présence au premier fragment', async () => {
    const recipientPresent = jest.fn(async (): Promise<boolean> => true);
    const t = relayWith({
      judge: async (): Promise<TalkieVerdict> => ({ ok: true, delivery: 'waking', channel: 'push' }),
      recipientPresent,
    });
    const talkieId = await open(t);
    await say(t, talkieId, 0);

    expect(recipientPresent).not.toHaveBeenCalled();
    expect(of(t, 'talkie:chunk')).toEqual([]);
    t.relay.dispose();
  });
});

describe('#17252 — témoins de reconnexion de l’émetteur', () => {
  it('socketGone pendant l’ouverture : TALKIE_UNAVAILABLE, rien ne s’ouvre', async () => {
    let resolveJudge: ((verdict: TalkieVerdict) => void) | undefined;
    const t = relayWith({
      judge: () => new Promise<TalkieVerdict>((resolve) => { resolveJudge = resolve; }),
    });
    const starting = t.relay.start(SOCKET, FROM, { toUserId: TO, codec: 'aac-adts' });
    await Promise.resolve();
    t.relay.socketGone(SOCKET);
    resolveJudge?.({ ok: true });
    const ack = await starting;

    expect(ack).toMatchObject({ success: false, code: 'TALKIE_UNAVAILABLE' });
    expect(t.relay.openCount).toBe(0);
    expect(t.emissions).toEqual([]);
  });

  it('un fragment sur une nouvelle socketId est ignoré, la session reste la mienne', async () => {
    const t = relayWith();
    const talkieId = await open(t);
    await t.relay.chunk('sock-2', FROM, { talkieId, seq: 0, data: frame() });
    await say(t, talkieId, 0);

    expect(of(t, 'talkie:chunk').map((e) => e.payload.seq)).toEqual([0]);
    expect(t.relay.openCount).toBe(1);
    t.relay.dispose();
  });
});
