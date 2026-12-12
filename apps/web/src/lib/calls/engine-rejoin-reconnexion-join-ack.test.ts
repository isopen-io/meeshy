import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, stream, track } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * UN RACCROCHÉ PENDANT L'ACCUSÉ DE LA REJOINTE DE RECONNEXION (#23459).
 *
 * #22196 a fermé la course « raccroché avant l'accusé de `call:join` » sur les
 * TROIS chemins que `engine-hangup-before-join-ack.test.ts` énumère —
 * `joinExisting`, `joinLive`, `accept`. Il en existe un QUATRIÈME, et c'est le
 * seul qui s'exécute à CHAQUE reconnexion : le rappel de `listenCallEvents`
 * réémettait `call:join` par `request()` en direct, donc **sans
 * `joinFlights.begin`**.
 *
 * Ce que ça produit. Un raccroché pendant cet accusé prend `leaveServer` ;
 * faute de vol en cours, `abandon` rend `false` et le `call:end` part
 * IMMÉDIATEMENT. L'ordre socket ne protège pas : le gestionnaire de `call:join`
 * de la passerelle n'est pas attendu par Socket.IO, donc le `call:end` peut
 * être traité PENDANT que la jointure est suspendue sur ses `await` —
 * `resolveActiveCallParticipantDetailed` ne trouve alors aucune ligne active,
 * rend `NOT_A_PARTICIPANT`, le départ est jeté, puis la jointure crée la ligne.
 * **Un fantôme : une participation que les autres voient et qu'aucun des quatre
 * niveaux de `CallCleanupService` ne balaie, parce qu'ils terminent une SESSION
 * et jamais un PARTICIPANT.**
 *
 * Le témoin que la table de #22196 ne pouvait pas porter : ses trois chemins
 * n'ont aucun PROLOGUE, et celui-ci exige un appel déjà joint avant que la
 * reconnexion ne puisse le rejoindre.
 */

afterEach(() => resetCallTransportForTests());

const deferred = <T>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
};

const JOINED = { success: true, data: { callSession: { participants: [] }, iceServers: [] } };

/** Le premier accusé répond tout de suite (la jointure initiale) ; le second est tenu. */
const premierPuis = (tenu: Promise<unknown>) => {
  let servis = 0;
  return {
    then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
      servis += 1;
      if (servis === 1) resolve(JOINED);
      else void tenu.then(resolve, reject);
    },
  };
};

const departs = (requested: ReadonlyArray<readonly [string, unknown]>) =>
  requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END || event === CLIENT_EVENTS.CALL_LEAVE);
const jointures = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_JOIN);

const media = () => {
  const microphone = track('audio');
  const camera = track('video');
  return { microphone, camera, acquireMedia: async () => stream([microphone, camera]) };
};

/** Un appel JOINT, puis la reconnexion qui le rejoint — son accusé reste tenu. */
const reconnecte = async (tenu: Promise<unknown>) => {
  const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: premierPuis(tenu) }, acquireMedia: media().acquireMedia });
  await h.engine.join({ ...DIRECT, media: 'video', callId: 'call-7' });
  expect(h.call()).toMatchObject({ callId: 'call-7' });
  const avant = h.requested.length;
  h.binding.authenticated();
  await flush();
  expect(jointures(h.requested.slice(avant))).toHaveLength(1);
  return { h, avant };
};

describe('raccroché pendant l’accusé de la rejointe de reconnexion (#23459)', () => {
  test('aucun départ avant l’accusé, UN seul départ après', async () => {
    const accuse = deferred<unknown>();
    const { h, avant } = await reconnecte(accuse.promise);

    h.engine.hangup();
    expect(departs(h.requested.slice(avant))).toHaveLength(0);

    accuse.resolve(JOINED);
    await flush();

    expect(departs(h.requested.slice(avant))).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  test('un accusé qui PROUVE la fin n’émet aucun départ : il n’y a aucune participation à quitter', async () => {
    const accuse = deferred<unknown>();
    const { h, avant } = await reconnecte(accuse.promise);

    h.engine.hangup();
    accuse.resolve({ success: false, error: { code: 'CALL_ENDED', endReason: 'completed' } });
    await flush();

    expect(departs(h.requested.slice(avant))).toHaveLength(0);
  });

  test('un accusé PERDU après le raccroché émet quand même UN départ : la jointure a pu être admise', async () => {
    const accuse = deferred<unknown>();
    const { h, avant } = await reconnecte(accuse.promise);

    h.engine.hangup();
    /* Jugé AVANT la résolution : sans cette ligne, un départ parti TROP TÔT
       satisfait l'attendu final et le témoin ne discrimine plus rien. */
    expect(departs(h.requested.slice(avant))).toHaveLength(0);
    accuse.resolve(null);
    await flush();

    expect(departs(h.requested.slice(avant))).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-7' }]]);
  });

  /**
   * **UN REFUS DE LA REJOINTE DE RECONNEXION NE RACCROCHE PAS L'APPEL** (#23458).
   *
   * C'est le seul chemin de jointure dont un refus LAISSE l'appel vivant : le rappel de
   * `listenCallEvents` ne traite que `CALL_ENDED` et ignore tout autre code, par
   * décision — la personne EST dans l'appel, le média passe en P2P, et un accroc de
   * réauthentification ne doit pas y mettre fin.
   *
   * La dette qu'une jointure courante contracte faute de preuve (#23458) y serait donc
   * **pire que le défaut qu'elle corrige** : elle enverrait `call:end` pour un appel en
   * cours. D'où la déclaration que chaque appelant de `requestJoin` doit faire — ce
   * qu'un refus fait de l'appel LOCAL —, et ce témoin est ce qui l'oblige.
   */
  test('un refus SANS PREUVE n’émet aucun départ et laisse l’appel vivant : la personne y est encore', async () => {
    const accuse = deferred<unknown>();
    const { h, avant } = await reconnecte(accuse.promise);

    accuse.resolve({ success: false, error: { code: 'Participant not found after joining', message: 'x' } });
    await flush();

    expect(departs(h.requested.slice(avant))).toHaveLength(0);
    expect(h.call()).toMatchObject({ callId: 'call-7' });
    expect(h.call()?.phase.kind).not.toBe('ended');
  });

  test('sans raccroché, la rejointe de reconnexion n’émet aucun départ (non-régression)', async () => {
    const accuse = deferred<unknown>();
    const { h, avant } = await reconnecte(accuse.promise);

    accuse.resolve(JOINED);
    await flush();

    expect(departs(h.requested.slice(avant))).toHaveLength(0);
    expect(h.call()).toMatchObject({ callId: 'call-7' });
  });
});

/**
 * LE CLIQUET (#23459) — la propriété ne tient que si `requestJoin` reste le SEUL
 * émetteur de `call:join`. Un second site rouvrirait le fantôme sans qu'aucun témoin
 * ci-dessus ne tombe : ils jugent la rejointe de reconnexion, pas le chemin que
 * quelqu'un ajouterait demain. C'est la forme de la leçon 261 — une énumération de
 * chemins porte la seconde affirmation que personne ne vérifie, « ce sont LES chemins
 * de jointure » — et ce cliquet est ce qui la vérifie.
 */
describe('un seul site émet call:join', () => {
  test('`engine.ts` ne nomme CLIENT_EVENTS.CALL_JOIN qu’une fois, dans requestJoin', () => {
    const source = readFileSync(new URL('./engine.ts', import.meta.url), 'utf8');
    const sites = source.split('\n').filter((ligne: string) => ligne.includes('CLIENT_EVENTS.CALL_JOIN'));

    expect(sites).toHaveLength(1);
    expect(sites[0]).toContain('await request(CLIENT_EVENTS.CALL_JOIN');
  });
});
