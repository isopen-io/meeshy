/**
 * Un changement de rôle ou d'âge déclaré éteint ou rejoue la position partagée
 * chez ceux qui ne peuvent plus la voir (#17164) : la capture avant l'écriture
 * et le rejeu après, sur toutes les paires du compte — collègues de l'équipe
 * comme liens du compte, dans les deux sens — par la loi existante, sans
 * jumelle. Un lecteur d'équipe rétrogradé reçoit la fin de chaque émetteur
 * qu'il ne peut plus voir ; une promotion ressert la dernière position ; un
 * émetteur qui devient mineur déclaré éteint chez ses lecteurs d'équipe.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  sharedLocationSnapshotFor,
  startSharedLocation,
} from '../../../../services/sharedLocation/sharedLocationRelay';
import {
  captureSharedLocationAround,
  prepareSharedLocationAround,
  refreshSharedLocationAround,
} from '../../../../services/sharedLocation/sharedLocationAround';
import { monde, PARIS } from '../../../helpers/shared-location-relay-world';
import { ADULT_BIRTH, MINOR_BIRTH } from '../../../helpers/messaging-circle-world';

const LECTEUR = '6300000000000000000000e7';
const EMETTEUR_A = '6300000000000000000000e8';
const EMETTEUR_B = '6300000000000000000000e9';
const AUTRE = '6300000000000000000000ea';
const ISOLE = '6300000000000000000000eb';

type Monde = ReturnType<typeof monde>;

const eventsTo = (m: Monde, userId: string): readonly string[] => m.vers(userId).map((e) => e.event);

const partager = (m: Monde, emitterId: string, readerId: string) =>
  startSharedLocation(m.deps, emitterId, { recipients: [{ userId: readerId, precision: 'exact' }], durationMinutes: 60, position: PARIS });

describe('rétrogradation d’un lecteur d’équipe (#17164)', () => {
  it('reçoit la fin de chaque émetteur qu’il ne peut plus voir, et d’aucun autre', async () => {
    const m = monde({ users: [{ id: LECTEUR, role: 'ADMIN' }, { id: EMETTEUR_A, role: 'ADMIN' }, { id: EMETTEUR_B, role: 'ADMIN' }, { id: AUTRE, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, LECTEUR);
    await partager(m, EMETTEUR_B, LECTEUR);
    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED, SERVER_EVENTS.SHARED_LOCATION_CHANGED]);

    const before = await captureSharedLocationAround(m.deps, LECTEUR);
    m.emissions.length = 0;
    await m.ecrireCompte(LECTEUR, { role: 'USER' });
    await refreshSharedLocationAround(m.deps, LECTEUR, before);

    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED, SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(m.vers(LECTEUR).map((e) => e.data.userId).sort()).toEqual([EMETTEUR_A, EMETTEUR_B].sort());
    expect(eventsTo(m, AUTRE)).toEqual([]);
    expect((await sharedLocationSnapshotFor(m.deps, LECTEUR, {})).items).toEqual([]);
  });

  it('reçoit la fin même sans capture préalable : la session l’avait servi', async () => {
    const m = monde({ users: [{ id: LECTEUR, role: 'ADMIN' }, { id: EMETTEUR_A, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, LECTEUR);
    m.emissions.length = 0;

    await m.ecrireCompte(LECTEUR, { role: 'USER' });
    await refreshSharedLocationAround(m.deps, LECTEUR);

    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(m.vers(LECTEUR).at(-1)?.data).toMatchObject({ userId: EMETTEUR_A });
  });

  it('un compte qui n’a jamais vu la session n’apprend rien de sa fin', async () => {
    const m = monde({ users: [{ id: LECTEUR, role: 'ADMIN' }, { id: EMETTEUR_A, role: 'ADMIN' }, { id: AUTRE, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, AUTRE);

    const before = await captureSharedLocationAround(m.deps, LECTEUR);
    m.emissions.length = 0;
    await m.ecrireCompte(LECTEUR, { role: 'USER' });
    await refreshSharedLocationAround(m.deps, LECTEUR, before);

    expect(m.emissions).toEqual([]);
  });
});

describe('rétrogradation d’un émetteur d’équipe (#17164)', () => {
  it('éteint la position chez le lecteur d’équipe qu’il ne peut plus servir', async () => {
    const m = monde({ users: [{ id: EMETTEUR_A, role: 'ADMIN' }, { id: LECTEUR, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, LECTEUR);
    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);

    const before = await captureSharedLocationAround(m.deps, EMETTEUR_A);
    m.emissions.length = 0;
    await m.ecrireCompte(EMETTEUR_A, { role: 'USER' });
    await refreshSharedLocationAround(m.deps, EMETTEUR_A, before);

    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(m.vers(LECTEUR).at(-1)?.data).toMatchObject({ userId: EMETTEUR_A });
  });

  it('un lecteur lié en Ami garde la position : le lien, pas le rôle, l’ouvre', async () => {
    const m = monde({ links: [[EMETTEUR_A, LECTEUR, 'FRIEND']], users: [{ id: EMETTEUR_A, role: 'USER' }, { id: LECTEUR, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, LECTEUR);
    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);

    const before = await captureSharedLocationAround(m.deps, LECTEUR);
    m.emissions.length = 0;
    await m.ecrireCompte(LECTEUR, { role: 'USER' });
    await refreshSharedLocationAround(m.deps, LECTEUR, before);

    expect(m.emissions).toEqual([]);
    expect((await sharedLocationSnapshotFor(m.deps, LECTEUR, {})).items.map((item) => item.userId)).toEqual([EMETTEUR_A]);
  });
});

describe('promotion (#17164)', () => {
  it('un lecteur promu voit resservir la dernière position conservée', async () => {
    const m = monde({ users: [{ id: EMETTEUR_A, role: 'ADMIN' }, { id: LECTEUR, role: 'USER' }] });
    await partager(m, EMETTEUR_A, LECTEUR);
    expect(eventsTo(m, LECTEUR)).toEqual([]);

    const before = await captureSharedLocationAround(m.deps, LECTEUR);
    await m.ecrireCompte(LECTEUR, { role: 'ADMIN' });
    await refreshSharedLocationAround(m.deps, LECTEUR, before);

    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);
    expect(m.vers(LECTEUR).at(-1)?.data).toMatchObject({ userId: EMETTEUR_A, latitude: PARIS.latitude, longitude: PARIS.longitude, precision: 'exact' });
  });

  it('un émetteur promu voit son lecteur resservi', async () => {
    const m = monde({ users: [{ id: EMETTEUR_A, role: 'USER' }, { id: LECTEUR, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, LECTEUR);
    expect(eventsTo(m, LECTEUR)).toEqual([]);

    const before = await captureSharedLocationAround(m.deps, EMETTEUR_A);
    await m.ecrireCompte(EMETTEUR_A, { role: 'ADMIN' });
    await refreshSharedLocationAround(m.deps, EMETTEUR_A, before);

    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);
    expect(m.vers(LECTEUR).at(-1)?.data).toMatchObject({ userId: EMETTEUR_A, latitude: PARIS.latitude, longitude: PARIS.longitude, precision: 'exact' });
  });

  it('une paire liée sous Ami se ressert quand le rôle ouvre l’équipe', async () => {
    const m = monde({ links: [[EMETTEUR_A, LECTEUR, 'ACQUAINTANCE']], users: [{ id: EMETTEUR_A, role: 'ADMIN' }, { id: LECTEUR, role: 'USER' }] });
    await partager(m, EMETTEUR_A, LECTEUR);
    expect(eventsTo(m, LECTEUR)).toEqual([]);

    const before = await captureSharedLocationAround(m.deps, LECTEUR);
    await m.ecrireCompte(LECTEUR, { role: 'ADMIN' });
    await refreshSharedLocationAround(m.deps, LECTEUR, before);

    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);
    expect(m.vers(LECTEUR).at(-1)?.data).toMatchObject({ userId: EMETTEUR_A });
  });
});

describe('âge déclaré (#17164)', () => {
  it('un émetteur qui devient mineur déclaré éteint chez son lecteur d’équipe', async () => {
    const m = monde({ users: [{ id: EMETTEUR_A, role: 'ADMIN' }, { id: LECTEUR, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, LECTEUR);
    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);

    const before = await captureSharedLocationAround(m.deps, EMETTEUR_A);
    m.emissions.length = 0;
    await m.ecrireCompte(EMETTEUR_A, { birthDate: MINOR_BIRTH });
    await refreshSharedLocationAround(m.deps, EMETTEUR_A, before);

    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(m.vers(LECTEUR).at(-1)?.data).toMatchObject({ userId: EMETTEUR_A });
  });

  it('un émetteur redevenu majeur voit son lecteur resservi', async () => {
    const m = monde({ users: [{ id: EMETTEUR_A, role: 'ADMIN', birthDate: MINOR_BIRTH }, { id: LECTEUR, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, LECTEUR);
    expect(eventsTo(m, LECTEUR)).toEqual([]);

    const before = await captureSharedLocationAround(m.deps, EMETTEUR_A);
    await m.ecrireCompte(EMETTEUR_A, { birthDate: ADULT_BIRTH });
    await refreshSharedLocationAround(m.deps, EMETTEUR_A, before);

    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);
    expect(m.vers(LECTEUR).at(-1)?.data).toMatchObject({ userId: EMETTEUR_A });
  });

  it('les deux sens sont relus : seul le sens émetteur mineur s’éteint', async () => {
    const m = monde({ users: [{ id: EMETTEUR_A, role: 'ADMIN' }, { id: EMETTEUR_B, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, EMETTEUR_B);
    await partager(m, EMETTEUR_B, EMETTEUR_A);
    expect(eventsTo(m, EMETTEUR_B)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);
    expect(eventsTo(m, EMETTEUR_A)).toEqual([SERVER_EVENTS.SHARED_LOCATION_CHANGED]);

    const before = await captureSharedLocationAround(m.deps, EMETTEUR_A);
    m.emissions.length = 0;
    await m.ecrireCompte(EMETTEUR_A, { birthDate: MINOR_BIRTH });
    await refreshSharedLocationAround(m.deps, EMETTEUR_A, before);

    expect(eventsTo(m, EMETTEUR_B)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(eventsTo(m, EMETTEUR_A)).toEqual([]);
    expect((await sharedLocationSnapshotFor(m.deps, EMETTEUR_A, {})).items.map((item) => item.userId)).toEqual([EMETTEUR_B]);
  });

  it('une date de naissance sans franchissement de seuil n’envoie rien', async () => {
    const m = monde({ users: [{ id: EMETTEUR_A, role: 'ADMIN' }, { id: LECTEUR, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, LECTEUR);

    const before = await captureSharedLocationAround(m.deps, EMETTEUR_A);
    m.emissions.length = 0;
    await m.ecrireCompte(EMETTEUR_A, { birthDate: new Date('1995-01-01T00:00:00.000Z') });
    await refreshSharedLocationAround(m.deps, EMETTEUR_A, before);

    expect(m.emissions).toEqual([]);
  });
});

describe('cas limites (#17164)', () => {
  it('sans partage en cours, ni capture ni rejeu n’envoient rien', async () => {
    const m = monde({ users: [{ id: EMETTEUR_A, role: 'ADMIN' }, { id: LECTEUR, role: 'ADMIN' }] });

    const before = await captureSharedLocationAround(m.deps, LECTEUR);
    await m.ecrireCompte(LECTEUR, { role: 'USER' });
    await expect(refreshSharedLocationAround(m.deps, LECTEUR, before)).resolves.toBeUndefined();
    expect(m.emissions).toEqual([]);
  });

  it('un compte sans lien ni collègue ne produit aucun envoi ni aucun échec', async () => {
    const m = monde({ users: [{ id: ISOLE, role: 'USER' }] });

    const before = await captureSharedLocationAround(m.deps, ISOLE);
    await expect(refreshSharedLocationAround(m.deps, ISOLE, before)).resolves.toBeUndefined();
    expect(m.emissions).toEqual([]);
  });

  it('un rôle réécrit identique ne ressert rien', async () => {
    const m = monde({ users: [{ id: EMETTEUR_A, role: 'ADMIN' }, { id: LECTEUR, role: 'ADMIN' }] });
    await partager(m, EMETTEUR_A, LECTEUR);

    const before = await captureSharedLocationAround(m.deps, LECTEUR);
    m.emissions.length = 0;
    await m.ecrireCompte(LECTEUR, { role: 'ADMIN' });
    await refreshSharedLocationAround(m.deps, LECTEUR, before);

    expect(m.emissions).toEqual([]);
  });
});

describe('le geste d’administration passe d’abord (#17164)', () => {
  const equipe = () => monde({ users: [{ id: LECTEUR, role: 'ADMIN' }, { id: EMETTEUR_A, role: 'ADMIN' }, { id: EMETTEUR_B, role: 'ADMIN' }, { id: AUTRE, role: 'ADMIN' }] });

  it('sans aucun partage en cours, la capture ne relit l’accès d’aucune paire', async () => {
    const m = equipe();
    const avant = m.lectures.cache;

    await captureSharedLocationAround(m.deps, LECTEUR);

    expect(m.lectures.cache).toBe(avant);
  });

  it('la capture passe au rejeu : un lecteur qui garde son accès ne reçoit rien de plus', async () => {
    const m = equipe();
    await partager(m, EMETTEUR_A, LECTEUR);
    const report = jest.fn();

    const finish = await prepareSharedLocationAround(m.deps, { userId: LECTEUR, report });
    m.emissions.length = 0;
    await m.ecrireCompte(LECTEUR, { role: 'MODERATOR' });
    await finish();

    expect(m.emissions).toEqual([]);
    expect(report).not.toHaveBeenCalled();
  });

  it('une capture en panne se rapporte, et la fin part quand même après l’écriture', async () => {
    const m = equipe();
    await partager(m, EMETTEUR_A, LECTEUR);
    m.emissions.length = 0;
    const report = jest.fn();
    let enPanne = true;
    const deps = {
      ...m.deps,
      cache: new Proxy(m.deps.cache, {
        get: (target, prop) => (prop === 'mget' && enPanne ? async () => { throw new Error('redis down'); } : Reflect.get(target, prop)),
      }),
    };

    const finish = await prepareSharedLocationAround(deps, { userId: LECTEUR, report });
    enPanne = false;
    await m.ecrireCompte(LECTEUR, { role: 'USER' });
    await finish();

    expect(report).toHaveBeenCalledTimes(1);
    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
  });

  it('un magasin figé ne retient pas l’écriture au-delà du délai, et la fin part après', async () => {
    const m = equipe();
    await partager(m, EMETTEUR_A, LECTEUR);
    m.emissions.length = 0;
    const report = jest.fn();
    let fige = true;
    const deps = {
      ...m.deps,
      cache: new Proxy(m.deps.cache, {
        get: (target, prop) => (prop === 'mget' && fige ? () => new Promise(() => undefined) : Reflect.get(target, prop)),
      }),
    };

    const finish = await prepareSharedLocationAround(deps, { userId: LECTEUR, report, budgetMs: 10 });
    fige = false;
    await m.ecrireCompte(LECTEUR, { role: 'USER' });
    await finish();

    expect(report).toHaveBeenCalledTimes(1);
    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
  });

  it('deux collègues rétrogradés ensemble ne se manquent pas', async () => {
    const m = equipe();
    await partager(m, EMETTEUR_A, LECTEUR);
    m.emissions.length = 0;
    const report = jest.fn();

    const fins = [
      await prepareSharedLocationAround(m.deps, { userId: LECTEUR, report }),
      await prepareSharedLocationAround(m.deps, { userId: EMETTEUR_A, report }),
    ];
    await m.ecrireCompte(LECTEUR, { role: 'USER' });
    await m.ecrireCompte(EMETTEUR_A, { role: 'USER' });
    for (const finish of fins) await finish();

    expect(eventsTo(m, LECTEUR)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(report).not.toHaveBeenCalled();
  });
});
