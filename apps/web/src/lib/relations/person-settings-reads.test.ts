import { describe, expect, test } from 'bun:test';

import { loadBatteryPersonSettings, saveBatteryPersonSettings } from '@/lib/api/battery';
import { loadCallAvailabilityPersonSettings } from '@/lib/api/call-availability';
import { loadFallPersonSettings, saveFallPersonSettings } from '@/lib/api/fall';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadInactivityPersonSettings } from '@/lib/api/inactivity';
import { loadMotionPersonSettings } from '@/lib/api/motion';
import { loadPhoneCallPersonSettings } from '@/lib/api/phone-call';
import { loadPhoneReachabilityPersonSettings } from '@/lib/api/phone-reachability';
import { loadSleepPersonSettings } from '@/lib/api/sleep';
import { loadStepsPersonSettings } from '@/lib/api/steps';
import { loadUnwellPersonSettings } from '@/lib/api/unwell';
import { PERSON_BLOCKS, PERSON_SETTINGS, personBlockAt, personSettingsAnswer, SANG, type PersonBlocks } from '@/test-support/relation-person-settings-answer';

import { loadReceptionSettings, setPersonSetting } from './person-settings';
import { createPersonSettingsDeps, personSettingsDepsOf } from './person-settings-reads';

/**
 * **LA FICHE D'UNE PERSONNE LIT MES RÉGLAGES POUR ELLE EN UNE RÉPONSE** (#26646) — onze `GET` à l'ouverture de la fiche
 * d'un Sang, un par rangée. Chaque rangée garde sa route, son décodeur et sa clé ; seule la façon dont l'octet arrive
 * change.
 */

type Answer = ApiResult<unknown>;
type Deps = Parameters<typeof loadReceptionSettings>[0];
const ok = (data: unknown): Answer => ({ ok: true, data });

const ROWS: Readonly<Record<keyof PersonBlocks | 'person', (deps: Deps, userId: string) => Promise<Answer>>> = {
  person: loadReceptionSettings,
  activity: loadStepsPersonSettings,
  battery: loadBatteryPersonSettings,
  'call-availability': loadCallAvailabilityPersonSettings,
  fall: loadFallPersonSettings,
  inactivity: loadInactivityPersonSettings,
  motion: loadMotionPersonSettings,
  'phone-call': loadPhoneCallPersonSettings,
  'phone-reachability': loadPhoneReachabilityPersonSettings,
  sleep: loadSleepPersonSettings,
  unwell: loadUnwellPersonSettings,
};
const DOMAINS = Object.keys(PERSON_BLOCKS) as readonly (keyof PersonBlocks)[];

const grouped = (path: string): boolean => path.includes('?include=');
const unit = (path: string): Answer => ok(path.endsWith(`${SANG}/settings`) ? PERSON_SETTINGS : personBlockAt(path));
/** La passerelle du 24 décembre ignore `include` : 200, la réponse d'avant, sans `domains`. */
const older = ({ path }: HttpRequest): Answer => (grouped(path) ? ok(PERSON_SETTINGS) : unit(path));
const current = ({ path }: HttpRequest): Answer => (grouped(path) ? ok(personSettingsAnswer(path)) : unit(path));

function sheet(answer: (request: HttpRequest) => Answer, identity?: () => string | null) {
  const asked: string[] = [];
  const transport = {
    request: async (request: HttpRequest) => {
      asked.push(`${request.method} ${request.path.replace('/api/v1/relations/', '').replace(SANG, 'sang')}`);
      return answer(request);
    },
    ...(identity === undefined ? {} : { identity }),
  } as unknown as HttpTransport;
  const deps = createPersonSettingsDeps({ deps: { source: 'gateway', transport }, gather: async () => undefined });
  const open = async (names: readonly (keyof typeof ROWS)[] = ['person', ...DOMAINS]) =>
    Object.fromEntries(await Promise.all(names.map(async (name) => [name, await ROWS[name](deps, SANG)] as const)));
  return { asked, deps, open };
}

/** Ce que les onze rangées lisaient, chacune par sa route : la référence. */
const apart = async () => {
  const direct: Deps = { source: 'gateway', transport: { request: async ({ path }: HttpRequest) => unit(path) } as unknown as HttpTransport };
  return Object.fromEntries(await Promise.all(Object.entries(ROWS).map(async ([name, load]) => [name, await load(direct, SANG)] as const)));
};

describe('les rangées d’une fiche ouvertes ensemble', () => {
  test('une seule lecture, chaque rangée reçoit ce que sa route lui aurait servi', async () => {
    const { asked, open } = sheet(current);
    const read = await open();
    expect(asked).toEqual(['GET sang/settings?include=activity,battery,call-availability,fall,inactivity,motion,phone-call,phone-reachability,sleep,unwell']);
    expect(read).toEqual(await apart());
    expect(read['fall']).toEqual(ok({ shared: true }));
    expect(read['sleep']).toEqual(ok({ shared: false }));
  });

  test('n’emporte que ce que la fiche demande', async () => {
    const { asked, open } = sheet(current);
    await open(['sleep', 'battery']);
    await open(['person', 'battery']);
    expect(asked).toEqual(['GET sang/settings?include=battery,sleep', 'GET sang/settings?include=battery']);
  });

  test('une rangée seule lit sa route, et rien n’est gardé pour la suivante', async () => {
    const { asked, open } = sheet(current);
    await open(['battery']);
    await open(['battery']);
    await open(['person']);
    expect(asked).toEqual(['GET sang/battery/settings', 'GET sang/battery/settings', 'GET sang/settings']);
  });

  test('deux fiches ouvertes au même instant : une lecture chacune, jamais les réglages de l’une pour l’autre', async () => {
    const other = '507f1f77bcf86cd799439033';
    const { asked, deps } = sheet(({ path }) => ok({ ...PERSON_SETTINGS, domains: { sleep: { shared: path.includes(other) }, fall: { shared: path.includes(other) } } }));
    const [mine, , theirs] = await Promise.all([loadFallPersonSettings(deps, SANG), loadSleepPersonSettings(deps, SANG), loadFallPersonSettings(deps, other), loadSleepPersonSettings(deps, other)]);
    expect(asked).toEqual(['GET sang/settings?include=fall,sleep', `GET ${other}/settings?include=fall,sleep`]);
    expect([mine, theirs]).toEqual([ok({ shared: false }), ok({ shared: true })]);
  });

  test('un compte quitté pendant l’attente ne demande rien sous le compte suivant', async () => {
    let account = 'moi';
    const { asked, deps } = sheet(current, () => account);
    void loadFallPersonSettings(deps, SANG);
    void loadSleepPersonSettings(deps, SANG);
    account = 'quelqu’un d’autre';
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(asked).toEqual([]);
  });

  test('… et le compte suivant, qui ouvre la même fiche à ce moment-là, reçoit la sienne', async () => {
    let account = 'moi';
    const { asked, deps } = sheet(current, () => account);
    void loadFallPersonSettings(deps, SANG);
    void loadSleepPersonSettings(deps, SANG);
    account = 'quelqu’un d’autre';
    const theirs = Promise.all([loadFallPersonSettings(deps, SANG), loadSleepPersonSettings(deps, SANG)]);
    const read = await Promise.race([theirs, new Promise<null>((resolve) => setTimeout(() => resolve(null), 200))]);
    expect(read).toEqual([ok({ shared: true }), ok({ shared: false })]);
    expect(asked).toEqual(['GET sang/settings?include=fall,sleep']);
  });
});

describe('ce que la passerelle ne sert pas', () => {
  test('une passerelle plus ancienne répond 200 sans blocs : ses réglages de base servent, chaque domaine lit sa route', async () => {
    const { asked, open } = sheet(older);
    expect(await open()).toEqual(await apart());
    expect(asked.filter(grouped)).toHaveLength(1);
    expect(asked.slice(1).sort()).toEqual(DOMAINS.map((domain) => `GET sang/${domain}/settings`).sort());
  });

  test('… et l’agrégat n’est plus tenté pour les fiches suivantes', async () => {
    const { asked, open } = sheet(older);
    await open();
    asked.length = 0;
    expect(await open()).toEqual(await apart());
    expect(asked).toHaveLength(11);
    expect(asked.some(grouped)).toBe(false);
  });

  for (const missing of DOMAINS) {
    test(`le bloc « ${missing} » absent se relit sur sa route, et elle seule`, async () => {
      const { [missing]: _absent, ...served } = PERSON_BLOCKS;
      const { asked, open } = sheet(({ path }) => (grouped(path) ? ok(personSettingsAnswer(path, served)) : unit(path)));
      expect(await open()).toEqual(await apart());
      expect(asked.slice(1)).toEqual([`GET sang/${missing}/settings`]);
    });
  }

  test('un bloc nul ou illisible vaut un bloc absent', async () => {
    const { asked, open } = sheet(({ path }) => (grouped(path) ? ok({ ...PERSON_SETTINGS, domains: { ...PERSON_BLOCKS, fall: null, unwell: 'oui' } }) : unit(path)));
    expect(await open()).toEqual(await apart());
    expect(asked.slice(1)).toEqual(['GET sang/fall/settings', 'GET sang/unwell/settings']);
  });

  test('absent et refusé sur sa route aussi, il remonte en erreur : jamais « éteint »', async () => {
    const refused: Answer = { ok: false, status: 429, error: 'Trop de requêtes' };
    const { fall: _absent, ...served } = PERSON_BLOCKS;
    const { open } = sheet(({ path }) => (grouped(path) ? ok(personSettingsAnswer(path, served)) : path.includes('/fall/') ? refused : unit(path)));
    const read = await open();
    expect(read['fall']).toEqual(refused);
    expect(read['battery']).toEqual(ok({ shared: true, receive: 'all' }));
  });
});

describe('une panne n’est pas une ancienne passerelle', () => {
  test('la lecture commune tombe en 500 : les routes unitaires répondent, cette fois seulement', async () => {
    const { asked, open } = sheet(({ path }) => (grouped(path) ? { ok: false, status: 500, error: 'Erreur interne' } : unit(path)));
    expect(await open()).toEqual(await apart());
    await open();
    expect(asked.filter(grouped)).toHaveLength(2);
  });

  for (const status of [400, 403, 404]) {
    test(`refusée pour cette personne (${status}) : les routes unitaires répondent, la fiche suivante regroupe de nouveau`, async () => {
      let refused = true;
      const { asked, open } = sheet(({ method, path }) => (grouped(path) && refused ? { ok: false, status, error: 'non' } : current({ method, path })));
      expect(await open()).toEqual(await apart());
      expect(asked).toHaveLength(12);
      refused = false;
      asked.length = 0;
      expect(await open()).toEqual(await apart());
      expect(asked).toHaveLength(1);
    });
  }

  test('une lecture commune qui casse avant de partir rend une erreur aux rangées, jamais une attente sans fin', async () => {
    const { open } = sheet(() => {
      throw new Error('jamais partie');
    });
    const read = await Promise.race([open(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 200))]);
    expect(Object.values(read ?? {}).map((one) => one.ok)).toEqual(Array.from({ length: 11 }, () => false));
  });

  for (const status of [0, 401, 429, 503]) {
    test(`coupé, refusé ou limité (${status}) : une requête, l’erreur va aux rangées`, async () => {
      const { asked, open } = sheet(() => ({ ok: false, status, error: 'non' }));
      const read = await open();
      expect(asked).toHaveLength(1);
      expect(Object.values(read).every((one) => !one.ok && one.status === status)).toBe(true);
    });
  }
});

describe('les écritures', () => {
  test('partent telles quelles, sur leur route, même pendant une lecture commune', async () => {
    const { asked, deps } = sheet(({ method, path }) => (method === 'PUT' ? ok({ shared: false }) : current({ method, path })));
    await Promise.all([
      loadBatteryPersonSettings(deps, SANG),
      loadSleepPersonSettings(deps, SANG),
      saveBatteryPersonSettings(deps, SANG, { shared: false }),
      saveFallPersonSettings(deps, SANG, false),
      setPersonSetting(deps, SANG, 'bringBlocked', true),
    ]);
    expect(asked).toEqual(['PUT sang/battery/settings', 'PUT sang/fall/settings', 'PUT sang/settings', 'GET sang/settings?include=battery,sleep']);
  });
});

test('une même passerelle, une même mémoire : la fiche et la conversation partagent leurs lectures', () => {
  const deps: Deps = { source: 'gateway', transport: { request: async () => ok({}) } as unknown as HttpTransport };
  expect(personSettingsDepsOf(deps)).toBe(personSettingsDepsOf(deps));
});

test('le transport d’une fiche dit de quel compte il parle, comme celui dont il vient', () => {
  let account: string | null = 'moi';
  const transport = Object.assign(async () => ok({}), { request: async () => ok({}), identity: () => account }) as unknown as HttpTransport;
  const { identity } = personSettingsDepsOf({ source: 'gateway', transport }).transport;
  expect(identity?.()).toBe('moi');
  account = null;
  expect(identity?.()).toBeNull();
});
