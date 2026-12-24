/**
 * « JUSQU'À L'ARRIVÉE » (#24706 ⊂ #14109, LOC-02) — l'heure d'arrivée et la distance restante,
 * calculées sur l'appareil de l'émetteur, voyagent avec sa position. La passerelle les range
 * SCELLÉES avec elle et ne les sert qu'au lecteur en précision EXACTE : à un lecteur flouté,
 * une heure d'arrivée qui bouge à chaque pas dirait le rythme que la maille cache, et une
 * distance restante triangulerait la position.
 *
 * @jest-environment node
 */
import { describe, it, expect, afterEach } from '@jest/globals';
import fastJson from 'fast-json-stringify';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { SHARED_LOCATION_ERROR_CODES, sharedLocationStartPayloadSchema } from '@meeshy/shared/types/shared-location';
import {
  captureSharedLocationAccess,
  ownSharedLocationFor,
  projectSharedLocation,
  refreshSharedLocationBetween,
  sharedLocationSnapshotFor,
  startSharedLocation,
  updateSharedLocation,
} from '../../../../services/sharedLocation/sharedLocationRelay';
import { readSharedLocation } from '../../../../services/sharedLocation/sharedLocationStore';
import { servedOwnSharedLocation, sharedLocationItemSchema } from '../../../../routes/relations/locations';
import { AMI, demarrer, EMETTEUR, HEURE, monde, PARIS, PROCHE, SANG, T0, TOUS } from '../../../helpers/shared-location-relay-world';

const KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';
afterEach(() => {
  process.env.SECRETS_AT_REST_KEY = KEY;
});

const EN_ROUTE = { ...PARIS, arrival: { etaSeconds: 12 * 60, remainingMeters: 2_437 } } as const;

describe('la projection — l\'arrivée à l\'exact, et à lui seul', () => {
  const state = {
    recipients: [],
    position: EN_ROUTE,
    updatedAt: new Date(T0).toISOString(),
    expiresAt: new Date(T0 + HEURE).toISOString(),
  };

  it('exacte : l\'heure d\'arrivée datée (la minute entamée compte) et la distance restante à 10 m près', () => {
    expect(projectSharedLocation(EMETTEUR, state, { precision: 'exact', circle: 'CLOSE' })).toMatchObject({
      arrival: { arrivesAt: new Date(T0 + 12 * 60_000).toISOString(), remainingMeters: 2_440 },
    });
    const enSecondes = { ...state, position: { ...PARIS, arrival: { etaSeconds: 61, remainingMeters: 4 } } };
    expect(projectSharedLocation(EMETTEUR, enSecondes, { precision: 'exact', circle: 'CLOSE' })).toMatchObject({
      arrival: { arrivesAt: new Date(T0 + 2 * 60_000).toISOString(), remainingMeters: 0 },
    });
  });

  it('quartier et ville : aucune arrivée, ni dans le champ ni à côté', () => {
    ['neighborhood', 'city'].forEach((precision) => {
      const servie = projectSharedLocation(EMETTEUR, state, { precision: precision as 'neighborhood' | 'city', circle: 'BLOOD' });
      expect(servie).not.toHaveProperty('arrival');
      expect(JSON.stringify(servie)).not.toMatch(/arriv|eta|remaining|2437|2440/i);
    });
  });

  it('sans arrivée envoyée, rien ne se fabrique', () => {
    expect(projectSharedLocation(EMETTEUR, { ...state, position: PARIS }, { precision: 'exact', circle: 'CLOSE' })).not.toHaveProperty('arrival');
  });
});

describe('le contrat — une arrivée bornée, additive', () => {
  const base = { recipients: [{ userId: AMI }], durationMinutes: 480 };

  it('une arrivée lisible est acceptée ; négative, fractionnaire, démesurée ou incomplète, refusée', () => {
    expect(sharedLocationStartPayloadSchema.safeParse({ ...base, position: EN_ROUTE }).success).toBe(true);
    [
      { etaSeconds: -1, remainingMeters: 10 },
      { etaSeconds: 1.5, remainingMeters: 10 },
      { etaSeconds: 2 * 86_400, remainingMeters: 10 },
      { etaSeconds: 60, remainingMeters: 50_000_000 },
      { etaSeconds: 60 },
      { etaSeconds: 60, remainingMeters: 10, destination: { latitude: 1, longitude: 1 } },
    ].forEach((arrival) => expect(sharedLocationStartPayloadSchema.safeParse({ ...base, position: { ...PARIS, arrival } }).success).toBe(false));
  });

  it('une mise à jour illisible est refusée et la position servie ne bouge pas', async () => {
    const m = monde();
    await demarrer(m);
    const ack = await updateSharedLocation(m.deps, EMETTEUR, { ...PARIS, arrival: { etaSeconds: -5, remainingMeters: 1 } });
    expect(ack).toMatchObject({ success: false, code: SHARED_LOCATION_ERROR_CODES.INVALID });
    expect((await sharedLocationSnapshotFor(m.deps, AMI, {})).items[0]).not.toHaveProperty('arrival');
  });

  it('mes appareils lisent que cette passerelle accepte l\'arrivée, avec ou sans partage en cours', async () => {
    const m = monde();
    expect(servedOwnSharedLocation(await ownSharedLocationFor(m.deps, EMETTEUR))).toMatchObject({ acceptsArrival: true });
  });

  it('l\'arrivée traverse le sérialiseur de `GET /relations/locations`, et rien de plus riche à côté', () => {
    const serialize = fastJson(sharedLocationItemSchema as unknown as Parameters<typeof fastJson>[0]);
    const servie = { userId: AMI, latitude: 48.8566, longitude: 2.3522, precision: 'exact', radiusMeters: 10, updatedAt: 'a', expiresAt: 'b', arrival: { arrivesAt: 'c', remainingMeters: 2440 } };
    expect(JSON.parse(serialize(servie))).toEqual(servie);
    expect(JSON.parse(serialize({ ...servie, arrival: { ...servie.arrival, etaSeconds: 720, destination: 'x' } }))).toEqual(servie);
  });
});

describe('le direct — chaque lecteur reçoit ce que sa précision lui ouvre', () => {
  it('une mise à jour en route porte l\'arrivée à l\'Ami exact ; le Proche et le Sang floutés n\'en reçoivent rien', async () => {
    const m = monde();
    await demarrer(m);
    m.emissions.length = 0;
    m.avancer(60_000);
    await updateSharedLocation(m.deps, EMETTEUR, { latitude: 48.8606, longitude: 2.3376, accuracy: 5, arrival: { etaSeconds: 600, remainingMeters: 1_800 } });

    expect(m.vers(AMI).map((e) => e.data.arrival)).toEqual([{ arrivesAt: new Date(T0 + 11 * 60_000).toISOString(), remainingMeters: 1_800 }]);
    [PROCHE, SANG].forEach((id) => m.vers(id).forEach((e) => expect(JSON.stringify(e.data)).not.toMatch(/arriv|1800/)));
  });

  it('une heure d\'arrivée qui change sur place parle à l\'exact, et au lecteur flouté pas même par un événement', async () => {
    const m = monde();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: TOUS, durationMinutes: 480, position: EN_ROUTE });
    m.emissions.length = 0;
    m.avancer(60_000);
    await updateSharedLocation(m.deps, EMETTEUR, { ...PARIS, arrival: { etaSeconds: 15 * 60, remainingMeters: 2_437 } });

    expect(m.vers(AMI)).toHaveLength(1);
    expect(m.vers(PROCHE)).toEqual([]);
    expect(m.vers(SANG)).toEqual([]);
  });

  it('une mise à jour sans arrivée l\'efface : l\'émetteur a quitté son trajet', async () => {
    const m = monde();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: TOUS, durationMinutes: 480, position: EN_ROUTE });
    m.avancer(60_000);
    await updateSharedLocation(m.deps, EMETTEUR, PARIS);

    expect((await sharedLocationSnapshotFor(m.deps, AMI, {})).items[0]).not.toHaveProperty('arrival');
  });

  it('le rattrapage sert l\'arrivée à l\'exact et à lui seul', async () => {
    const m = monde();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: TOUS, durationMinutes: 480, position: EN_ROUTE });

    expect((await sharedLocationSnapshotFor(m.deps, AMI, {})).items[0]).toMatchObject({ arrival: { remainingMeters: 2_440 } });
    expect((await sharedLocationSnapshotFor(m.deps, PROCHE, {})).items[0]).not.toHaveProperty('arrival');
    expect((await sharedLocationSnapshotFor(m.deps, SANG, {})).items[0]).not.toHaveProperty('arrival');
  });

  it('une remontée de cercle fait revenir l\'arrivée conservée, sans nouvel envoi', async () => {
    const m = monde();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: TOUS, durationMinutes: 480, position: EN_ROUTE });
    const avant = await captureSharedLocationAccess(m.deps, { userA: EMETTEUR, userB: AMI });
    await m.lier(EMETTEUR, AMI, 'ACQUAINTANCE');
    await refreshSharedLocationBetween(m.deps, { userA: EMETTEUR, userB: AMI, before: avant });
    m.emissions.length = 0;

    await m.lier(EMETTEUR, AMI, 'FRIEND');
    await refreshSharedLocationBetween(m.deps, { userA: EMETTEUR, userB: AMI });

    expect(m.vers(AMI).map((e) => [e.event, e.data.arrival])).toEqual([
      [SERVER_EVENTS.SHARED_LOCATION_CHANGED, { arrivesAt: new Date(T0 + 12 * 60_000).toISOString(), remainingMeters: 2_440 }],
    ]);
  });
});

describe('la liste seule (#19288) — retirer quelqu\'un ne rejoue rien chez ceux qui restent', () => {
  it('l\'Ami exact qui reste ne reçoit rien, même quand le partage porte une arrivée', async () => {
    const m = monde();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: TOUS, durationMinutes: 480, position: PARIS });
    await updateSharedLocation(m.deps, EMETTEUR, EN_ROUTE);
    m.avancer(10 * 60_000);
    m.emissions.length = 0;

    await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }, { userId: PROCHE, precision: 'neighborhood' }], durationMinutes: 480 });

    expect(m.vers(AMI)).toEqual([]);
    expect(m.vers(PROCHE)).toEqual([]);
    expect(m.vers(SANG).map((e) => e.event)).toEqual([SERVER_EVENTS.SHARED_LOCATION_ENDED]);
  });
});

describe('un point choisi à la main n\'a pas d\'arrivée', () => {
  it('la clé est retirée au démarrage : rien n\'est rangé, rien n\'est servi', async () => {
    const m = monde();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: TOUS, durationMinutes: 60, position: EN_ROUTE, source: 'manual' });

    expect((await readSharedLocation(m.cache, EMETTEUR, T0))?.position).not.toHaveProperty('arrival');
    expect((await sharedLocationSnapshotFor(m.deps, AMI, {})).items[0]).not.toHaveProperty('arrival');
  });
});

describe('le repos — l\'arrivée est scellée avec la position', () => {
  // Les clés et les valeurs de l'arrivée telles que le JSON les écrit : « 720 » ou « eta » seuls se trouvent
  // aussi, par hasard, dans l'identifiant et le scellé tirés au sort que le cache range à côté.
  const EN_CLAIR = /"(arrival|etaSeconds|remainingMeters)"|:(720|2437)\b/;

  it('ni l\'heure ni la distance n\'apparaissent en clair dans le cache, et elles se relisent', async () => {
    process.env.SECRETS_AT_REST_KEY = KEY;
    const m = monde();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: TOUS, durationMinutes: 480, position: EN_ROUTE });

    [...m.cache.entries.values()].forEach(({ value }) => expect(value).not.toMatch(EN_CLAIR));
    expect((await readSharedLocation(m.cache, EMETTEUR, T0))?.position.arrival).toEqual({ etaSeconds: 720, remainingMeters: 2_437 });
  });
});
