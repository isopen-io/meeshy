import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * **UN DÉPART DÛ QUI N'A PAS ÉTÉ ACQUITTÉ RESTE DÛ** (#23536).
 *
 * `settle` retire la dette de son registre AVANT que le départ ne soit émis, et
 * l'émission est un `void request(...)` que `request` avale entièrement — transport
 * absent, rejet, délai : il rend `null` dans les trois cas. Un `call:end` perdu était
 * donc **définitif** : ni file, ni réessai, ni trace.
 *
 * Et le cas où il se perd est précisément celui qui a produit la dette : une socket
 * tombée rend `NO_ACK`, donc une dette, donc un départ émis sur la socket qui vient de
 * tomber. **Le fantôme que #23458 ferme restait alors ouvert, pour la raison même qui
 * l'avait créé** — et il est de l'espèce la plus chère : une participation qui n'a jamais
 * battu sort du relevé de `getStaleHeartbeats`, donc le niveau 4 de `CallCleanupService`
 * ne peut pas juger sa session (#23535).
 *
 * La dette n'est donc tenue pour payée que lorsqu'une RÉPONSE arrive. N'importe laquelle :
 * un `success: false NOT_A_PARTICIPANT` PROUVE qu'il n'y a plus rien à quitter, exactement
 * comme un succès. Seul le SILENCE laisse la dette — c'est la même asymétrie que celle du
 * jeu de preuve : une réponse est une preuve, un silence n'en est pas une.
 */

afterEach(() => resetCallTransportForTests());

const departs = (requested: ReadonlyArray<readonly [string, unknown]>) =>
  requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
};

/** Un accusé de départ PERDU les `perdus` premières fois, acquitté ensuite. */
const departPerdu = (perdus: number) => {
  let servis = 0;
  return {
    then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
      servis += 1;
      if (servis <= perdus) reject(new Error('socket tombée'));
      else resolve({ success: true });
    },
  };
};

/** Une jointure abandonnée par un raccroché : sa dette part à l'arrivée de l'accusé. */
const detteInscrite = async (acks: Record<string, unknown>) => {
  const accuse = deferred<unknown>();
  const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: accuse.promise, ...acks } });
  const jointure = h.engine.join({ ...DIRECT, callId: 'call-7' });
  await flush();
  h.engine.hangup();
  expect(departs(h.requested)).toHaveLength(0);
  accuse.resolve({ success: true, data: { callSession: { participants: [] }, iceServers: [] } });
  await jointure;
  await flush();
  return h;
};

describe('un départ dû dont l’accusé est perdu (#23536)', () => {
  test('il est rejoué à l’authentification suivante, et UNE fois', async () => {
    const h = await detteInscrite({ [CLIENT_EVENTS.CALL_END]: departPerdu(1) });
    expect(departs(h.requested)).toHaveLength(1);

    h.binding.authenticated();
    await flush();

    expect(departs(h.requested)).toEqual([
      [CLIENT_EVENTS.CALL_END, { callId: 'call-7' }],
      [CLIENT_EVENTS.CALL_END, { callId: 'call-7' }],
    ]);
  });

  test('une fois acquitté, il ne repart plus — même après deux authentifications', async () => {
    const h = await detteInscrite({ [CLIENT_EVENTS.CALL_END]: departPerdu(1) });
    h.binding.authenticated();
    await flush();
    expect(departs(h.requested)).toHaveLength(2);

    h.binding.authenticated();
    await flush();
    h.binding.authenticated();
    await flush();

    expect(departs(h.requested)).toHaveLength(2);
  });

  /**
   * **UN REFUS EST UNE RÉPONSE.** `call:end` sur un appel qu'on ne tient plus rend
   * `NOT_A_PARTICIPANT` : cela PROUVE qu'il n'y a plus rien à quitter, donc la dette est
   * payée. Rejouer sur un refus brûlerait un jeton du seau `CALL_LEAVE` — que `call:end`
   * partage avec le vrai raccroché et dont il ne rend rien (#23404) — à chaque
   * reconnexion, pour rien.
   */
  test('un départ REFUSÉ est payé : il ne se rejoue pas', async () => {
    const h = await detteInscrite({ [CLIENT_EVENTS.CALL_END]: { success: false, error: { code: 'NOT_A_PARTICIPANT', message: 'x' } } });
    expect(departs(h.requested)).toHaveLength(1);

    h.binding.authenticated();
    await flush();

    expect(departs(h.requested)).toHaveLength(1);
  });

  test('un départ acquitté du premier coup ne se rejoue pas', async () => {
    const h = await detteInscrite({});
    expect(departs(h.requested)).toHaveLength(1);

    h.binding.authenticated();
    await flush();

    expect(departs(h.requested)).toHaveLength(1);
  });

  /**
   * **LA CARTE DES DETTES EST BORNÉE.** Une dette impayée est une anomalie de réseau, pas
   * une file de travail : la retenir sans borne échangerait un fantôme contre une fuite de
   * mémoire. Les plus ANCIENNES sont évincées — un fantôme récent est celui qu'on a encore
   * une chance de fermer, et le serveur finira par juger les autres par leur session.
   */
  test('au-delà de huit dettes, les plus anciennes sont évincées', async () => {
    const perdus = { then: (_: unknown, reject: (reason: unknown) => void) => reject(new Error('socket tombée')) };
    const accuses = Array.from({ length: 9 }, () => deferred<unknown>());
    const reste = [...accuses];
    const file = { then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => void reste.shift()?.promise.then(resolve, reject) };
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: file, [CLIENT_EVENTS.CALL_END]: perdus } });

    for (let rang = 1; rang <= 9; rang += 1) {
      const jointure = h.engine.join({ ...DIRECT, callId: `call-${rang}` });
      await flush();
      h.engine.hangup();
      accuses[rang - 1]?.resolve({ success: true, data: { callSession: { participants: [] }, iceServers: [] } });
      await jointure;
      await flush();
      h.engine.dismiss();
    }

    const emisAvant = departs(h.requested).length;
    expect(emisAvant).toBe(9);

    h.binding.authenticated();
    await flush();

    const rejoues = departs(h.requested).slice(emisAvant).map(([, charge]) => charge);
    expect(rejoues).toHaveLength(8);
    expect(rejoues).not.toContainEqual({ callId: 'call-1' });
    expect(rejoues).toContainEqual({ callId: 'call-9' });
  });

  test('deux accusés perdus de suite : le départ se rejoue à chaque authentification, jamais deux fois pour une', async () => {
    const h = await detteInscrite({ [CLIENT_EVENTS.CALL_END]: departPerdu(2) });
    expect(departs(h.requested)).toHaveLength(1);

    h.binding.authenticated();
    await flush();
    expect(departs(h.requested)).toHaveLength(2);

    h.binding.authenticated();
    await flush();
    expect(departs(h.requested)).toHaveLength(3);

    h.binding.authenticated();
    await flush();
    expect(departs(h.requested)).toHaveLength(3);
  });
});
