/**
 * LA LISTE SEULE NE RESSERT RIEN D'INCHANGÉ ET NE FAIT JAMAIS RECULER LE POINT (#19288).
 *
 * 1. Une liste seule (`location:share-start` sans position) retire des personnes ; ceux qui
 *    restent gardent la MÊME projection. Leur renvoyer un `location:share-changed` identique
 *    n'apprend rien de la position, mais apprend à un lecteur flouté que l'émetteur vient de
 *    toucher à sa liste. Rien ne part vers eux, sauf si ce qu'ils voient change (une échéance
 *    rapprochée, une précision baissée) — et ils restent quand même SERVIS par la nouvelle
 *    session : la fin du partage les atteint.
 * 2. Une position écrite par un autre appareil sur la NOUVELLE session, entre la prise du
 *    pointeur et l'écriture définitive de la liste seule, n'est pas remplacée par le point
 *    plus ancien de la session remplacée.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  sharedLocationSnapshotFor,
  startSharedLocation,
  stopSharedLocation,
  updateSharedLocation,
} from '../../../../services/sharedLocation/sharedLocationRelay';
import { AMI, EMETTEUR, monde, PARIS, PLUS_LOIN, PROCHE, SANG, T0 } from '../../../helpers/shared-location-relay-world';

const MINUTE = 60_000;
const iso = (ms: number): string => new Date(ms).toISOString();

const demarrer = (m: ReturnType<typeof monde>) =>
  startSharedLocation(m.deps, EMETTEUR, {
    recipients: [
      { userId: AMI, precision: 'exact' },
      { userId: PROCHE, precision: 'neighborhood' },
      { userId: SANG, precision: 'exact' },
    ],
    durationMinutes: 60,
    position: PARIS,
  });

const evenements = (m: ReturnType<typeof monde>, readerId: string) => m.vers(readerId).map((e) => e.event);
const changes = (m: ReturnType<typeof monde>, readerId: string) => m.vers(readerId).filter((e) => e.event === SERVER_EVENTS.SHARED_LOCATION_CHANGED);

describe('une liste seule ne ressert rien à qui voit la même chose', () => {
  it('retirer une personne n\'envoie rien aux restants, exact comme flouté', async () => {
    const m = monde();
    await demarrer(m);
    m.avancer(10 * MINUTE);
    m.emissions.length = 0;

    const ack = await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }, { userId: PROCHE, precision: 'neighborhood' }], durationMinutes: 60 });

    expect(ack).toMatchObject({ success: true });
    expect(evenements(m, SANG)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(m.vers(AMI)).toEqual([]);
    expect(m.vers(PROCHE)).toEqual([]);
  });

  it('les restants restent servis : l\'arrêt suivant leur porte la fin', async () => {
    const m = monde();
    await demarrer(m);
    await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }, { userId: PROCHE, precision: 'neighborhood' }], durationMinutes: 60 });
    m.emissions.length = 0;

    expect(await stopSharedLocation(m.deps, EMETTEUR)).toEqual({ success: true });

    expect(evenements(m, AMI)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(evenements(m, PROCHE)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
  });

  it('deux listes seules de suite ne renvoient toujours rien, et le rattrapage sert le même point', async () => {
    const m = monde();
    await demarrer(m);
    const avant = (await sharedLocationSnapshotFor(m.deps, PROCHE, {})).items;
    m.emissions.length = 0;

    await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }, { userId: PROCHE, precision: 'neighborhood' }], durationMinutes: 60 });
    await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: PROCHE, precision: 'neighborhood' }], durationMinutes: 60 });

    expect(m.vers(PROCHE)).toEqual([]);
    expect(evenements(m, AMI)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect((await sharedLocationSnapshotFor(m.deps, PROCHE, {})).items).toEqual(avant);
  });

  it('une échéance rapprochée part, à celui-là seul, avec la nouvelle échéance', async () => {
    const m = monde();
    await demarrer(m);
    m.emissions.length = 0;

    await startSharedLocation(m.deps, EMETTEUR, {
      recipients: [{ userId: AMI, precision: 'exact', expiresInSeconds: 600 }, { userId: PROCHE, precision: 'neighborhood' }, { userId: SANG, precision: 'exact' }],
      durationMinutes: 60,
    });

    expect(changes(m, AMI).map((e) => [e.data.latitude, e.data.expiresAt, e.data.updatedAt])).toEqual([[PARIS.latitude, iso(T0 + 10 * MINUTE), iso(T0)]]);
    expect(m.vers(PROCHE)).toEqual([]);
    expect(m.vers(SANG)).toEqual([]);
  });

  it('une précision baissée part, à la maille, sans le point exact', async () => {
    const m = monde();
    await demarrer(m);
    m.emissions.length = 0;

    await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'city' }, { userId: PROCHE, precision: 'neighborhood' }], durationMinutes: 60 });

    expect(changes(m, AMI).map((e) => e.data.precision)).toEqual(['city']);
    expect(JSON.stringify(m.vers(AMI))).not.toContain(String(PARIS.latitude));
    expect(m.vers(PROCHE)).toEqual([]);
  });
});

describe('une position écrite sur la nouvelle session pendant la liste seule ne recule pas', () => {
  it('le point posé par l\'autre appareil juste après la prise reste servi et rangé, jamais remplacé par le point plus ancien', async () => {
    const m = monde();
    await demarrer(m);
    m.avancer(MINUTE);
    let croisee = false;
    const relais = {
      ...m.deps,
      cache: new Proxy(m.deps.cache, {
        get: (target, prop) => {
          if (prop !== 'claim' || croisee) return Reflect.get(target, prop);
          return async (...args: unknown[]) => {
            croisee = true;
            const pris = await (Reflect.get(target, prop) as (...a: unknown[]) => Promise<unknown>).apply(target, args);
            expect(await updateSharedLocation(m.deps, EMETTEUR, PLUS_LOIN)).toMatchObject({ success: true });
            return pris;
          };
        },
      }),
    };
    m.emissions.length = 0;

    const ack = await startSharedLocation(relais, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60 });

    expect(croisee).toBe(true);
    expect(ack).toMatchObject({ success: true });
    expect((await sharedLocationSnapshotFor(m.deps, AMI, {})).items.map((item) => [item.latitude, item.updatedAt])).toEqual([[PLUS_LOIN.latitude, iso(T0 + MINUTE)]]);
    expect(changes(m, AMI).map((e) => e.data.latitude)).toEqual([PLUS_LOIN.latitude]);
    expect(evenements(m, SANG)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
    expect(evenements(m, PROCHE)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
  });

  it('une position écrite sur la session lue avant la prise fait relire : la liste seule garde ce point', async () => {
    const m = monde();
    await demarrer(m);
    m.avancer(MINUTE);
    m.cache.suspendreProchaineEcriture('claim');
    const listeSeule = startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }, { userId: PROCHE, precision: 'neighborhood' }], durationMinutes: 60 });
    await new Promise((resolve) => setImmediate(resolve));
    await updateSharedLocation(m.deps, EMETTEUR, PLUS_LOIN);
    m.cache.relacher();
    m.emissions.length = 0;

    expect(await listeSeule).toMatchObject({ success: true });

    expect((await sharedLocationSnapshotFor(m.deps, AMI, {})).items.map((item) => item.latitude)).toEqual([PLUS_LOIN.latitude]);
    expect(changes(m, AMI)).toEqual([]);
    expect(m.vers(PROCHE)).toEqual([]);
  });

  it('un point en vol, rangé mais pas encore émis quand la liste seule passe, finit par partir (audit B1)', async () => {
    const m = monde();
    await demarrer(m);
    m.avancer(MINUTE);
    let relacher = (): void => undefined;
    let bloque = false;
    const maj = {
      ...m.deps,
      cache: new Proxy(m.deps.cache, {
        get: (target, prop) => {
          if (prop !== 'markSeen' || bloque) return Reflect.get(target, prop);
          return async (...args: unknown[]) => {
            bloque = true;
            await new Promise<void>((resolve) => {
              relacher = resolve;
            });
            return (Reflect.get(target, prop) as (...a: unknown[]) => Promise<unknown>).apply(target, args);
          };
        },
      }),
    };
    m.emissions.length = 0;
    const enVol = updateSharedLocation(maj, EMETTEUR, PLUS_LOIN);
    await new Promise((resolve) => setImmediate(resolve));
    expect(bloque).toBe(true);

    expect(await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60 })).toMatchObject({ success: true });
    relacher();
    await enVol;

    expect((await sharedLocationSnapshotFor(m.deps, AMI, {})).items.map((item) => item.latitude)).toEqual([PLUS_LOIN.latitude]);
    expect(changes(m, AMI).map((e) => e.data.latitude)).toContain(PLUS_LOIN.latitude);
  });
});

describe('une liste seule ne tait que ceux qui ont REÇU un point de la session remplacée', () => {
  it('un lecteur noté servi par un éventail qui n\'a encore rien émis reçoit le point de la liste seule', async () => {
    const m = monde();
    await demarrer(m);
    const session = m.cache.pointeurDe(EMETTEUR);
    const livres = [...m.cache.sets.keys()].filter((key) => key.endsWith(`:delivered:${session}`));
    expect(livres).toHaveLength(1);
    m.cache.sets.delete(livres[0]);
    m.emissions.length = 0;

    await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }, { userId: PROCHE, precision: 'neighborhood' }], durationMinutes: 60 });

    expect(changes(m, AMI).map((e) => e.data.latitude)).toEqual([PARIS.latitude]);
    expect(changes(m, PROCHE)).toHaveLength(1);
  });
});
