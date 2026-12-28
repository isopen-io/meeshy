import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadAdminInterfaceCatalog } from '@/lib/i18n-admin-catalog';
import { lensModerationText, lensModerationTextKeysOf, type LensModerationTextKey } from '@/lib/lens-packs/moderation-texts';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { patchGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import AdminLensModerationBlock, { AdminLensModerationPanel } from './admin-lens-moderation-block';
import { leaveReadsOffline } from '@/test-support/real-gateway-guard';

leaveReadsOffline('/me/permissions');

/**
 * W16 (#11322) — LA MODÉRATION DES LENS : la file, le document servi relu par
 * `parseLens`, publier en fixant fenêtre et communautés, refuser avec un mot,
 * retirer une lens publiée ; un refus se dit par sa cause (auto-revue, journal
 * indisponible), une saisie invalide ne part pas.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadAdminInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 60 && !ready(); i += 1) await act(settle);
  expect(ready()).toBe(true);
};

const pack = (slug: string, extra: Record<string, unknown> = {}) => ({ slug, name: `Lens ${slug}`, author: 'studio-nord', status: 'pending', cost: 'standard', ...extra });
const lensDocument = {
  schema: 1,
  id: 'aurore',
  name: 'Aurore',
  credits: { author: 'Studio Nord', createdAt: '2026-10-01' },
  surfaces: ['capture', 'live'],
  cost: 'standard',
  window: { startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-31T23:59:59Z' },
  layers: [{ kind: 'lut', id: 'grade', asset: 'aaaaaaaaaaaaaaaa.png', intensity: 0.8 }],
};

type Router = (request: HttpRequest) => ApiResult<unknown> | undefined;

const gateway = (route: Router) => {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      const answered = route(request);
      if (answered !== undefined) return answered as ApiResult<T>;
      if (request.path.endsWith('/pending')) return { ok: true, data: [pack('aurore')] } as ApiResult<T>;
      if (request.path === '/api/v1/packs/lens') return { ok: true, data: [pack('neige', { status: 'approved' })] } as ApiResult<T>;
      if (request.path.endsWith('/document')) return { ok: true, data: lensDocument } as ApiResult<T>;
      return { ok: true, data: pack('aurore', { status: 'approved' }) } as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { calls, deps: { source: 'gateway' as const, transport } };
};

const announced: { readonly message: string; readonly tone: string }[] = [];
const said = (done: string) => announced.some((entry) => entry.message === lensModerationText('fr', `done.${done}` as LensModerationTextKey) && entry.tone === 'neutral');

const mount = (deps: ReturnType<typeof gateway>['deps']) => {
  announced.length = 0;
  return mounter.mount(
    <QueryClientProvider client={new QueryClient()}>
      <AdminLensModerationPanel language="fr" deps={deps} onAnnounce={(message, tone = 'neutral') => announced.push({ message, tone })} />
    </QueryClientProvider>,
  );
};

const confirmer = () => document.querySelector<HTMLButtonElement>('[data-admin-confirm] [data-admin-action="confirm"]');

const withdrawFrom = async (host: ParentNode, slug: string) => {
  await mounter.click(host.querySelector<HTMLElement>(`[data-lens-published="${slug}"] [data-admin-overflow]`));
  await mounter.click(document.querySelector<HTMLElement>(`[data-lens-withdraw="${slug}"]`));
  await until(() => confirmer() !== null);
};

const type = async (input: HTMLInputElement | null, value: string) => {
  typeInto(input, value);
  await act(settle);
};

describe('AdminLensModerationPanel', () => {
  test('la file et les publiées ; le document servi se résume', async () => {
    const { calls, deps } = gateway(() => undefined);
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-pending="aurore"]') !== null);
    await until(() => host.querySelector('[data-lens-published="neige"]') !== null);
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-document-open="aurore"]'));
    await until(() => host.querySelector('[data-lens-document-summary="ok"]') !== null);
    expect(host.querySelector('[data-lens-document-summary]')?.textContent).toBe('1 couches (lut), 0 déclencheurs, surfaces : capture, live');
    expect(calls.some((call) => call.path === '/api/v1/packs/lens/aurore/document')).toBe(true);
  });

  test('publier en fixant la fenêtre et une communauté', async () => {
    const { calls, deps } = gateway(() => undefined);
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-pending="aurore"]') !== null);
    const row = host.querySelector('[data-lens-pending="aurore"]')!;
    await type(row.querySelector('input[name="startsAt"]'), '2026-12-01T00:00');
    await type(row.querySelector('input[name="endsAt"]'), '2026-12-31T23:59');
    await type(row.querySelector('input[name="communities"]'), '64b7f0c2a1b2c3d4e5f60718');
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-approve="aurore"]'));
    await until(() => said('approved'));
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({
      path: '/api/v1/packs/lens/aurore/review',
      body: { decision: 'approve', window: { startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-31T23:59:00Z' }, communities: ['64b7f0c2a1b2c3d4e5f60718'] },
    });
  });

  test('une fenêtre à moitié ne part pas ; une auto-revue se dit', async () => {
    const { calls, deps } = gateway((request) => (request.method === 'POST' ? { ok: false, status: 403, error: 'x', code: 'LENS_SELF_REVIEW' } : undefined));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-pending="aurore"]') !== null);
    const row = host.querySelector('[data-lens-pending="aurore"]')!;
    await type(row.querySelector('input[name="startsAt"]'), '2026-12-01T00:00');
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-approve="aurore"]'));
    await until(() => host.querySelector('[data-lens-refusal="invalid"]') !== null);
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-reject="aurore"]'));
    await mounter.click(confirmer());
    await until(() => host.querySelector('[data-lens-refusal="self-review"]') !== null);
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ decision: 'reject' });
    expect(announced.at(-1)).toEqual({ message: lensModerationText('fr', 'refusal.self-review'), tone: 'error' });
  });

  test('refuser en vol : c’est « Refuser » qui tourne, jamais « Publier » (#25402)', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { deps } = gateway(() => undefined);
    const slow = {
      ...deps,
      transport: {
        request: async <T,>(request: HttpRequest) => {
          if (request.method === 'POST') await held;
          return deps.transport.request<T>(request);
        },
      } as unknown as HttpTransport,
    };
    const host = await mount(slow);
    await until(() => host.querySelector('[data-lens-pending="aurore"]') !== null);
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-reject="aurore"]'));
    await mounter.click(confirmer());
    await until(() => host.querySelector('[data-lens-reject="aurore"]')?.getAttribute('aria-busy') === 'true');
    expect(host.querySelector('[data-lens-approve="aurore"]')?.getAttribute('aria-busy')).not.toBe('true');
    expect((host.querySelector('[data-lens-approve="aurore"]') as HTMLButtonElement).disabled).toBe(true);
    release();
    await until(() => said('rejected'));
  });

  test('retirer une lens publiée passe par ⋯ puis la feuille, dont le mot part au partenaire (#25534)', async () => {
    const { calls, deps } = gateway(() => undefined);
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-published="neige"]') !== null);
    expect(host.querySelector('[data-lens-published="neige"] input')).toBeNull();
    await withdrawFrom(host, 'neige');
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    mounter.type(document, '[data-admin-confirm] [data-admin-motive]', 'Signalée');
    await act(settle);
    await mounter.click(confirmer());
    await until(() => said('withdrawn'));
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({ path: '/api/v1/packs/lens/neige/withdraw', body: { note: 'Signalée' } });
    await until(() => document.querySelector('[data-admin-confirm]') === null);
  });

  test('annuler la feuille de retrait ne touche à rien (#25534)', async () => {
    const { calls, deps } = gateway(() => undefined);
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-published="neige"]') !== null);
    await withdrawFrom(host, 'neige');
    await mounter.click(document.querySelector<HTMLElement>('[data-admin-confirm] [data-admin-action="cancel"]'));
    await until(() => document.querySelector('[data-admin-confirm]') === null);
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    expect(host.querySelector('[data-lens-published="neige"]')).not.toBeNull();
  });

  test('refuser se confirme : rien ne part avant la feuille (#25534)', async () => {
    const { calls, deps } = gateway(() => undefined);
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-pending="aurore"]') !== null);
    await type(host.querySelector('[data-lens-pending="aurore"] input[name="note"]'), 'Trop lourde');
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-reject="aurore"]'));
    await until(() => confirmer() !== null);
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    expect(confirmer()?.textContent).toBe(lensModerationText('fr', 'reject'));
    await mounter.click(confirmer());
    await until(() => said('rejected'));
    expect(calls.find((call) => call.method === 'POST')).toMatchObject({ path: '/api/v1/packs/lens/aurore/review', body: { decision: 'reject', note: 'Trop lourde' } });
  });

  test('une lens retirée pendant la visite se RÉTABLIT, et l’écran dit que ses installations ne reviennent pas (#12321)', async () => {
    const { calls, deps } = gateway((request) =>
      request.path.endsWith('/withdraw') ? { ok: true, data: pack('neige', { status: 'withdrawn' }) } : request.path.endsWith('/restore') ? { ok: true, data: pack('neige', { status: 'approved' }) } : undefined,
    );
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-published="neige"]') !== null);
    expect(host.querySelector('[data-lens-restore="neige"]')).toBeNull();
    await withdrawFrom(host, 'neige');
    await mounter.click(confirmer());
    await until(() => host.querySelector('[data-lens-restore="neige"]') !== null);
    expect(host.querySelector('[data-lens-withdrawn-hint]')?.textContent).toContain('ne reviennent pas');
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-restore="neige"]'));
    await until(() => said('restored'));
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual(['/api/v1/packs/lens/neige/withdraw', '/api/v1/packs/lens/neige/restore']);
    expect(announced.at(-1)?.message).toContain('réinstalle');
    expect(host.querySelector('[data-lens-done]')).toBeNull();
    expect(host.querySelector('[data-lens-restore="neige"]')).toBeNull();
  });

  test('une lens retirée avant la visite se rétablit par son nom ; un nom inconnu se dit', async () => {
    const { calls, deps } = gateway((request) =>
      request.path.endsWith('/givre/restore') ? { ok: false, status: 404, error: 'No withdrawn lens under this name', code: 'LENS_NOT_FOUND' } : request.path.endsWith('/restore') ? { ok: true, data: pack('brume', { status: 'approved' }) } : undefined,
    );
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-restore-slug]') !== null);
    await type(host.querySelector<HTMLInputElement>('[data-lens-restore-slug]'), 'givre');
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-restore-by-slug]'));
    await until(() => host.querySelector('[data-lens-refusal="not-found"]') !== null);
    await type(host.querySelector<HTMLInputElement>('[data-lens-restore-slug]'), ' brume ');
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-restore-by-slug]'));
    await until(() => said('restored'));
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual(['/api/v1/packs/lens/givre/restore', '/api/v1/packs/lens/brume/restore']);
  });

  test('une file illisible se dit dans l’état d’erreur du kit, et « Réessayer » la relit (#25402)', async () => {
    let failing = true;
    const { calls, deps } = gateway((request) => (failing && request.path.endsWith('/pending') ? { ok: false, error: 'HTTP_503' } as ApiResult<unknown> : undefined));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-admin-error] [data-admin-retry]') !== null);
    failing = false;
    const before = calls.filter((call) => call.path.endsWith('/pending')).length;
    await mounter.click(host.querySelector<HTMLElement>('[data-admin-retry]'));
    await until(() => host.querySelector('[data-lens-pending="aurore"]') !== null);
    expect(calls.filter((call) => call.path.endsWith('/pending')).length).toBeGreaterThan(before);
  });

  test('une file et une liste vides se disent dans l’état vide du kit (#25450)', async () => {
    const { deps } = gateway((request) => (request.path.endsWith('/pending') || request.path === '/api/v1/packs/lens' ? { ok: true, data: [] } : undefined));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-pending-empty][data-admin-empty]') !== null);
    await until(() => host.querySelector('[data-lens-published-empty][data-admin-empty]') !== null);
    expect(host.querySelector('[data-lens-pending-empty]')?.textContent).toContain(lensModerationText('fr', 'pendingEmpty'));
    expect(host.querySelector('[data-lens-published-empty]')?.textContent).toContain(lensModerationText('fr', 'publishedEmpty'));
  });

  test('des publiées illisibles ne se disent pas « aucune » : l’erreur du kit et son « Réessayer » (#25450)', async () => {
    let published = 0;
    const { deps } = gateway((request) => {
      if (request.path !== '/api/v1/packs/lens') return undefined;
      published += 1;
      return published === 1 ? { ok: false, status: 500, error: 'panne' } : undefined;
    });
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-published-error] [data-admin-error]') !== null);
    expect(host.querySelector('[data-lens-published-empty]')).toBeNull();
    expect(host.querySelector('[data-lens-pending="aurore"]')).not.toBeNull();
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-published-error] [data-admin-retry]'));
    await until(() => host.querySelector('[data-lens-published="neige"]') !== null);
  });

  test('des publiées en route se dessinent en attente, jamais « aucune » (#25450)', async () => {
    const { deps } = gateway((request) => (request.path === '/api/v1/packs/lens' ? (new Promise(() => undefined) as unknown as ApiResult<unknown>) : undefined));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-pending="aurore"]') !== null);
    expect(host.querySelector('[data-lens-published-loading] [aria-busy="true"]')).not.toBeNull();
    expect(host.querySelector('[data-lens-published-empty]')).toBeNull();
  });

  test('le résumé du document se dessine en attente pendant sa lecture (#25450)', async () => {
    const { deps } = gateway((request) => (request.path.endsWith('/document') ? (new Promise(() => undefined) as unknown as ApiResult<unknown>) : undefined));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-pending="aurore"]') !== null);
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-document-open="aurore"]'));
    await until(() => host.querySelector('[data-lens-document-summary="loading"] [aria-busy="true"]') !== null);
  });

  test('les gestes se nomment par leur verbe, et se ferment hors ligne (#25537)', async () => {
    const { deps } = gateway(() => undefined);
    const host = await mount(deps);
    await until(() => host.querySelector('[data-lens-published="neige"]') !== null);
    const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector);
    expect(button('[data-lens-approve="aurore"]')?.textContent).toBe(lensModerationText('fr', 'approve'));
    expect(button('[data-lens-reject="aurore"]')?.textContent).toBe(lensModerationText('fr', 'reject'));
    expect(button('[data-lens-published="neige"] [data-admin-overflow]')?.getAttribute('aria-label')).toBe(lensModerationText('fr', 'more', { name: 'Lens neige' }));
    expect(button('[data-lens-approve="aurore"]')?.disabled).toBe(false);
    const rendreOnLine = patchGlobal(navigator, 'onLine', { value: false, configurable: true });
    try {
      await act(async () => {
        window.dispatchEvent(new Event('offline'));
      });
      expect(button('[data-lens-approve="aurore"]')?.disabled).toBe(true);
      expect(button('[data-lens-reject="aurore"]')?.disabled).toBe(true);
      expect(button('[data-lens-published="neige"] [data-admin-overflow]')?.disabled).toBe(true);
    } finally {
      rendreOnLine();
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
    }
  });

  test('l’onglet ne redit pas son nom : ni titre, ni paragraphe d’explication (#25402)', async () => {
    const { deps } = gateway(() => undefined);
    const host = await mounter.mount(
      <QueryClientProvider client={new QueryClient()}>
        <AdminLensModerationBlock language="fr" deps={deps} onAnnounce={() => undefined} />
      </QueryClientProvider>,
    );
    await until(() => host.querySelector('[data-lens-pending="aurore"]') !== null);
    expect(host.querySelector('[data-admin-lens-moderation-block]')).not.toBeNull();
    expect(host.querySelector('h2')).toBeNull();
    expect(host.querySelector('[data-admin-info="lens-moderation"] button')).not.toBeNull();
    const hint = [...host.querySelectorAll('p')].filter((paragraph) => paragraph.textContent === lensModerationText('fr', 'hint'));
    expect(hint.every((paragraph) => paragraph.classList.contains('sr-only'))).toBe(true);
  });

  test('les textes existent dans les quatre langues de l’administration', () => {
    const source = [...lensModerationTextKeysOf('fr')].sort();
    for (const language of ['en', 'es', 'pt'] as const) expect([...lensModerationTextKeysOf(language)].sort()).toEqual(source);
  });
});
