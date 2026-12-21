import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

afterEach(() => resetCallTransportForTests());

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
};

const ackQueue = (count: number) => {
  const pending = Array.from({ length: count }, () => deferred<unknown>());
  const queue = [...pending];
  const thenable = { then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => void queue.shift()?.promise.then(resolve, reject) };
  return { thenable, pending };
};

const JOINED = { success: true, data: { callSession: { participants: [{ userId: PEER, participantId: 'p-peer', username: 'amina', displayName: 'Amina' }] }, iceServers: [] } };
const REFUSED = { success: false, error: { code: 'CALL_ENDED', message: 'ended' } };
const RATE_LIMITED = { success: false, error: { code: 'RATE_LIMIT_EXCEEDED', message: 'x' } };
/** Un refus qui ne prouve RIEN : levé APRÈS que `joinCall` a créé la participation. */
const SANS_PREUVE = { success: false, error: { code: 'Participant not found after joining', message: 'x' } };

const departures = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);

const abandonOnce = async (h: ReturnType<typeof harness>) => {
  const joined = h.engine.join({ ...DIRECT, callId: 'call-7' });
  await flush();
  h.engine.hangup();
  return { joined };
};

describe('deux jointures abandonnées du même appel (#22438)', () => {
  test('les deux accusés arrivent après le second raccroché : un seul call:end part', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = await abandonOnce(h);

    acks.pending[0]?.resolve(JOINED);
    acks.pending[1]?.resolve(JOINED);
    await Promise.all([first.joined, second.joined]);

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('le départ cédé part après le DERNIER accusé, jamais avant', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = await abandonOnce(h);

    acks.pending[0]?.resolve(JOINED);
    await first.joined;
    expect(departures(h.requested)).toHaveLength(0);

    acks.pending[1]?.resolve(JOINED);
    await second.joined;
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('une seule jointure abandonnée émet toujours son call:end', async () => {
    const ack = deferred<unknown>();
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack.promise } });
    const { joined } = await abandonOnce(h);

    ack.resolve(JOINED);
    await joined;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('une jointure abandonnée puis refusée n’émet aucun départ', async () => {
    const ack = deferred<unknown>();
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack.promise } });
    const { joined } = await abandonOnce(h);

    ack.resolve(REFUSED);
    await joined;

    expect(departures(h.requested)).toHaveLength(0);
  });

  test('une troisième jointure en cours : les deux accusés abandonnés ne la quittent pas', async () => {
    const acks = ackQueue(3);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = await abandonOnce(h);
    h.engine.dismiss();
    const third = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();

    acks.pending[0]?.resolve(JOINED);
    acks.pending[1]?.resolve(JOINED);
    await Promise.all([first.joined, second.joined]);
    expect(departures(h.requested)).toHaveLength(0);
    expect(h.call()).toMatchObject({ callId: 'call-7', phase: { kind: 'connecting' } });

    acks.pending[2]?.resolve(JOINED);
    await third;
    expect(departures(h.requested)).toHaveLength(0);
    expect(h.heartbeats()).toBe(1);
  });

  test('l’ancienne jointure admise, la récente refusée : le call:end part quand même, une fois', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = await abandonOnce(h);

    acks.pending[0]?.resolve(JOINED);
    acks.pending[1]?.resolve(RATE_LIMITED);
    await Promise.all([first.joined, second.joined]);

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('les accusés dans l’ordre inverse : le call:end attend l’accusé de la première jointure', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = await abandonOnce(h);

    acks.pending[1]?.resolve(JOINED);
    await second.joined;
    expect(departures(h.requested)).toHaveLength(0);

    acks.pending[0]?.resolve(JOINED);
    await first.joined;
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  /**
   * **DEUX REFUS NE VALENT PAS DEUX PREUVES** (#23429) — ce témoin attendait « aucun
   * départ » pour un `RATE_LIMIT_EXCEEDED` suivi d'un `CALL_ENDED`, parce que tout code
   * comptait alors comme un refus. Or la passerelle met un code à TOUTE exception de
   * `call:join`, dont une levée APRÈS la création de la participation : seule la preuve
   * que l'appel est fini (`CALL_ENDED`, `CALL_NOT_FOUND`, `CALL_NOT_ACTIVE`) permet de
   * renoncer au départ dû.
   */
  test('deux jointures abandonnées, toutes deux refusées AVEC preuve : aucun départ', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = await abandonOnce(h);

    acks.pending[0]?.resolve(REFUSED);
    acks.pending[1]?.resolve(REFUSED);
    await Promise.all([first.joined, second.joined]);

    expect(departures(h.requested)).toHaveLength(0);
  });

  /**
   * **CE TÉMOIN A CHANGÉ DE CODE, PAS DE PROPRIÉTÉ** (#23524). Il employait
   * `RATE_LIMIT_EXCEEDED` comme tenant-lieu de « refus sans preuve », et c'est ce qui
   * tenait les quatre refus de PORTE hors du jeu de preuve pendant un lot entier. Or la
   * passerelle les oppose AVANT d'avoir lu l'appel, et aucun `throw` du dépôt ne porte
   * trois d'entre eux (le quatrième n'a qu'un site, dans `endCall`) : ils ne peuvent
   * atteindre aucun `catch`, donc jamais être servis après l'écriture.
   *
   * La propriété gardée ici — **un départ dû part UNE fois, au dernier accusé** — est
   * inchangée, et s'écrit avec un code qui ne prouve vraiment rien.
   */
  test('deux jointures abandonnées dont UN refus sans preuve : le départ dû part une fois, au dernier accusé', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = await abandonOnce(h);

    acks.pending[0]?.resolve(SANS_PREUVE);
    await first.joined;
    expect(departures(h.requested)).toHaveLength(0);

    acks.pending[1]?.resolve(REFUSED);
    await second.joined;
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('deux jointures abandonnées dont un refus de PORTE : aucun départ — il prouve l’absence de ligne', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = await abandonOnce(h);

    acks.pending[0]?.resolve(RATE_LIMITED);
    await first.joined;
    acks.pending[1]?.resolve(REFUSED);
    await second.joined;

    expect(departures(h.requested)).toHaveLength(0);
  });

  test('une jointure abandonnée admise puis une rejointe qui aboutit : aucun départ, même après l’accusé tardif', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();

    acks.pending[1]?.resolve(JOINED);
    await second;
    acks.pending[0]?.resolve(JOINED);
    await first.joined;

    expect(departures(h.requested)).toHaveLength(0);
    expect(h.call()).toMatchObject({ callId: 'call-7', phase: { kind: 'connecting' } });
    expect(h.heartbeats()).toBe(1);
  });

  test('une jointure abandonnée admise puis une rejointe refusée : la participation admise est quittée', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();

    acks.pending[0]?.resolve(JOINED);
    await first.joined;
    expect(departures(h.requested)).toHaveLength(0);

    acks.pending[1]?.resolve(RATE_LIMITED);
    await second;
    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('une jointure abandonnée admise puis une rejointe sans accusé : la participation admise est quittée, une fois', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();

    acks.pending[0]?.resolve(JOINED);
    await first.joined;
    acks.pending[1]?.resolve(null);
    await second;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('une jointure abandonnée admise, puis la rejointe abandonnée à son tour et refusée : le call:end part une fois', async () => {
    const acks = ackQueue(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();

    acks.pending[0]?.resolve(JOINED);
    await first.joined;
    h.engine.hangup();
    acks.pending[1]?.resolve(RATE_LIMITED);
    await second;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('un départ déjà réglé ne repart pas au refus d’une jointure suivante du même appel', async () => {
    const acks = ackQueue(3);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = await abandonOnce(h);
    acks.pending[0]?.resolve(JOINED);
    acks.pending[1]?.resolve(JOINED);
    await Promise.all([first.joined, second.joined]);
    h.engine.dismiss();

    const third = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    acks.pending[2]?.resolve(RATE_LIMITED);
    await third;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('une rejointe aboutie puis raccrochée, puis une jointure abandonnée admise : chaque participation est quittée', async () => {
    const acks = ackQueue(3);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: acks.thenable } });
    const first = await abandonOnce(h);
    h.engine.dismiss();
    const second = h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    acks.pending[1]?.resolve(JOINED);
    await second;
    h.engine.hangup();
    h.engine.dismiss();
    const third = await abandonOnce(h);

    acks.pending[0]?.resolve(REFUSED);
    acks.pending[2]?.resolve(JOINED);
    await Promise.all([first.joined, third.joined]);

    expect(departures(h.requested)).toEqual([
      [CLIENT_EVENTS.CALL_END, { callId: 'call-7' }],
      [CLIENT_EVENTS.CALL_END, { callId: 'call-7' }],
    ]);
  });
});
