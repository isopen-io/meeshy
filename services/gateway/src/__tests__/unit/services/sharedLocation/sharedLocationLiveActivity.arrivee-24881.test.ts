/**
 * L'HEURE D'ARRIVÉE D'UN PROCHE EN ACTIVITÉ EN DIRECT (#24881 ⊂ #24709) — la moitié passerelle.
 *
 * Un lecteur EXACT qui affiche l'arrivée d'un sujet enregistre le jeton de cette Activité
 * (`kind: 'shared-location-arrival'`). À chaque relevé qui change l'arrivée qu'il reçoit, la
 * passerelle pousse `event: update` avec l'heure d'arrivée et la distance restante — ce que la
 * socket lui sert déjà, rien de plus : aucune coordonnée. L'arrivée qui disparaît (l'émetteur est
 * arrivé, ou la précision du lecteur baisse) clôt l'Activité ; la fin du partage aussi.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { liveActivityTokenRegistrationSchema } from '@meeshy/shared/types/shared-location-live-activity';
import { startSharedLocation, stopSharedLocation, updateSharedLocation } from '../../../../services/sharedLocation/sharedLocationRelay';
import {
  pushSharedLocationArrival,
  pushSharedLocationEnd,
  readSharedLocationLiveActivityTokens,
  registerSharedLocationLiveActivityToken,
  type SharedLocationArrivalSignal,
  type SharedLocationEndPush,
} from '../../../../services/sharedLocation/sharedLocationLiveActivity';
import { AMI, EMETTEUR, monde, PARIS, PROCHE, SANG, T0, TOUS } from '../../../helpers/shared-location-relay-world';

const MINUTE = 60_000;
const JETON_ARRIVEE = 'ab'.repeat(40);
const JETON_PARTAGE = 'cd'.repeat(40);
const EN_ROUTE = { ...PARIS, arrival: { etaSeconds: 12 * 60, remainingMeters: 2_437 } } as const;

type Poussee = { readonly event: 'update' | 'end'; readonly token: string; readonly state: Record<string, unknown>; readonly options?: Record<string, unknown> };

function pousseur() {
  const poussees: Poussee[] = [];
  const push: SharedLocationEndPush = {
    silent: async () => undefined,
    liveActivityEnd: async (target, state) => {
      poussees.push({ event: 'end', token: target.token, state: { ...state } });
    },
    liveActivityUpdate: async (target, state, options) => {
      poussees.push({ event: 'update', token: target.token, state: { ...state }, options: { ...options } });
      return undefined;
    },
  };
  return { push, poussees };
}

/** Le monde, le relais branché sur la poussée d'arrivée, et une attente des poussées parties. */
function branche() {
  const m = monde();
  const { push, poussees } = pousseur();
  const enVol: Promise<void>[] = [];
  const pushDeps = { cache: m.deps.cache, push, now: m.deps.now };
  const deps = { ...m.deps, arrivalServed: (signal: SharedLocationArrivalSignal) => { enVol.push(pushSharedLocationArrival(pushDeps, signal)); } };
  const vider = async (): Promise<void> => {
    await Promise.all(enVol.splice(0));
  };
  return { m, deps, pushDeps, poussees, vider };
}

const enregistrer = (m: ReturnType<typeof monde>, readerId: string, kind: 'shared-location' | 'shared-location-arrival', token: string) =>
  registerSharedLocationLiveActivityToken(m.deps, { readerId, registration: { kind, subjectUserId: EMETTEUR, token } });

const unix = (ms: number): number => Math.floor(ms / 1000);

describe('l\'enregistrement d\'un jeton d\'arrivée', () => {
  it('le corps admet la sorte « shared-location-arrival »', () => {
    expect(liveActivityTokenRegistrationSchema.safeParse({ kind: 'shared-location-arrival', subjectUserId: EMETTEUR, token: JETON_ARRIVEE }).success).toBe(true);
  });

  it('seul un lecteur servi en précision EXACTE l\'enregistre : le flouté ne reçoit jamais d\'arrivée', async () => {
    const { m, deps } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: TOUS, durationMinutes: 60, position: EN_ROUTE });
    expect(await enregistrer(m, AMI, 'shared-location-arrival', JETON_ARRIVEE)).toEqual({ expiresAt: new Date(T0 + 60 * MINUTE).toISOString() });
    expect(await enregistrer(m, PROCHE, 'shared-location-arrival', JETON_ARRIVEE)).toBeNull();
    expect(await enregistrer(m, SANG, 'shared-location-arrival', JETON_ARRIVEE)).toBeNull();
    expect(await enregistrer(m, PROCHE, 'shared-location', JETON_PARTAGE)).not.toBeNull();
  });
});

describe('la mise à jour de l\'Activité', () => {
  it('un relevé qui change l\'arrivée pousse « update » au jeton d\'arrivée seul : heure, distance, péremption — aucune coordonnée', async () => {
    const { m, deps, poussees, vider } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: TOUS, durationMinutes: 60, position: EN_ROUTE });
    await enregistrer(m, AMI, 'shared-location-arrival', JETON_ARRIVEE);
    await enregistrer(m, AMI, 'shared-location', JETON_PARTAGE);
    await vider();
    poussees.length = 0;

    m.avancer(MINUTE);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.86, arrival: { etaSeconds: 9 * 60, remainingMeters: 1_804 } });
    await vider();

    expect(poussees).toEqual([
      {
        event: 'update',
        token: JETON_ARRIVEE,
        state: { arrivesAtUnix: unix(T0 + 10 * MINUTE), remainingMeters: 1_800 },
        options: { staleAtUnix: unix(T0 + 60 * MINUTE), timestampUnix: unix(T0 + MINUTE), urgent: true },
      },
    ]);
    expect(JSON.stringify(poussees)).not.toMatch(/latitude|longitude|48\.8|2\.35|precision|radius/);
  });

  it('la même heure d\'arrivée et une distance qui bouge : une mise à jour NON urgente, au plus une par fenêtre', async () => {
    const { m, deps, poussees, vider } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
    await enregistrer(m, AMI, 'shared-location-arrival', JETON_ARRIVEE);
    await vider();
    poussees.length = 0;

    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.857, arrival: { etaSeconds: 12 * 60, remainingMeters: 2_300 } });
    await vider();
    expect(poussees).toEqual([expect.objectContaining({ event: 'update', state: { arrivesAtUnix: unix(T0 + 12 * MINUTE), remainingMeters: 2_300 }, options: expect.objectContaining({ urgent: false }) })]);

    m.avancer(5_000);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.858, arrival: { etaSeconds: 12 * 60 - 5, remainingMeters: 2_200 } });
    await vider();
    expect(poussees).toHaveLength(1);

    m.avancer(15_000);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.859, arrival: { etaSeconds: 12 * 60 - 20, remainingMeters: 2_100 } });
    await vider();
    expect(poussees.map((p) => p.state.remainingMeters)).toEqual([2_300, 2_100]);
  });

  it('une heure qui bouge d\'une seule minute n\'est pas urgente ; de deux minutes, elle l\'est et passe la fenêtre', async () => {
    const { m, deps, poussees, vider } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
    await enregistrer(m, AMI, 'shared-location-arrival', JETON_ARRIVEE);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.857, arrival: { etaSeconds: 13 * 60, remainingMeters: 2_437 } });
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.858, arrival: { etaSeconds: 15 * 60, remainingMeters: 2_437 } });
    await vider();
    expect(poussees.map((p) => [p.state.arrivesAtUnix, p.options?.urgent])).toEqual([
      [unix(T0 + 13 * MINUTE), false],
      [unix(T0 + 15 * MINUTE), true],
    ]);
  });

  it('un relevé qui ne change pas l\'arrivée servie ne pousse rien', async () => {
    const { m, deps, poussees, vider } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
    await enregistrer(m, AMI, 'shared-location-arrival', JETON_ARRIVEE);
    await vider();
    poussees.length = 0;

    await updateSharedLocation(deps, EMETTEUR, { ...EN_ROUTE, latitude: 48.8567, arrival: { etaSeconds: 12 * 60, remainingMeters: 2_441 } });
    await vider();
    expect(poussees).toEqual([]);
  });

  it('un partage sans arrivée ne lit aucun jeton et ne pousse rien', async () => {
    const { m, deps, poussees, vider } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: PARIS });
    await enregistrer(m, AMI, 'shared-location', JETON_PARTAGE);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.86 });
    await vider();
    expect(poussees).toEqual([]);
  });
});

describe('la fin de l\'Activité', () => {
  it('une baisse de précision publiée PENDANT l\'enregistrement : le jeton est retiré, l\'appareil reçoit null', async () => {
    const { m, deps } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
    const cache = m.deps.cache;
    let baisse: Promise<unknown> | null = null;
    const course = {
      ...m.deps,
      cache: new Proxy(cache, {
        get: (target, prop) =>
          prop === 'swap'
            ? async (...args: Parameters<typeof cache.swap>) => {
                if (args[0].startsWith('shared-location-la:') && baisse === null) {
                  baisse = startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'neighborhood' }], durationMinutes: 60 });
                  await baisse;
                }
                return target.swap(...args);
              }
            : Reflect.get(target, prop),
      }) as typeof cache,
    };
    const rendu = await registerSharedLocationLiveActivityToken(course, { readerId: AMI, registration: { kind: 'shared-location-arrival', subjectUserId: EMETTEUR, token: JETON_ARRIVEE } });
    expect(baisse).not.toBeNull();
    expect(rendu).toBeNull();
    expect(await readSharedLocationLiveActivityTokens(cache, AMI, m.deps.now())).toEqual([]);
  });

  it('une baisse de précision par liste seule clôt l\'Activité d\'arrivée', async () => {
    const { m, deps, poussees, vider } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
    await enregistrer(m, AMI, 'shared-location-arrival', JETON_ARRIVEE);
    await vider();
    poussees.length = 0;
    await startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'neighborhood' }], durationMinutes: 60 });
    await vider();
    expect(poussees.map((p) => [p.event, p.token])).toEqual([['end', JETON_ARRIVEE]]);
    expect(await readSharedLocationLiveActivityTokens(m.deps.cache, AMI, m.deps.now())).toEqual([]);
  });

  it('l\'arrivée qui disparaît clôt l\'Activité d\'arrivée et efface son jeton ; celle du partage reste', async () => {
    const { m, deps, poussees, vider } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
    await enregistrer(m, AMI, 'shared-location-arrival', JETON_ARRIVEE);
    await enregistrer(m, AMI, 'shared-location', JETON_PARTAGE);
    await vider();
    poussees.length = 0;

    m.avancer(MINUTE);
    await updateSharedLocation(deps, EMETTEUR, { ...PARIS, latitude: 48.86 });
    await vider();

    expect(poussees).toEqual([{ event: 'end', token: JETON_ARRIVEE, state: { endedAt: new Date(T0 + MINUTE).toISOString() } }]);
    expect((await readSharedLocationLiveActivityTokens(m.deps.cache, AMI, m.deps.now())).map((jeton) => jeton.token)).toEqual([JETON_PARTAGE]);
  });

  it('la fin du partage clôt aussi l\'Activité d\'arrivée', async () => {
    const { m, deps, pushDeps, poussees } = branche();
    await startSharedLocation(deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
    await enregistrer(m, AMI, 'shared-location-arrival', JETON_ARRIVEE);
    const fins: Promise<void>[] = [];
    await stopSharedLocation({ ...deps, ended: (end) => { fins.push(pushSharedLocationEnd(pushDeps, end)); } }, EMETTEUR);
    await Promise.all(fins);
    expect(poussees.filter((p) => p.event === 'end').map((p) => p.token)).toEqual([JETON_ARRIVEE]);
  });

  it('un jeton enregistré avant les sortes (sans « kind ») reste un jeton de partage : l\'arrivée ne le touche pas', async () => {
    const { m, pushDeps, poussees } = branche();
    await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
    await enregistrer(m, AMI, 'shared-location', JETON_PARTAGE);
    await pushSharedLocationArrival(pushDeps, { readerId: AMI, emitterId: EMETTEUR, arrival: null, previous: undefined, expiresAt: new Date(T0 + 60 * MINUTE).toISOString(), updatedAt: new Date(T0).toISOString() });
    expect(poussees).toEqual([]);
    expect(await readSharedLocationLiveActivityTokens(m.deps.cache, AMI, m.deps.now())).toHaveLength(1);
  });
});
