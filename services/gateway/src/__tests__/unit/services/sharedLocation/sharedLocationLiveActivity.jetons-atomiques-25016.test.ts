/**
 * LES JETONS D'ACTIVITÉ EN DIRECT D'UN LECTEUR S'ÉCRIVENT ATOMIQUEMENT, ET UN JETON MORT S'EFFACE (#25016).
 *
 * La liste `shared-location-la:{lecteur}` est SCELLÉE : aucun script ne peut l'éditer en place. Elle
 * était lue, recalculée puis réécrite sans condition par trois rédacteurs (l'enregistrement, la fin
 * d'un partage, l'arrivée). Deux rédacteurs entrelacés perdaient un jeton — son Activité ne recevait
 * jamais `end` — ou en ressuscitaient un. Chaque réécriture est désormais une COMPARAISON-ÉCRITURE
 * (elle n'aboutit que si la liste lue n'a pas bougé ; sinon on relit et on recalcule).
 *
 * Et une mise à jour qu'Apple refuse parce que le JETON est mort (`BadDeviceToken`, `Unregistered`,
 * `ExpiredToken`) efface ce jeton : il ne recevra plus rien. Un échec du fournisseur ne l'efface pas.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { startSharedLocation, stopSharedLocation, updateSharedLocation } from '../../../../services/sharedLocation/sharedLocationRelay';
import {
  pushSharedLocationArrival,
  pushSharedLocationEnd,
  readSharedLocationLiveActivityTokens,
  registerSharedLocationLiveActivityToken,
  type SharedLocationArrivalSignal,
  type SharedLocationEndPush,
  type SharedLocationEndPushDeps,
} from '../../../../services/sharedLocation/sharedLocationLiveActivity';
import { apnsFailureOutcome, liveActivityTokenIsDead } from '../../../../services/pushFailureClassification';
import { AMI, EMETTEUR, monde, PARIS, PROCHE } from '../../../helpers/shared-location-relay-world';

const MINUTE = 60_000;
const JETON_ARRIVEE = 'ab'.repeat(40);
const JETON_PARTAGE = 'cd'.repeat(40);
const JETON_PARTAGE_2 = 'ef'.repeat(40);
const EN_ROUTE = { ...PARIS, arrival: { etaSeconds: 12 * 60, remainingMeters: 2_437 } } as const;
const CLE_AMI = `shared-location-la:{${AMI}}`;
const ECRITURES = new Set<PropertyKey>(['set', 'del', 'swap']);

type Poussee = { readonly event: 'update' | 'end'; readonly token: string };
type Verdict = Awaited<ReturnType<SharedLocationEndPush['liveActivityUpdate']>>;

function pousseur(verdictDe: (token: string) => Verdict = () => undefined) {
  const poussees: Poussee[] = [];
  const push: SharedLocationEndPush = {
    silent: async () => undefined,
    liveActivityEnd: async (target) => {
      poussees.push({ event: 'end', token: target.token });
    },
    liveActivityUpdate: async (target) => {
      poussees.push({ event: 'update', token: target.token });
      return verdictDe(target.token);
    },
  };
  return { push, poussees };
}

/**
 * Le magasin du monde, dont la PROCHAINE écriture de la liste de jetons d'AMI (quelle que soit sa
 * forme : `set`, `del` ou comparaison-écriture) attend `relacher()` — la latence réseau d'un
 * rédacteur, pendant laquelle un autre passe. `atteinte` se résout quand elle est en vol.
 */
function magasinEnCourse(m: ReturnType<typeof monde>) {
  const cache = m.deps.cache;
  let armee = false;
  let relacher = (): void => undefined;
  let signalerAtteinte = (): void => undefined;
  const atteinte = new Promise<void>((resolve) => {
    signalerAtteinte = resolve;
  });
  const enCourse = new Proxy(cache, {
    get: (target, prop) => {
      const original = Reflect.get(target, prop) as unknown;
      if (!ECRITURES.has(prop) || typeof original !== 'function') return original;
      return async (...args: unknown[]) => {
        if (armee && args[0] === CLE_AMI) {
          armee = false;
          const attente = new Promise<void>((resolve) => {
            relacher = resolve;
          });
          signalerAtteinte();
          await attente;
        }
        return (original as (...a: unknown[]) => Promise<unknown>).apply(target, args);
      };
    },
  }) as typeof cache;
  return {
    cache: enCourse,
    armer: () => {
      armee = true;
    },
    atteinte,
    relacher: () => relacher(),
  };
}

const finDArrivee = (m: ReturnType<typeof monde>): SharedLocationArrivalSignal => ({
  readerId: AMI,
  emitterId: EMETTEUR,
  arrival: null,
  previous: { arrivesAt: new Date(m.deps.now() + 12 * MINUTE).toISOString(), remainingMeters: 2_400 },
  expiresAt: new Date(m.deps.now() + 60 * MINUTE).toISOString(),
  updatedAt: new Date(m.deps.now()).toISOString(),
});

const jetonsDAmi = async (m: ReturnType<typeof monde>) => (await readSharedLocationLiveActivityTokens(m.deps.cache, AMI, m.deps.now())).map((t) => [t.kind, t.token]);

async function demarre() {
  const m = monde();
  await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }, { userId: PROCHE, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
  await registerSharedLocationLiveActivityToken(m.deps, { readerId: AMI, registration: { kind: 'shared-location-arrival', subjectUserId: EMETTEUR, token: JETON_ARRIVEE } });
  return m;
}

describe('deux rédacteurs entrelacés sur la liste de jetons d\'un lecteur', () => {
  it('un enregistrement en vol pendant la clôture de l\'arrivée ne RESSUSCITE pas le jeton clos', async () => {
    const m = await demarre();
    const course = magasinEnCourse(m);
    const { push, poussees } = pousseur();

    course.armer();
    const enregistrement = registerSharedLocationLiveActivityToken({ ...m.deps, cache: course.cache }, {
      readerId: AMI,
      registration: { kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_PARTAGE },
    });
    await course.atteinte;
    await pushSharedLocationArrival({ cache: m.deps.cache, push, now: m.deps.now }, finDArrivee(m));
    course.relacher();
    await enregistrement;

    expect(poussees).toEqual([{ event: 'end', token: JETON_ARRIVEE }]);
    expect(await jetonsDAmi(m)).toEqual([['shared-location', JETON_PARTAGE]]);
  });

  it('une clôture de l\'arrivée en vol pendant un enregistrement ne PERD pas le jeton enregistré', async () => {
    const m = await demarre();
    const course = magasinEnCourse(m);
    const { push, poussees } = pousseur();

    course.armer();
    const cloture = pushSharedLocationArrival({ cache: course.cache, push, now: m.deps.now }, finDArrivee(m));
    await course.atteinte;
    await registerSharedLocationLiveActivityToken(m.deps, { readerId: AMI, registration: { kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_PARTAGE } });
    course.relacher();
    await cloture;

    expect(poussees).toEqual([{ event: 'end', token: JETON_ARRIVEE }]);
    expect(await jetonsDAmi(m)).toEqual([['shared-location', JETON_PARTAGE]]);
  });

  it('la fin d\'un partage en vol pendant un enregistrement : chaque jeton du sujet reçoit « end », aucun ne survit', async () => {
    const m = await demarre();
    const course = magasinEnCourse(m);
    const { push, poussees } = pousseur();

    course.armer();
    const fin = pushSharedLocationEnd({ cache: course.cache, push, now: m.deps.now }, { readerId: AMI, emitterId: EMETTEUR, endedAt: new Date(m.deps.now()).toISOString() });
    await course.atteinte;
    await registerSharedLocationLiveActivityToken(m.deps, { readerId: AMI, registration: { kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_PARTAGE } });
    course.relacher();
    await fin;

    expect(poussees.map((p) => p.token).sort()).toEqual([JETON_ARRIVEE, JETON_PARTAGE].sort());
    expect(await jetonsDAmi(m)).toEqual([]);
  });

  it('un magasin qui bouge à chaque relecture finit par lever : la poussée le rapporte, elle n\'écrit rien d\'aveugle', async () => {
    const m = await demarre();
    const before = await m.deps.cache.get(CLE_AMI);
    const agite = new Proxy(m.deps.cache, {
      get: (target, prop) => (prop === 'swap' ? async () => false : Reflect.get(target, prop)),
    }) as typeof m.deps.cache;
    const erreurs: unknown[] = [];
    const { push, poussees } = pousseur();
    await pushSharedLocationArrival({ cache: agite, push, now: m.deps.now, report: (e) => erreurs.push(e) }, finDArrivee(m));
    expect(erreurs).toHaveLength(1);
    expect(poussees).toEqual([]);
    expect(await m.deps.cache.get(CLE_AMI)).toBe(before);
  });
});

describe('un jeton mort s\'efface', () => {
  const brancheMort = (m: ReturnType<typeof monde>, verdictDe: (token: string) => Verdict) => {
    const { push, poussees } = pousseur(verdictDe);
    const pushDeps: SharedLocationEndPushDeps = { cache: m.deps.cache, push, now: m.deps.now };
    const enVol: Promise<void>[] = [];
    const deps = { ...m.deps, arrivalServed: (signal: SharedLocationArrivalSignal) => { enVol.push(pushSharedLocationArrival(pushDeps, signal)); } };
    return { deps, poussees, vider: () => Promise.all(enVol.splice(0)) };
  };

  it('Apple dit le jeton mort : il est effacé, les autres jetons du lecteur restent, et il ne reçoit plus rien', async () => {
    const m = await demarre();
    await registerSharedLocationLiveActivityToken(m.deps, { readerId: AMI, registration: { kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_PARTAGE } });
    const { deps, poussees, vider } = brancheMort(m, () => ({ tokenDead: true }));

    m.avancer(MINUTE);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.86, arrival: { etaSeconds: 5 * 60, remainingMeters: 900 } });
    await vider();
    expect(poussees).toEqual([{ event: 'update', token: JETON_ARRIVEE }]);
    expect(await jetonsDAmi(m)).toEqual([['shared-location', JETON_PARTAGE]]);

    m.avancer(MINUTE);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.87, arrival: { etaSeconds: 2 * 60, remainingMeters: 300 } });
    await vider();
    expect(poussees).toHaveLength(1);
  });

  it('un échec qui n\'accuse pas le jeton (fournisseur, réseau) le garde', async () => {
    const m = await demarre();
    const { deps, poussees, vider } = brancheMort(m, () => ({ tokenDead: false }));
    m.avancer(MINUTE);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.86, arrival: { etaSeconds: 5 * 60, remainingMeters: 900 } });
    await vider();
    expect(poussees).toHaveLength(1);
    expect(await jetonsDAmi(m)).toEqual([['shared-location-arrival', JETON_ARRIVEE]]);
  });

  it('seul le jeton refusé part : un second jeton d\'arrivée vivant du même lecteur reste', async () => {
    const m = await demarre();
    await registerSharedLocationLiveActivityToken(m.deps, { readerId: AMI, registration: { kind: 'shared-location-arrival', subjectUserId: EMETTEUR, token: JETON_PARTAGE_2 } });
    const { deps, vider } = brancheMort(m, (token) => ({ tokenDead: token === JETON_ARRIVEE }));
    m.avancer(MINUTE);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.86, arrival: { etaSeconds: 5 * 60, remainingMeters: 900 } });
    await vider();
    expect(await jetonsDAmi(m)).toEqual([['shared-location-arrival', JETON_PARTAGE_2]]);
  });
});

describe('ce qui dit un jeton d\'Activité mort', () => {
  const refus = (reason: string) => ({ success: false, tokenId: 'live-activity', ...apnsFailureOutcome({ response: { reason }, status: 400 }) });

  it.each([
    ['BadDeviceToken', true],
    ['Unregistered', true],
    ['ExpiredToken', true],
    ['DeviceTokenNotForTopic', false],
    ['InternalServerError', false],
    ['InvalidProviderToken', false],
    ['PayloadTooLarge', false],
    ['UneRaisonInconnue', false],
  ])('Apple répond « %s » ⇒ mort : %s', (reason, dead) => {
    expect(liveActivityTokenIsDead(refus(reason))).toBe(dead);
  });

  it('un refus de NOTRE topic (DeviceTokenNotForTopic) ne condamne pas : il frapperait tous les jetons d\'un coup', () => {
    expect(refus('DeviceTokenNotForTopic').transient).toBe(false);
    expect(liveActivityTokenIsDead(refus('DeviceTokenNotForTopic'))).toBe(false);
  });

  it.each([['Push disabled'], ['APNS production client not initialized'], ['APNS sandbox client not initialized']])(
    '« %s », sans verdict passager déclaré, n\'accuse pas le jeton',
    (error) => {
      expect(liveActivityTokenIsDead({ success: false, tokenId: 'live-activity', error })).toBe(false);
    },
  );

  it('un envoi réussi, ou un échec déclaré passager, n\'accuse jamais le jeton', () => {
    expect(liveActivityTokenIsDead({ success: true, tokenId: 'live-activity' })).toBe(false);
    expect(liveActivityTokenIsDead({ success: false, tokenId: 'live-activity', error: 'BadDeviceToken', transient: true })).toBe(false);
  });
});

describe('un enregistrement en vol pendant la fin du partage', () => {
  it('le partage s\'arrête entre la vérification et l\'écriture : le jeton du partage est retiré et l\'appareil reçoit null', async () => {
    const m = monde();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: PARIS });
    const course = magasinEnCourse(m);
    course.armer();
    const enregistrement = registerSharedLocationLiveActivityToken({ ...m.deps, cache: course.cache }, {
      readerId: AMI,
      registration: { kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_PARTAGE },
    });
    await course.atteinte;
    await stopSharedLocation(m.deps, EMETTEUR);
    course.relacher();
    expect(await enregistrement).toBeNull();
    expect(await jetonsDAmi(m)).toEqual([]);
  });
});

describe('la purge d\'un jeton mort vise l\'ENTRÉE refusée', () => {
  it('le même jeton réenregistré dans l\'autre environnement APNs pendant l\'envoi n\'est pas effacé', async () => {
    const m = await demarre();
    const push: SharedLocationEndPush = {
      silent: async () => undefined,
      liveActivityEnd: async () => undefined,
      liveActivityUpdate: async () => {
        await registerSharedLocationLiveActivityToken(m.deps, {
          readerId: AMI,
          registration: { kind: 'shared-location-arrival', subjectUserId: EMETTEUR, token: JETON_ARRIVEE, apnsEnvironment: 'development' },
        });
        return { tokenDead: true };
      },
    };
    const pushDeps: SharedLocationEndPushDeps = { cache: m.deps.cache, push, now: m.deps.now };
    const enVol: Promise<void>[] = [];
    const deps = { ...m.deps, arrivalServed: (signal: SharedLocationArrivalSignal) => { enVol.push(pushSharedLocationArrival(pushDeps, signal)); } };
    m.avancer(MINUTE);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.86, arrival: { etaSeconds: 5 * 60, remainingMeters: 900 } });
    await Promise.all(enVol);
    const tokens = await readSharedLocationLiveActivityTokens(m.deps.cache, AMI, m.deps.now());
    expect(tokens.map((t) => [t.token, t.apnsEnvironment])).toEqual([[JETON_ARRIVEE, 'development']]);
  });
});
