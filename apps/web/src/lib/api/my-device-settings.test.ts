import { describe, expect, test } from 'bun:test';

import { loadBatteryEmitterSettings } from './battery';
import { loadMyCallAvailability } from './call-availability';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import { loadWellnessSettings } from './inactivity';
import { loadLocalTimeEmitterSettings } from './local-time';
import { loadMotionEmitterSettings } from './motion';
import { createMyDeviceSettingsDeps } from './my-device-settings';
import { loadPhoneCallEmitterSettings, savePhoneCallEmitterSettings } from './phone-call';
import { loadPhoneReachabilityEmitterSettings } from './phone-reachability';
import { loadSleepConsent } from './sleep';
import { loadStepsConsent } from './steps';
import { loadUnwellConsent } from './unwell';

/**
 * **L'ÉCRAN MOI LIT SES RÉGLAGES D'APPAREIL EN UNE RÉPONSE** (#26646) — dix `GET` à l'ouverture, un par panneau. Chaque
 * panneau garde sa requête, son décodeur et sa clé ; seule la façon dont l'octet arrive change.
 */

type Answer = ApiResult<unknown>;
const ok = (data: unknown): Answer => ({ ok: true, data });

const LOADERS = [
  loadBatteryEmitterSettings,
  loadPhoneReachabilityEmitterSettings,
  loadWellnessSettings,
  loadPhoneCallEmitterSettings,
  loadLocalTimeEmitterSettings,
  loadMyCallAvailability,
  loadUnwellConsent,
  loadSleepConsent,
  loadMotionEmitterSettings,
  loadStepsConsent,
] as const;

function screen(answer: (request: HttpRequest) => Answer, now: () => number = Date.now) {
  const asked: string[] = [];
  const transport = {
    request: async (request: HttpRequest) => {
      asked.push(`${request.method} ${request.path.replace('/api/v1/', '')}`);
      return answer(request);
    },
  } as unknown as HttpTransport;
  const deps = createMyDeviceSettingsDeps({ deps: { source: 'gateway', transport }, gather: async () => undefined, now });
  return { asked, deps, open: () => Promise.all(LOADERS.map((load) => load(deps))) };
}

const isAggregate = (path: string) => path.includes('/me/device/settings');
const domainsOf = (path: string) => (new URLSearchParams(path.split('?')[1]).get('domains') ?? '').split(',');

describe('dix panneaux ouverts ensemble', () => {
  test('une seule lecture, chaque panneau reçoit le bloc de son domaine', async () => {
    const { asked, deps, open } = screen(({ path }) => ok({ domains: Object.fromEntries(domainsOf(path).map((domain) => [domain, { sharingEnabled: domain !== 'battery' }])) }));
    const [battery, call] = await Promise.all([loadBatteryEmitterSettings(deps), loadPhoneCallEmitterSettings(deps), open()]);
    expect(asked).toEqual(['GET me/device/settings?domains=activity,battery,call,call-availability,motion,reachability,sleep,time-zone,unwell,wellness']);
    expect(battery).toEqual({ ok: true, data: { sharingEnabled: false } });
    expect(call).toEqual({ ok: true, data: { sharingEnabled: true } });
  });

  test('un panneau qui arrive juste après les autres trouve son bloc ; plus tard, il se relit', async () => {
    const clock = { now: 0 };
    const { asked, deps } = screen(({ path }) => (isAggregate(path) ? ok({ domains: Object.fromEntries(domainsOf(path).map((one) => [one, { sharingEnabled: true }])) }) : ok({ sharingEnabled: false })), () => clock.now);
    await Promise.all([loadBatteryEmitterSettings(deps), loadSleepConsent(deps)]);
    expect(await loadPhoneCallEmitterSettings(deps)).toEqual({ ok: true, data: { sharingEnabled: true } });
    expect(asked).toHaveLength(1);
    expect(await loadPhoneCallEmitterSettings(deps)).toEqual({ ok: true, data: { sharingEnabled: false } });
    clock.now = 60_000;
    expect(await loadPhoneReachabilityEmitterSettings(deps)).toEqual({ ok: true, data: { sharingEnabled: false } });
    expect(asked.slice(1)).toEqual(['GET me/device/call/settings', 'GET me/device/reachability/settings']);
  });

  test('un réglage que je viens de changer se relit à la passerelle, jamais dans le bloc demandé avant mon geste', async () => {
    const answer = ({ method, path }: HttpRequest): Answer => {
      if (method === 'PUT') return { ok: false, status: 0, error: 'Réseau coupé' };
      return ok(isAggregate(path) ? { domains: Object.fromEntries(domainsOf(path).map((one) => [one, { sharingEnabled: true }])) } : { sharingEnabled: false });
    };
    const { asked, deps } = screen(answer);
    await Promise.all([loadBatteryEmitterSettings(deps), loadSleepConsent(deps)]);
    await savePhoneCallEmitterSettings(deps, false);
    expect(await loadPhoneCallEmitterSettings(deps)).toEqual({ ok: true, data: { sharingEnabled: false } });
    expect(asked.slice(1)).toEqual(['PUT me/device/call/settings', 'GET me/device/call/settings']);
  });

  test('un accord que la passerelle n’a pas pu lire se demande sur sa route, jamais « coupé » par défaut', async () => {
    const { asked, open } = screen(({ path }) => (isAggregate(path) ? ok({ domains: Object.fromEntries(domainsOf(path).filter((one) => one !== 'sleep').map((one) => [one, {}])) }) : ok({})));
    await open();
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBe('GET me/device/sleep/settings');
  });

  test('une passerelle plus ancienne : les dix routes unitaires, sans retenter l’agrégat au retour sur l’onglet', async () => {
    const { asked, open } = screen(({ path }) => (isAggregate(path) ? { ok: false, status: 404, error: 'Erreur 404' } : ok({})));
    await open();
    expect(asked).toHaveLength(11);
    asked.length = 0;
    await open();
    expect(asked).toHaveLength(10);
    expect(asked.some(isAggregate)).toBe(false);
  });
});

describe('ce qui n’est pas une lecture de réglage', () => {
  test('un panneau seul lit sa route ; une écriture part telle quelle', async () => {
    const { asked, deps } = screen(() => ok({}));
    await loadBatteryEmitterSettings(deps);
    await deps.transport.request({ method: 'PUT', path: '/api/v1/me/device/battery/settings', body: { sharingEnabled: false } });
    expect(asked).toEqual(['GET me/device/battery/settings', 'PUT me/device/battery/settings']);
  });
});
