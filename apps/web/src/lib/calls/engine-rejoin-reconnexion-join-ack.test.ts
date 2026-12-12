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
 * **UNE RÉAUTHENTIFICATION PENDANT L'ACCUSÉ D'UNE JOINTURE ÉTABLIT L'APPEL** (#23535).
 *
 * Le rappel de `listenCallEvents` part à CHAQUE `SERVER_EVENTS.AUTHENTICATED` — une
 * socket qui se réauthentifie sur place (rafraîchissement de jeton) autant qu'une socket
 * NEUVE après une coupure —, et sa garde (`isCallLive`, donc `phase !== 'ended'`) passe
 * en phase `connecting`. Il peut donc s'exécuter PENDANT que `joinExisting`, `joinLive`
 * ou `accept` attendent leur accusé, et son vol SUPPLANTE le leur.
 *
 * Or son code est écrit pour un appel DÉJÀ établi : sur un accusé positif il ne
 * rafraîchissait que les serveurs ICE. Et `requestJoin` rend `null` pour un vol
 * supplanté, donc l'appelant d'origine sortait sans `afterJoinAck`. Résultat mesuré :
 * **ni session adoptée, ni membres décodés, ni battement démarré**, alors que les DEUX
 * jointures ont RÉUSSI côté serveur — l'appel restait en `connecting` pour toujours.
 *
 * Et le coût ne s'arrête pas à l'écran : une ligne `CallParticipant` qui ne BAT jamais
 * sort du relevé de `getStaleHeartbeats`, donc le niveau 4 de `CallCleanupService` ne
 * peut plus juger la session — il exige autant de participants périmés que de
 * participants — et elle survit jusqu'au plafond horaire du niveau 2.
 *
 * La rejointe de reconnexion fait donc ce qu'une jointure fait : elle ADOPTE. C'est juste
 * dans les deux cas qu'elle couvre — la socket intacte, dont les deux accusés arrivent,
 * et la socket neuve, dont le premier accusé est perdu et dont la rejointe est alors la
 * SEULE à aboutir.
 */
/** Une file d'accusés servis dans l'ordre des `await` — la jointure d'origine prend le
 *  premier, la rejointe de reconnexion le second. */
const file = (nombre: number) => {
  const attentes = Array.from({ length: nombre }, () => deferred<unknown>());
  const reste = [...attentes];
  return {
    thenable: { then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => void reste.shift()?.promise.then(resolve, reject) },
    attentes,
  };
};

/** Un appel dont la jointure est EN VOL, puis la réauthentification qui ouvre son propre vol. */
const reauthentifiePendantLAccuse = async (nombre: number) => {
  const accuses = file(nombre);
  const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: accuses.thenable }, acquireMedia: media().acquireMedia });
  const premiere = h.engine.join({ ...DIRECT, media: 'video', callId: 'call-7' });
  await flush();
  expect(h.heartbeats()).toBe(0);
  h.binding.authenticated();
  await flush();
  expect(jointures(h.requested)).toHaveLength(2);
  return { h, premiere, accuses };
};

describe('une réauthentification pendant l’accusé d’une jointure (#23535)', () => {
  test('les deux accusés positifs : la session est adoptée et UN battement démarre', async () => {
    const { h, premiere, accuses } = await reauthentifiePendantLAccuse(2);

    accuses.attentes[1]?.resolve(JOINED);
    await flush();
    accuses.attentes[0]?.resolve(JOINED);
    await premiere;
    await flush();

    expect(h.heartbeats()).toBe(1);
    expect(h.call()).toMatchObject({ callId: 'call-7' });
    expect(h.call()?.phase.kind).not.toBe('ended');
    expect(departs(h.requested)).toHaveLength(0);
  });

  test('l’accusé de la jointure d’origine est PERDU : la rejointe établit l’appel à elle seule', async () => {
    const { h, premiere, accuses } = await reauthentifiePendantLAccuse(2);

    accuses.attentes[1]?.resolve(JOINED);
    await flush();
    expect(h.heartbeats()).toBe(1);

    accuses.attentes[0]?.resolve(null);
    await premiere;
    await flush();

    expect(h.heartbeats()).toBe(1);
    expect(departs(h.requested)).toHaveLength(0);
    expect(h.call()?.phase.kind).not.toBe('ended');
  });

  test('sur un appel DÉJÀ établi, une réauthentification ne double pas le battement', async () => {
    const accuses = file(2);
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: accuses.thenable }, acquireMedia: media().acquireMedia });
    const premiere = h.engine.join({ ...DIRECT, media: 'video', callId: 'call-7' });
    await flush();
    accuses.attentes[0]?.resolve(JOINED);
    await premiere;
    await flush();
    expect(h.heartbeats()).toBe(1);

    h.binding.authenticated();
    await flush();
    accuses.attentes[1]?.resolve(JOINED);
    await flush();

    expect(h.heartbeats()).toBe(1);
    expect(departs(h.requested)).toHaveLength(0);
    expect(h.call()?.phase.kind).not.toBe('ended');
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
