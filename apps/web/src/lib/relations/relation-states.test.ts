import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import { RELATION_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/relation-event-names';

import { loadBatterySnapshot } from '@/lib/api/battery';
import { loadCallAvailabilitySnapshot } from '@/lib/api/call-availability';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadLocalTimeSnapshot } from '@/lib/api/local-time';
import { loadSosSnapshot } from '@/lib/api/sos';
import { RELATION_LINKS_QUERY_KEY } from '@/lib/api/friends-keys';
import type { SocketClient } from '@/lib/net/socket';

import { createRelationStates, roleServedTo } from './relation-states';
import { RELATION_STATE_KINDS, type RelationStateKind } from './state-kinds';

/**
 * LE RATTRAPAGE DES ÉTATS DE PROCHES (#26644, #26659) — combien de requêtes partent, lesquelles, et quand aucune.
 * Le compte de l'audit : 14 `GET /relations/<état>` par chargement, pour tout compte, avec ou sans lien.
 */

const ME = 'a'.repeat(24);
const AWA = 'b'.repeat(24);
const HOUR = 60 * 60_000;

type Answer = ApiResult<unknown>;
const ok = (data: unknown): Answer => ({ ok: true, data });
const refused = (status: number): Answer => ({ ok: false, status, error: `Erreur ${status}` });

const link = (effectiveLevel: string, userId = AWA) => ({ userId, effectiveLevel, grantedByMe: effectiveLevel });
const battery = { items: [{ userId: AWA, phase: 'low', level: 12, charging: false, lowPower: false, measuredAt: '2026-12-27T09:59:00.000Z' }] };

function gateway(routes: Readonly<Record<string, Answer | ((path: string) => Answer | Promise<Answer>)>>) {
  const paths: string[] = [];
  const transport = {
    request: async ({ path }: HttpRequest) => {
      const short = path.replace('/api/v1/', '');
      paths.push(short);
      const route = routes[short.split('?')[0] as string] ?? ok({ items: [] });
      return typeof route === 'function' ? route(short) : route;
    },
  } as unknown as HttpTransport;
  return { transport, paths };
}

function fakeSocket() {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  const socket = {
    connected: true,
    on: (event: string, handler: (payload: unknown) => void) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler)),
    off: (event: string, handler: (payload: unknown) => void) => void handlers.get(event)?.delete(handler),
  } as unknown as SocketClient;
  return { socket, fire: (event: string, payload: unknown) => [...(handlers.get(event) ?? [])].forEach((handler) => handler(payload)), listeners: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0) };
}

function harness({
  routes,
  role = 'USER',
  client = new QueryClient(),
}: {
  readonly routes: Readonly<Record<string, Answer | ((path: string) => Answer | Promise<Answer>)>>;
  readonly role?: string | Error;
  readonly client?: QueryClient;
}) {
  const served = gateway(routes);
  const live = fakeSocket();
  const states = createRelationStates({
    client,
    deps: { source: 'gateway', transport: served.transport },
    role: async () => {
      if (role instanceof Error) throw role;
      return role;
    },
    watch: (watcher) => watcher(live.socket),
    openedAt: Date.now() - 500,
    wait: (ms) => (ms < 1_000 ? Promise.resolve() : new Promise(() => undefined)),
  });
  const askAll = () => Promise.all(RELATION_STATE_KINDS.map((kind) => states.read(kind)));
  return { ...served, ...live, client, states, askAll };
}

const kindsOf = (path: string | undefined): readonly string[] => (new URLSearchParams(path?.split('?')[1] ?? '').get('kinds') ?? '').split(',').sort();
const blocks = (path: string): Answer => ok({ states: Object.fromEntries(kindsOf(path).map((kind) => [kind, kind === 'battery' ? battery : { items: [] }])) });

describe('un compte sans lien', () => {
  test('ne lance AUCUNE lecture d’état : 14 lectures deviennent 0, il reste celle des liens', async () => {
    const { askAll, paths, states } = harness({ routes: { relations: ok([]) } });
    const answers = await askAll();
    expect(paths).toEqual(['relations']);
    expect(answers.every((answer) => answer.ok)).toBe(true);
    expect(await loadBatterySnapshot(states.deps)).toEqual({ ok: true, data: [] });
  });

  test('un lien de Connaissance n’ouvre aucun état, et le plancher servi est relu avant de conclure', async () => {
    const { askAll, paths } = harness({ routes: { relations: ok([link('ACQUAINTANCE')]), 'relations/config': ok({ features: {} }) } });
    await askAll();
    expect(paths).toEqual(['relations', 'relations/config']);
  });

  test('la copie gardée ne décide pas seule : un lien monté pendant l’absence est relu avant de conclure', async () => {
    const client = new QueryClient();
    client.setQueryData(RELATION_LINKS_QUERY_KEY, [], { updatedAt: Date.now() - 1_000 });
    const { askAll, paths } = harness({ client, routes: { relations: ok([link('BLOOD')]), 'relations/states': blocks } });
    await askAll();
    expect(paths[0]).toBe('relations');
    expect(kindsOf(paths[1])).toEqual([...RELATION_STATE_KINDS].sort());
  });
});

describe('un compte qui a des proches', () => {
  test('un Sang : les 14 états arrivent en UNE réponse, chacun dans son décodeur', async () => {
    const { states, askAll, paths } = harness({ routes: { relations: ok([link('BLOOD')]), 'relations/states': blocks } });
    const [served] = await Promise.all([loadBatterySnapshot(states.deps), askAll()]);
    expect(paths).toHaveLength(2);
    expect(kindsOf(paths[1])).toEqual([...RELATION_STATE_KINDS].sort());
    expect(served.ok && served.data.map((item) => item.level)).toEqual([12]);
  });

  test('les états demandés suivent le plus haut lien', async () => {
    const asked = async (level: string) => {
      const { askAll, paths } = harness({ routes: { relations: ok([link(level)]), 'relations/states': blocks, 'relations/config': ok({ features: {} }) } });
      await askAll();
      return kindsOf(paths.find((path) => path.startsWith('relations/states')));
    };
    expect(await asked('FRIEND')).toEqual(['call-availability', 'local-times']);
    expect(await asked('CLOSE')).toEqual(['battery', 'call-availability', 'local-times', 'now-playing', 'phone-reachability', 'sleep', 'sos']);
  });

  test('un plancher abaissé par la passerelle ouvre l’état qu’elle dit', async () => {
    const { askAll, paths } = harness({
      routes: { relations: ok([link('FRIEND')]), 'relations/states': blocks, 'relations/config': ok({ features: { 'device.battery': 'FRIEND' } }) },
    });
    await askAll();
    expect(kindsOf(paths.find((path) => path.startsWith('relations/states')))).toContain('battery');
  });

  test('la copie gardée qui ouvre déjà tout ne fait pas attendre la relecture des liens', async () => {
    const client = new QueryClient();
    client.setQueryData(RELATION_LINKS_QUERY_KEY, [link('BLOOD')], { updatedAt: Date.now() - HOUR });
    const { askAll, paths } = harness({ client, routes: { relations: () => new Promise<Answer>(() => undefined), 'relations/states': blocks } });
    expect((await askAll()).every((answer) => answer.ok)).toBe(true);
    expect(paths.filter((path) => path.startsWith('relations/states'))).toHaveLength(1);
  });
});

describe('l’équipe et le doute', () => {
  test('un compte de l’équipe est servi sans lien : le rôle décide', async () => {
    const { askAll, paths } = harness({ role: 'ANALYST', routes: { relations: ok([]), 'relations/states': blocks } });
    await askAll();
    expect(kindsOf(paths.find((path) => path.startsWith('relations/states')))).toEqual([...RELATION_STATE_KINDS].sort());
  });

  test('des liens illisibles, ou un rôle inconnu, n’éteignent rien : un SOS ne se manque pas sur un doute', async () => {
    for (const doubt of [{ routes: { relations: refused(500), 'relations/states': blocks } }, { role: new Error('panne'), routes: { relations: ok([]), 'relations/states': blocks } }]) {
      const { askAll, paths } = harness(doubt);
      await askAll();
      expect(kindsOf(paths.find((path) => path.startsWith('relations/states')))).toContain('sos');
    }
  });

  test('une liste de liens qui touche le plafond serveur ne ferme rien', async () => {
    const many = Array.from({ length: 300 }, (_, i) => link('ACQUAINTANCE', String(i).padStart(24, '0')));
    const { askAll, paths } = harness({ routes: { relations: ok(many), 'relations/states': blocks } });
    await askAll();
    expect(kindsOf(paths.find((path) => path.startsWith('relations/states')))).toContain('sos');
  });
});

describe('des liens qui ne répondent pas', () => {
  test('ne retiennent pas un SOS : passé le délai, tout est demandé', async () => {
    const served = gateway({ relations: () => new Promise<Answer>(() => undefined), 'relations/states': blocks });
    const states = createRelationStates({
      client: new QueryClient(),
      deps: { source: 'gateway', transport: served.transport },
      role: async () => 'USER',
      watch: () => () => undefined,
      wait: async () => undefined,
    });
    await Promise.all([states.read('sos'), states.read('battery')]);
    expect(served.paths).toEqual(['relations', 'relations/states?kinds=battery,sos']);
  });
});

describe('une passerelle plus ancienne', () => {
  test('sans agrégat : les routes unitaires ouvertes, et l’agrégat n’est plus retenté de la session', async () => {
    const { askAll, paths, states } = harness({ routes: { relations: ok([link('FRIEND')]), 'relations/states': refused(400), 'relations/config': ok({ features: {} }) } });
    await askAll();
    expect([...paths].sort()).toEqual(['relations', 'relations/call-availability', 'relations/config', 'relations/local-times', 'relations/states?kinds=call-availability,local-times'].sort());
    paths.length = 0;
    await Promise.all([loadCallAvailabilitySnapshot(states.deps), loadLocalTimeSnapshot(states.deps)]);
    expect([...paths].sort()).toEqual(['relations/call-availability', 'relations/local-times']);
  });

  test('un bloc absent n’est pas « personne » : sa route unitaire est relue', async () => {
    const { states, askAll, paths } = harness({
      routes: { relations: ok([link('BLOOD')]), 'relations/states': ok({ states: { sleep: { items: [] } } }), 'relations/battery': ok(battery) },
    });
    const [served] = await Promise.all([loadBatterySnapshot(states.deps), askAll()]);
    expect(served.ok && served.data).toHaveLength(1);
    expect(paths).toContain('relations/battery');
    expect(paths).not.toContain('relations/sleep');
  });

  test('un agrégat en panne ou limité laisse le SOS sur sa propre route', async () => {
    for (const status of [429, 0, 503]) {
      const { askAll, paths } = harness({ routes: { relations: ok([link('BLOOD')]), 'relations/states': refused(status) } });
      await askAll();
      expect(paths).toContain('relations/sos');
    }
  });

  test('une panne de l’agrégat n’est pas une ancienne passerelle : il est retenté à la socket suivante', async () => {
    const { askAll, paths } = harness({ routes: { relations: ok([link('BLOOD')]), 'relations/states': refused(503) } });
    await askAll();
    paths.length = 0;
    await askAll();
    expect(paths.some((path) => path.startsWith('relations/states'))).toBe(true);
  });
});

describe('un lien qui monte', () => {
  test('relance les états qu’il ouvre, après avoir relu les liens, en une réponse', async () => {
    let level = 'ACQUAINTANCE';
    const { states, fire, paths, listeners } = harness({
      routes: { relations: () => ok([link(level)]), 'relations/states': blocks, 'relations/config': ok({ features: {} }) },
    });
    const attached: RelationStateKind[] = [];
    const stop = [...(['battery', 'motion', 'local-times', 'sos'] as const)].map((kind) =>
      states.watch(kind)(() => {
        attached.push(kind);
        void states.read(kind);
        return () => undefined;
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(paths.filter((path) => path.startsWith('relations/states'))).toEqual([]);

    level = 'CLOSE';
    paths.length = 0;
    attached.length = 0;
    fire(RELATION_SERVER_EVENTS.RELATION_LEVEL_RAISED, { userId: AWA, level: 'CLOSE', at: '2026-12-27T10:00:01.000Z' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect([...attached].sort()).toEqual(['battery', 'local-times', 'sos']);
    expect(paths.filter((path) => path === 'relations')).toHaveLength(1);
    expect(paths.filter((path) => path.startsWith('relations/states')).map(kindsOf)).toEqual([['battery', 'local-times', 'sos']]);

    stop.forEach((release) => release());
    expect(listeners()).toBe(0);
  });
});

describe('une courte coupure (#26683)', () => {
  const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
  const cutFor20Seconds = (fire: (event: string, payload: unknown) => void) => {
    fire('disconnect', 'transport close');
    fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
  };
  const attachAll = (states: ReturnType<typeof harness>['states']) => {
    const received = new Map<RelationStateKind, unknown>();
    const stops = RELATION_STATE_KINDS.map((kind) =>
      states.watch(kind)(() => {
        void states.read(kind).then((block) => received.set(kind, block.ok ? block.data : null));
        return () => undefined;
      }),
    );
    return { received, stop: () => stops.forEach((release) => release()) };
  };

  test('un SOS envoyé pendant la coupure apparaît au retour, par UNE lecture groupée', async () => {
    let sos: unknown = { items: [] };
    const { states, fire, paths, listeners } = harness({
      routes: {
        relations: ok([link('BLOOD')]),
        'relations/states': (path) => ok({ states: Object.fromEntries(kindsOf(path).map((kind) => [kind, kind === 'sos' ? sos : { items: [] }])) }),
      },
    });
    const { received, stop } = attachAll(states);
    await settled();
    paths.length = 0;

    sos = { items: [{ userId: AWA, sosId: 's-1' }] };
    cutFor20Seconds(fire);
    await settled();

    expect(received.get('sos')).toEqual(sos);
    expect(paths.filter((path) => path.startsWith('relations/'))).toHaveLength(1);
    expect(kindsOf(paths.find((path) => path.startsWith('relations/states')))).toEqual([...RELATION_STATE_KINDS].sort());
    stop();
    expect(listeners()).toBe(0);
  });

  test('un compte sans lien ne demande aucun état', async () => {
    const { states, fire, paths } = harness({ routes: { relations: ok([]) } });
    const { stop } = attachAll(states);
    await settled();
    cutFor20Seconds(fire);
    await settled();
    expect(paths.filter((path) => path.startsWith('relations/'))).toEqual([]);
    stop();
  });

  test('un lien accepté pendant la coupure est relu avant de conclure que personne ne m’est servi', async () => {
    let links: readonly unknown[] = [];
    const { states, fire, paths } = harness({ routes: { relations: () => ok(links), 'relations/states': blocks } });
    const { stop } = attachAll(states);
    await settled();
    links = [link('BLOOD')];
    cutFor20Seconds(fire);
    await settled();
    expect(paths.filter((path) => path.startsWith('relations/states'))).toHaveLength(1);
    stop();
  });

  test('une réauthentification SANS coupure ne relit rien : les évènements ont tout apporté', async () => {
    const { states, fire, paths } = harness({ routes: { relations: ok([link('BLOOD')]), 'relations/states': blocks } });
    const { stop } = attachAll(states);
    await settled();
    paths.length = 0;
    fire(SERVER_EVENTS.AUTHENTICATED, { success: true });
    await settled();
    expect(paths).toEqual([]);
    stop();
  });
});

describe('les lectures hors agrégat', () => {
  test('mon SOS et mes partages de position ne se demandent que si quelqu’un peut les recevoir', async () => {
    const reach = async (level: string | null) => {
      const { states } = harness({ routes: { relations: ok(level === null ? [] : [link(level)]), 'relations/config': ok({ features: {} }) } });
      return [await states.reaches('sos'), await states.reaches('location')];
    };
    expect(await reach(null)).toEqual([false, false]);
    expect(await reach('FRIEND')).toEqual([false, true]);
    expect(await reach('CLOSE')).toEqual([true, true]);
  });

  test('sous fixtures, chaque lecture garde son corpus sans passer par la porte', async () => {
    const states = createRelationStates({
      client: new QueryClient(),
      deps: { source: 'fixtures', transport: gateway({}).transport },
      role: async () => ME,
      watch: () => () => undefined,
    });
    expect((await loadSosSnapshot(states.deps)).ok).toBe(true);
  });
});

describe('le rôle du compte', () => {
  const PERMISSIONS = 'me/permissions';
  const served = (answer: Answer) => {
    const client = new QueryClient();
    const { transport, paths } = gateway({ [PERMISSIONS]: answer });
    return { role: roleServedTo(client, { source: 'gateway', transport }), paths };
  };

  test('est celui que le menu a lu : une seule lecture', async () => {
    const { role, paths } = served(ok({ role: 'ANALYST', permissions: {} }));
    expect([await role(), await role()]).toEqual(['ANALYST', 'ANALYST']);
    expect(paths).toEqual([PERMISSIONS]);
  });

  test('un refus déjà reçu ne se redemande pas : le rôle reste inconnu, donc ouvert', async () => {
    const { role, paths } = served(refused(403));
    await role().catch(() => null);
    expect([await role(), await role()]).toEqual([null, null]);
    expect(paths).toEqual([PERMISSIONS]);
  });
});
