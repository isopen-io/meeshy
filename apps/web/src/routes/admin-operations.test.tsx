import { act } from 'react';
import { describe, expect, test } from 'bun:test';

import type { HostMetricsSample } from '@meeshy/shared/types/admin-ops';

import { servedBackups } from '@/lib/admin/monitoring-fixtures';
import type { LiveSource } from '@/lib/admin/use-host-metrics';
import type { AdminDeps } from '@/lib/api/admin';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import type { SocketClient } from '@/lib/net/socket';
import { adminIdentityFixture } from '@/test-support/admin-assertions';
import { setupAdminKitTests } from '@/test-support/admin-harness';

import { AdminOperationsPanel } from './admin-operations';

/**
 * L'ÉCRAN OPÉRATIONS (#10396) — l'hôte en direct (jauges, graphes d'une heure, Docker,
 * GPU, hôte partagé), la socket puis le repli, et la sauvegarde / purge réservées au
 * rang souverain, confirmées en tapant leur nom.
 */
const { mount, mounter } = setupAdminKitTests({ languages: ['fr', 'en'] });
const GB = 1024 ** 3;
const NOW = new Date('2026-10-12T10:00:00.000Z');

const sample = (at: string, cpu = 20): HostMetricsSample => ({
  at,
  cpu: { usedPercent: cpu, cores: 8, load1: 1.25, load5: 1, load15: 0.5 },
  memory: { totalBytes: 16 * GB, availableBytes: 8 * GB, usedBytes: 8 * GB },
  swap: { totalBytes: 2 * GB, usedBytes: 0 },
  disk: { mount: '/', totalBytes: 100 * GB, freeBytes: 25 * GB, usedBytes: 75 * GB },
});

const SNAPSHOT = {
  source: 'host-proc',
  hostname: 'meeshy',
  sharedHost: true,
  environment: 'staging',
  intervalMs: 5000,
  gpu: { kind: 'absent', reason: 'no-compute-gpu' },
  samples: [sample('2026-10-12T09:59:55.000Z', 10), sample('2026-10-12T10:00:00.000Z', 30)],
  docker: {
    measuredAt: '2026-10-12T09:59:00.000Z',
    images: { count: 40, activeCount: 9, totalBytes: 30 * GB, reclaimableBytes: 18 * GB },
    buildCache: { totalBytes: 2 * GB, reclaimableBytes: 2 * GB },
    volumes: { count: 10, totalBytes: 20 * GB, reclaimableBytes: 0 },
  },
};

const STATUS = {
  environment: 'staging',
  relayInstalled: true,
  runs: { backup: { requestId: 'r1', operation: 'backup', status: 'succeeded', requestedBy: 'u', requestedAt: '2026-10-12T03:00:00.000Z', startedAt: null, finishedAt: '2026-10-12T03:10:00.000Z', reclaimedBytes: null, code: null }, 'image-prune': null },
  availableAt: { backup: '2026-10-12T09:00:00.000Z', 'image-prune': null },
  backup: null,
};

const CONTAINERS = {
  environment: 'staging',
  measuredAt: '2026-10-12T09:59:30.000Z',
  containers: [
    {
      name: 'meeshy-gateway-staging',
      service: 'gateway-staging',
      image: 'isopen/meeshy-gateway:dev',
      imageId: '3f1c2a9e8b7d',
      imageCreatedAt: '2026-10-10T19:40:00.000Z',
      state: 'running',
      health: 'healthy',
      startedAt: '2026-10-10T20:00:00.000Z',
      finishedAt: null,
      restartCount: 2,
      exitCode: 0,
      stats: { cpuPercent: 3.2, memoryUsedBytes: 256 * 1024 ** 2, memoryLimitBytes: 2 * GB, netRxBytes: 1_200_000, netTxBytes: 3_400_000, blockReadBytes: 0, blockWriteBytes: 4096, pids: 24 },
      networks: [{ name: 'meeshy-staging-network', ipAddress: '172.20.0.5' }],
      ports: [
        { containerPort: 3000, protocol: 'tcp', hostIp: null, hostPort: null },
        { containerPort: 443, protocol: 'tcp', hostIp: '0.0.0.0', hostPort: 8443 },
      ],
    },
    {
      name: 'meeshy-database-staging',
      service: 'database-staging',
      image: 'mongo:8.0',
      imageId: null,
      imageCreatedAt: null,
      state: 'exited',
      health: 'none',
      startedAt: '2026-10-09T08:00:00.000Z',
      finishedAt: '2026-10-12T09:00:00.000Z',
      restartCount: 0,
      exitCode: 137,
      stats: null,
      networks: [{ name: 'meeshy-staging-network', ipAddress: '' }],
      ports: [],
    },
  ],
};

/** La fenêtre du nettoyage telle que la passerelle la sert (#11452) ; STATUS, lui, vient d'une passerelle qui ne la connaît pas. */
const PRUNE_WINDOW = { timeZone: 'Europe/Paris', startHour: 2, endHour: 6 } as const;
const WINDOW_OPEN = { ...STATUS, windows: { backup: null, 'image-prune': { ...PRUNE_WINDOW, open: true } } };
const WINDOW_CLOSED = {
  ...STATUS,
  availableAt: { ...STATUS.availableAt, 'image-prune': '2026-10-13T00:00:00.000Z' },
  windows: { backup: null, 'image-prune': { ...PRUNE_WINDOW, open: false } },
};

function depsOf(
  trigger: () => ApiResult<unknown> = () => ({ ok: true, data: { requestId: 'r2', operation: 'backup', status: 'queued', queuedAt: NOW.toISOString() } }),
  status: unknown = STATUS,
) {
  const calls: HttpRequest[] = [];
  const transport: AdminDeps['transport'] = Object.assign(async () => ({ ok: false as const, status: 0, error: 'jamais appelé' }), {
    request: async <T,>(req: HttpRequest): Promise<ApiResult<T>> => {
      calls.push(req);
      if (req.method === 'POST') return trigger() as ApiResult<T>;
      if (req.path.includes('/ops/status')) return { ok: true, data: status } as ApiResult<T>;
      if (req.path.includes('/ops/containers')) return { ok: true, data: CONTAINERS } as ApiResult<T>;
      return { ok: true, data: SNAPSHOT } as ApiResult<T>;
    },
  });
  return { deps: { source: 'gateway', transport } satisfies AdminDeps, calls };
}

async function open(
  identity = adminIdentityFixture({ role: 'BIGBOSS' }),
  options: { readonly liveSource?: LiveSource | null; readonly trigger?: () => ApiResult<unknown>; readonly now?: () => Date; readonly language?: 'fr' | 'en'; readonly status?: unknown } = {},
) {
  const { deps, calls } = depsOf(options.trigger, options.status);
  const host = await mount(<AdminOperationsPanel language={options.language ?? 'fr'} deps={deps} liveSource={options.liveSource ?? null} now={options.now ?? (() => NOW)} />, identity);
  for (let attempt = 0; attempt < 20 && host.querySelector('[data-admin-ops-operation]') === null; attempt += 1) await mounter.settle();
  return { host, calls };
}

const click = async (element: Element | null) => {
  await act(async () => (element as HTMLElement | null)?.click());
  await mounter.settle();
};

const crumbsOf = (host: Element) => [...host.querySelectorAll('[data-admin-page-header] nav li')].map((item) => item.textContent?.trim() ?? '');

describe('l’en-tête de l’écran (#10462)', () => {
  test('le fil d’Ariane dit « Système › Opérations », jamais « Opérations › Opérations »', async () => {
    const { host } = await open();
    expect(crumbsOf(host)).toEqual(['Système', 'Opérations']);
    expect(host.querySelector('[data-admin-page-header] nav [aria-current="page"]')?.textContent).toBe('Opérations');
    expect(host.querySelector('[data-admin-page-title]')?.textContent).toBe('Opérations');
  });

  test('en anglais, le groupe se nomme « System » devant « Operations »', async () => {
    const { host } = await open(undefined, { language: 'en' });
    expect(crumbsOf(host)).toEqual(['System', 'Operations']);
  });
});

describe('l’hôte en direct', () => {
  test('les jauges de la dernière mesure, Docker récupérable, aucun GPU de calcul, hôte partagé', async () => {
    const { host } = await open();
    expect(host.querySelector('[data-admin-stat="ops-cpu"]')?.textContent).toContain('30');
    expect(host.querySelector('[data-admin-stat="ops-memory"]')?.textContent).toContain('50');
    expect(host.querySelector('[data-admin-stat="ops-disk"]')?.textContent).toContain('75');
    expect(host.querySelector('[data-admin-stat="ops-docker"]')?.textContent).toContain('20');
    expect(host.querySelector('[data-admin-stat="ops-gpu"]')?.textContent).toContain('Aucun GPU de calcul');
    expect(host.querySelector('[data-admin-ops-shared]')?.textContent).toContain('staging et production');
  });

  test('quatre graphes d’une heure : processeur, charge 1/5/15, mémoire et swap, disque', async () => {
    const { host } = await open();
    expect([...host.querySelectorAll('[data-admin-ops-charts] [data-admin-chart]')].map((chart) => chart.getAttribute('data-admin-chart'))).toEqual(['ops-cpu', 'ops-load', 'ops-memory', 'ops-disk']);
    expect(host.querySelectorAll('[data-admin-chart="ops-load"] [data-admin-series]').length).toBe(3);
  });

  test('par la socket : l’accusé rend l’instantané, un échantillon s’ajoute, le badge dit « En direct »', async () => {
    const handlers = new Map<string, (payload: unknown) => void>();
    const emitted: string[] = [];
    const socket: SocketClient = {
      connected: true,
      connect: () => undefined,
      disconnect: () => undefined,
      on: (event, handler) => void handlers.set(event, handler as (payload: unknown) => void),
      off: (event) => void handlers.delete(event),
      emit: (event) => void emitted.push(event),
      emitWithAck: async (event) => {
        emitted.push(event);
        return { ok: true, snapshot: SNAPSHOT };
      },
    };
    const liveSource: LiveSource = async (watcher) => watcher(socket);
    const { host } = await open(undefined, { liveSource });
    await mounter.settle();
    expect(emitted).toContain('admin-metrics:subscribe');
    expect(host.querySelector('[data-admin-ops-live]')?.getAttribute('data-admin-ops-live')).toBe('socket');
    await act(async () => handlers.get('admin-metrics:sample')?.(sample('2026-10-12T10:00:05.000Z', 90)));
    await mounter.settle();
    expect(host.querySelector('[data-admin-stat="ops-cpu"]')?.textContent).toContain('90');
  });
});

/**
 * LA RECONNEXION (#20304) — `admin-metrics:subscribe` n'est pas une écoute, c'est une
 * JONCTION DE ROOM côté passerelle, et une room appartient à UN socket. socket.io
 * reconnecte sous le même `SocketClient` (l'onglet masqué 10 s suffit, via
 * `bindAppStatePresence`), donc `watchLiveSocket` ne rejoue RIEN : sans ré-émission
 * sur `authenticated`, les courbes gèlent pour toujours sous une pastille
 * « En direct », et le repli par sondage reste gardé sur `live === true`.
 */
const reconnectableSocket = (answers: readonly unknown[]) => {
  const handlers = new Map<string, (payload: unknown) => void>();
  const emitted: string[] = [];
  let turn = 0;
  const socket: SocketClient = {
    connected: true,
    connect: () => undefined,
    disconnect: () => undefined,
    on: (event, handler) => void handlers.set(event, handler as (payload: unknown) => void),
    off: (event) => void handlers.delete(event),
    emit: (event) => void emitted.push(event),
    emitWithAck: async (event) => {
      emitted.push(event);
      const answer = answers[Math.min(turn, answers.length - 1)];
      turn += 1;
      return answer;
    },
  };
  const subscriptions = () => emitted.filter((event) => event === 'admin-metrics:subscribe').length;
  const liveOf = (host: Element) => host.querySelector('[data-admin-ops-live]')?.getAttribute('data-admin-ops-live');
  return { socket, handlers, emitted, subscriptions, liveOf };
};

describe('la reconnexion de l’hôte en direct (#20304)', () => {
  test('la coupure désarme « En direct » — sans quoi le repli par sondage ne prend jamais le relais', async () => {
    const { socket, handlers, liveOf } = reconnectableSocket([{ ok: true, snapshot: SNAPSHOT }]);
    const { host } = await open(undefined, { liveSource: async (watcher) => watcher(socket) });
    await mounter.settle();
    expect(liveOf(host)).toBe('socket');

    await act(async () => handlers.get('disconnect')?.(undefined));
    await mounter.settle();
    expect(liveOf(host)).toBe('polling');
  });

  test('la ré-authentification rejoue l’abonnement, et les échantillons repartent sans remontage', async () => {
    const { socket, handlers, subscriptions, liveOf } = reconnectableSocket([{ ok: true, snapshot: SNAPSHOT }]);
    const { host } = await open(undefined, { liveSource: async (watcher) => watcher(socket) });
    await mounter.settle();
    expect(subscriptions()).toBe(1);

    await act(async () => handlers.get('disconnect')?.(undefined));
    await act(async () => handlers.get('authenticated')?.(undefined));
    await mounter.settle();
    expect(subscriptions()).toBe(2);
    expect(liveOf(host)).toBe('socket');

    await act(async () => handlers.get('admin-metrics:sample')?.(sample('2026-10-12T10:00:10.000Z', 77)));
    await mounter.settle();
    expect(host.querySelector('[data-admin-stat="ops-cpu"]')?.textContent).toContain('77');
  });

  test('un ré-abonnement REFUSÉ ne laisse pas la page affirmer qu’elle est en direct', async () => {
    const { socket, handlers, liveOf } = reconnectableSocket([{ ok: true, snapshot: SNAPSHOT }, { ok: false, code: 'RATE_LIMITED' }]);
    const { host } = await open(undefined, { liveSource: async (watcher) => watcher(socket) });
    await mounter.settle();
    expect(liveOf(host)).toBe('socket');

    await act(async () => handlers.get('disconnect')?.(undefined));
    await act(async () => handlers.get('authenticated')?.(undefined));
    await mounter.settle();
    expect(liveOf(host)).toBe('polling');
  });

  test('quitter l’écran détache les DEUX écoutes de cycle de vie, pas seulement celle des échantillons', async () => {
    const { socket, handlers } = reconnectableSocket([{ ok: true, snapshot: SNAPSHOT }]);
    let detach: (() => void) | null = null;
    const { host: _host } = await open(undefined, {
      liveSource: async (watcher) => {
        detach = watcher(socket);
        return detach;
      },
    });
    await mounter.settle();
    expect(handlers.has('authenticated')).toBe(true);
    expect(handlers.has('disconnect')).toBe(true);

    await act(async () => (detach as (() => void) | null)?.());
    expect(handlers.has('authenticated')).toBe(false);
    expect(handlers.has('disconnect')).toBe(false);
    expect(handlers.has('admin-metrics:sample')).toBe(false);
  });
});

describe('la sauvegarde et la purge', () => {
  test('au rang souverain : taper le nom de l’opération l’autorise, la demande part avec confirm', async () => {
    const { host, calls } = await open();
    await click(host.querySelector('[data-admin-ops-trigger="image-prune"]'));
    const go = () => document.querySelector<HTMLButtonElement>('[data-admin-ops-go="image-prune"]');
    expect(go()?.disabled).toBe(true);
    mounter.type(document, '[data-admin-ops-typed]', 'image-prune');
    expect(go()?.disabled).toBe(false);
    await click(go());
    const post = calls.find((call) => call.method === 'POST');
    expect(post?.path).toBe('/api/v1/admin/ops/image-prune');
    expect(post?.body).toEqual({ confirm: 'image-prune' });
  });

  test('le dernier passage se dit ; un refus « trop tôt » se dit en mots', async () => {
    const { host } = await open(undefined, { trigger: () => ({ ok: false, status: 409, error: 'x', code: 'OPERATION_COOLDOWN' }) });
    expect(host.querySelector('[data-admin-ops-operation="backup"]')?.textContent).toContain('réussie');
    await click(host.querySelector('[data-admin-ops-trigger="backup"]'));
    mounter.type(document, '[data-admin-ops-typed]', 'backup');
    await click(document.querySelector('[data-admin-ops-go="backup"]'));
    expect(document.querySelector('[data-admin-ops-error]')?.textContent).toContain('Trop tôt');
  });

  test('le refus passe aussi par la pastille de l’écran, à l’encre d’erreur (#25402)', async () => {
    const { host } = await open(undefined, { trigger: () => ({ ok: false, status: 409, error: 'x', code: 'OPERATION_COOLDOWN' }) });
    await click(host.querySelector('[data-admin-ops-trigger="backup"]'));
    mounter.type(document, '[data-admin-ops-typed]', 'backup');
    await click(document.querySelector('[data-admin-ops-go="backup"]'));
    const pastille = host.querySelector('[data-admin-ops-actions] [data-admin-announcement]');
    expect(pastille?.textContent).toContain('Trop tôt');
    expect(pastille?.getAttribute('data-announce-tone')).toBe('error');
  });

  test('la sauvegarde ne détruit rien : son bouton n’a pas l’encre du danger, la purge la garde (#25402)', async () => {
    const { host } = await open();
    const color = (operation: string) => host.querySelector<HTMLElement>(`[data-admin-ops-trigger="${operation}"]`)?.style.color;
    expect(color('backup')).not.toBe('var(--color-danger)');
    expect(color('image-prune')).toBe('var(--color-danger)');
    await click(host.querySelector('[data-admin-ops-trigger="backup"]'));
    expect(document.querySelector<HTMLElement>('[data-admin-ops-go="backup"]')?.style.color).not.toBe('var(--color-danger)');
  });

  test('le bloc des sauvegardes vit dans Surveillance, pas sous les cartes d’opération (#25402)', async () => {
    const { host } = await open(undefined, { status: { ...STATUS, backup: servedBackups() } });
    expect(host.querySelector('[data-admin-ops-actions] [data-admin-backups]')).toBeNull();
  });

  test('un journal indisponible (503 AUDIT_UNAVAILABLE) ne se dit pas « relais absent » (#11441)', async () => {
    const { host } = await open(undefined, { trigger: () => ({ ok: false, status: 503, error: 'x', code: 'AUDIT_UNAVAILABLE' }) });
    await click(host.querySelector('[data-admin-ops-trigger="backup"]'));
    mounter.type(document, '[data-admin-ops-typed]', 'backup');
    await click(document.querySelector('[data-admin-ops-go="backup"]'));
    const text = document.querySelector('[data-admin-ops-error]')?.textContent ?? '';
    expect(text).toContain('journal');
    expect(text).not.toContain('relais');
  });

  test('une demande acceptée se dit « en file » tout de suite, même avant que le relais ne la publie (#10467)', async () => {
    const { host } = await open(undefined, { trigger: () => ({ ok: true, data: { requestId: 'r9', operation: 'image-prune', status: 'queued', queuedAt: NOW.toISOString() } }) });
    expect(host.querySelector('[data-admin-ops-operation="image-prune"]')?.getAttribute('data-admin-ops-run')).toBe('none');
    await click(host.querySelector('[data-admin-ops-trigger="image-prune"]'));
    mounter.type(document, '[data-admin-ops-typed]', 'image-prune');
    await click(document.querySelector('[data-admin-ops-go="image-prune"]'));
    for (let attempt = 0; attempt < 10; attempt += 1) await mounter.settle();
    const card = host.querySelector('[data-admin-ops-operation="image-prune"]');
    expect(card?.getAttribute('data-admin-ops-run')).toBe('queued');
    expect(card?.textContent).toContain('en file');
    expect(host.querySelector<HTMLButtonElement>('[data-admin-ops-trigger="image-prune"]')?.disabled).toBe(true);
  });

  test('le « dernier passage » se lit contre l’heure du RENDU, pas celle de l’ouverture de l’écran (#10467)', async () => {
    let clock = NOW;
    const { host } = await open(undefined, { now: () => clock });
    expect(host.querySelector('[data-admin-ops-operation="backup"]')?.textContent).toContain('il y a 6 heures');
    clock = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
    await click(host.querySelector('[data-admin-ops-trigger="image-prune"]'));
    mounter.type(document, '[data-admin-ops-typed]', 'image-prune');
    await click(document.querySelector('[data-admin-ops-go="image-prune"]'));
    for (let attempt = 0; attempt < 10; attempt += 1) await mounter.settle();
    expect(host.querySelector('[data-admin-ops-operation="backup"]')?.textContent).toContain('il y a 8 heures');
  });

  test('l’ADMIN lance aussi : bouton offert, motif PROPOSÉ déjà écrit, et il part avec la demande (#11441)', async () => {
    const { host, calls } = await open(adminIdentityFixture({ role: 'ADMIN' }));
    expect(host.querySelector('[data-admin-ops-actions]')?.textContent).not.toContain('BIGBOSS');
    await click(host.querySelector('[data-admin-ops-trigger="backup"]'));
    expect(document.querySelector<HTMLInputElement>('[data-admin-ops-reason]')?.value).toBe('Contrôle aléatoire, test de fonctionnalité et suivi client');
    mounter.type(document, '[data-admin-ops-typed]', 'backup');
    await click(document.querySelector('[data-admin-ops-go="backup"]'));
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ confirm: 'backup', reason: 'Contrôle aléatoire, test de fonctionnalité et suivi client' });
  });

  test('le nettoyage dit ce qu’il touche : images inutilisées et cache de construction, jamais les volumes', async () => {
    const { host } = await open();
    await click(host.querySelector('[data-admin-ops-trigger="image-prune"]'));
    const body = document.querySelector('[data-admin-ops-confirm="image-prune"]')?.textContent ?? '';
    expect(body).toContain('cache de construction');
    expect(body).toContain('volumes ne sont pas touchés');
  });
});

describe('le nettoyage aux heures creuses seulement : de 2 h à 6 h, heure de Paris (#11452)', () => {
  const prune = (host: ParentNode) => host.querySelector('[data-admin-ops-operation="image-prune"]');
  const trigger = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[data-admin-ops-trigger="image-prune"]');

  test('la carte dit la fenêtre servie, en mots ; la sauvegarde n’en a pas ; fenêtre ouverte, le bouton s’offre', async () => {
    const { host } = await open(undefined, { status: WINDOW_OPEN });
    expect(prune(host)?.querySelector('[data-admin-ops-window]')?.textContent).toBe('Possible seulement de 2 h à 6 h, heure de Paris.');
    expect(host.querySelector('[data-admin-ops-operation="backup"] [data-admin-ops-window]')).toBeNull();
    expect(prune(host)?.querySelector('[data-admin-ops-window-closed]')).toBeNull();
    expect(trigger(host)?.disabled).toBe(false);
  });

  test('hors fenêtre : la prochaine ouverture se dit, le bouton est indisponible, et ce n’est pas le délai qui parle', async () => {
    const { host } = await open(undefined, { status: WINDOW_CLOSED });
    expect(prune(host)?.querySelector('[data-admin-ops-window-closed]')?.textContent).toBe('Hors des heures creuses : prochaine ouverture dans 14 heures');
    expect(prune(host)?.querySelector('[data-admin-ops-cooldown]')).toBeNull();
    expect(trigger(host)?.disabled).toBe(true);
  });

  test('en anglais aussi', async () => {
    const { host } = await open(undefined, { status: WINDOW_CLOSED, language: 'en' });
    expect(prune(host)?.querySelector('[data-admin-ops-window]')?.textContent).toBe('Only possible from 2:00 to 6:00, Paris time.');
    expect(prune(host)?.querySelector('[data-admin-ops-window-closed]')?.textContent).toContain('Outside off-peak hours: next opening');
  });

  test('un refus OPERATION_OUTSIDE_WINDOW a son propre texte, jamais celui du délai', async () => {
    const { host } = await open(undefined, { status: WINDOW_OPEN, trigger: () => ({ ok: false, status: 409, error: 'x', code: 'OPERATION_OUTSIDE_WINDOW' }) });
    await click(trigger(host));
    mounter.type(document, '[data-admin-ops-typed]', 'image-prune');
    await click(document.querySelector('[data-admin-ops-go="image-prune"]'));
    const text = document.querySelector('[data-admin-ops-error]')?.textContent ?? '';
    expect(text).toContain('Hors des heures creuses');
    expect(text).not.toContain('Trop tôt');
  });

  test('une passerelle qui ne sert pas encore la fenêtre : l’écran n’en dit rien et reste utilisable', async () => {
    const { host } = await open();
    expect(prune(host)?.querySelector('[data-admin-ops-window]')).toBeNull();
    expect(trigger(host)?.disabled).toBe(false);
  });
});

describe('les conteneurs de l’environnement (#11441)', () => {
  const card = (host: ParentNode, name: string) => host.querySelector<HTMLButtonElement>(`[data-admin-ops-container="${name}"]`);
  const ready = async (host: ParentNode) => {
    for (let attempt = 0; attempt < 20 && card(host, 'meeshy-gateway-staging') === null; attempt += 1) await mounter.settle();
  };

  test('une carte par conteneur : état et santé en mots, image et SA DATE, depuis combien de temps il tourne', async () => {
    const { host } = await open();
    await ready(host);
    const gateway = card(host, 'meeshy-gateway-staging');
    expect(gateway?.textContent).toContain('gateway-staging');
    expect(gateway?.textContent).toContain('En marche');
    expect(gateway?.textContent).toContain('Sain');
    expect(gateway?.textContent).toContain('isopen/meeshy-gateway:dev');
    expect(gateway?.querySelector('[data-admin-ops-container-image-date]')?.textContent).toContain('Image du 10 oct. 2026');
    expect((gateway?.querySelector('[data-admin-ops-container-life]')?.textContent ?? '').replace(/\s/g, ' ')).toBe('En marche depuis 1 j 14 h');
    expect(gateway?.getAttribute('aria-label')).toBe('Détails du conteneur meeshy-gateway-staging');
    const database = card(host, 'meeshy-database-staging');
    expect(database?.textContent).toContain('Arrêté');
    expect(database?.textContent).toContain('Date de l’image inconnue');
    expect((database?.querySelector('[data-admin-ops-container-life]')?.textContent ?? '').replace(/\s/g, ' ')).toContain('Arrêté depuis 1 h');
    expect(host.querySelector('[data-admin-ops-containers-summary]')?.textContent).toContain('1 en marche sur 2');
  });

  test('au toucher, la modale dit la consommation, les réseaux où il se trouve et ses ports', async () => {
    const { host } = await open();
    await ready(host);
    await click(card(host, 'meeshy-gateway-staging'));
    const detail = document.querySelector('[data-admin-ops-container-detail="meeshy-gateway-staging"]');
    expect(document.querySelector('dialog h2')?.textContent).toBe('meeshy-gateway-staging');
    expect((detail?.querySelector('[data-admin-meta="memory"]')?.textContent ?? '').replace(/\s/g, ' ')).toContain('256 Mo sur 2 Go (13 %)');
    expect(detail?.querySelector('[data-admin-meta="network"]')?.textContent).toContain('reçus');
    expect(detail?.querySelector('[data-admin-meta="network-meeshy-staging-network"]')?.textContent).toContain('172.20.0.5');
    expect(detail?.querySelector('[data-admin-ops-container-port="443/tcp"]')?.textContent).toContain('publié sur 0.0.0.0:8443');
    expect(detail?.querySelector('[data-admin-ops-container-port="3000/tcp"]')?.textContent).toContain('interne au réseau Docker');
    expect(detail?.querySelector('[data-admin-meta="restarts"]')?.textContent).toContain('2');
  });

  test('un conteneur arrêté : rien ne se consomme, son code de sortie se lit, son réseau sans adresse', async () => {
    const { host } = await open();
    await ready(host);
    await click(card(host, 'meeshy-database-staging'));
    const detail = document.querySelector('[data-admin-ops-container-detail="meeshy-database-staging"]');
    expect(detail?.textContent).toContain('Un conteneur arrêté ne consomme rien.');
    expect(detail?.querySelector('[data-admin-meta="exit-code"]')?.textContent).toContain('137');
    expect(detail?.querySelector('[data-admin-meta="network-meeshy-staging-network"]')?.textContent).toContain('sans adresse');
  });
});
