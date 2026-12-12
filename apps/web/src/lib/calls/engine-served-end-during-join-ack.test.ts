import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER, stream, track } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * **UNE FIN SERVIE PENDANT L'ACCUSÉ DE `call:join` N'OUBLIE PAS LE DÉPART DÛ** (#23443).
 *
 * `finish` appelait `joinFlights.clear()` : la jointure encore en attente d'accusé était
 * OUBLIÉE, et quand son accusé arrivait, `settle` la classait `abandoned` sans dette —
 * aucun `call:end` ne partait. Si la passerelle avait admis la jointure, la participation
 * restait jusqu'au ramasse-miettes du battement (~120 s) : les autres voyaient un
 * fantôme dans l'appel.
 *
 * La règle, commune avec #23429 : **une jointure en vol doit son départ, sauf si la
 * passerelle a PROUVÉ que l'appel est fini.** `CALL_ENDED` et `CALL_FORCE_LEAVE` le
 * prouvent — la passerelle a déjà fermé la participation ; `CALL_ERROR` et le départ du
 * pair en tête-à-tête ne prouvent rien de notre place dans l'appel.
 */

afterEach(() => resetCallTransportForTests());

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
};

const JOINED = { success: true, data: { callSession: { participants: [] }, iceServers: [] } };
const CALL_ID = 'call-7';

const departures = (requested: ReadonlyArray<readonly [string, unknown]>) =>
  requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);

const acquireMedia = async () => stream([track('audio'), track('video')]);

/** Une jointure d'appel en cours, suspendue sur son accusé. */
const jointureEnVol = async () => {
  const ack = deferred<unknown>();
  const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: ack.promise }, acquireMedia });
  const running = h.engine.join({ ...DIRECT, media: 'video', callId: CALL_ID });
  await flush();
  expect(h.names(h.requested)).toEqual([CLIENT_EVENTS.CALL_JOIN]);
  return { h, ack, running };
};

type Fin = { readonly nom: string; readonly servir: (h: Awaited<ReturnType<typeof jointureEnVol>>['h']) => void };

/** Les fins servies qui ne prouvent RIEN de notre participation. */
const SANS_PREUVE: readonly Fin[] = [
  {
    nom: 'une erreur servie (call:error) pendant l’attente',
    servir: (h) => h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: CALL_ID, code: 'MEDIA_FAILED', message: 'media' }),
  },
  {
    nom: 'le départ du pair en tête-à-tête pendant l’attente',
    servir: (h) => h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_LEFT, { callId: CALL_ID, userId: PEER, participantId: null }),
  },
];

/**
 * **LES FINS SERVIES QUI SEMBLENT PROUVER LA FERMETURE — ET QUI NE LA PROUVENT PAS**
 * (audit adversarial du premier jet de ce lot).
 *
 * Le premier jet exemptait ces deux-là de la dette, au motif que la passerelle y a déjà
 * fermé la participation. **C'est faux dès qu'une jointure est en vol** : on ne ferme
 * pas une ligne qui n'existe pas encore, et c'est la jointure qui la crée ensuite. Sur
 * `reason: 'removed'`, un exclu rejoignait la room et était diffusé `participant-joined`
 * à tous les pairs, sans que rien ne l'en sorte pour le reste de l'appel.
 *
 * La preuve n'est donc jamais dans l'ÉVÉNEMENT, elle est dans l'ACCUSÉ de cette
 * jointure : un accusé positif dit « admise, il y a une ligne » ; `CALL_ENDED` dit
 * « rien à quitter ». Les deux témoins ci-dessous mesurent exactement cela.
 */
const AVEC_PREUVE: readonly Fin[] = [
  {
    nom: 'l’appel terminé par la passerelle (call:ended)',
    servir: (h) => h.engine.handle(SERVER_EVENTS.CALL_ENDED, { callId: CALL_ID, endedBy: PEER, reason: 'completed', duration: 0 }),
  },
  {
    nom: 'un départ forcé par la passerelle (call:force-leave)',
    servir: (h) => h.engine.handle(SERVER_EVENTS.CALL_FORCE_LEAVE, { callId: CALL_ID, reason: 'ended' }),
  },
];

for (const fin of SANS_PREUVE)
  describe(`fin servie pendant l’accusé de call:join — ${fin.nom}`, () => {
    test('aucun départ avant l’accusé, UN seul départ après, et pas un de plus au battement', async () => {
      const { h, ack, running } = await jointureEnVol();

      fin.servir(h);
      expect(departures(h.requested)).toHaveLength(0);
      expect(h.call()?.phase ?? null).toMatchObject({ kind: 'ended' });

      ack.resolve(JOINED);
      await running;

      expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: CALL_ID }]]);
      h.advance(120_000);
      expect(departures(h.requested)).toHaveLength(1);
      expect(h.heartbeats()).toBe(0);
    });

    test('un refus qui PROUVE la fin, après cette fin servie, n’émet aucun départ', async () => {
      const { h, ack, running } = await jointureEnVol();

      fin.servir(h);
      ack.resolve({ success: false, error: { code: 'CALL_NOT_FOUND' } });
      await running;

      expect(departures(h.requested)).toHaveLength(0);
    });

    test('un refus SANS preuve, après cette fin servie, émet quand même UN départ', async () => {
      const { h, ack, running } = await jointureEnVol();

      fin.servir(h);
      ack.resolve({ success: false, error: { code: 'INTERNAL' } });
      await running;

      expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: CALL_ID }]]);
    });
  });

for (const fin of AVEC_PREUVE)
  describe(`fin servie pendant l’accusé de call:join — ${fin.nom}`, () => {
    test('un accusé POSITIF prouve une participation CRÉÉE : elle est quittée, une fois', async () => {
      const { h, ack, running } = await jointureEnVol();

      fin.servir(h);
      ack.resolve(JOINED);
      await running;

      expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: CALL_ID }]]);
      expect(h.heartbeats()).toBe(0);
    });

    test('un accusé « CALL_ENDED » prouve qu’il n’y a rien à quitter : aucun départ', async () => {
      const { h, ack, running } = await jointureEnVol();

      fin.servir(h);
      ack.resolve({ success: false, error: { code: 'CALL_ENDED', endReason: 'completed' } });
      await running;

      expect(departures(h.requested)).toHaveLength(0);
      expect(h.heartbeats()).toBe(0);
    });
  });

describe('un raccroché pendant l’accusé de call:join, face à un refus sans preuve (#23429)', () => {
  /**
   * **CE TÉMOIN A CHANGÉ DE CODE, PAS DE PROPRIÉTÉ** (#23524). Il employait
   * `RATE_LIMIT_EXCEEDED` comme tenant-lieu de « refus sans preuve » — ce qu'il n'est
   * pas : la passerelle l'oppose à la PORTE, avant d'avoir lu quoi que ce soit de
   * l'appel, et aucun `throw` du dépôt ne le porte, donc il ne peut atteindre aucun
   * `catch`. Il PROUVE l'absence de ligne depuis #23524. La propriété gardée ici — un
   * refus qui ne prouve rien doit son départ — est inchangée, et s'écrit désormais avec
   * un code qui ne prouve VRAIMENT rien : « Participant not found after joining » est
   * levé APRÈS que la participation a été créée.
   */
  test('« Participant not found after joining » après le raccroché émet UN départ : la jointure a pu être admise', async () => {
    const { h, ack, running } = await jointureEnVol();

    h.engine.hangup();
    ack.resolve({ success: false, error: { code: 'Participant not found after joining' } });
    await running;

    expect(departures(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: CALL_ID }]]);
  });

  test('« RATE_LIMIT_EXCEEDED » après le raccroché n’émet AUCUN départ : il est opposé à la porte', async () => {
    const { h, ack, running } = await jointureEnVol();

    h.engine.hangup();
    ack.resolve({ success: false, error: { code: 'RATE_LIMIT_EXCEEDED' } });
    await running;

    expect(departures(h.requested)).toHaveLength(0);
  });
});
