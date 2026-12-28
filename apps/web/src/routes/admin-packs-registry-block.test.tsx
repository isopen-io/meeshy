import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadAdminInterfaceCatalog } from '@/lib/i18n-admin-catalog';
import { createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { AdminPacksRegistryPanel } from './admin-packs-registry-block';
import { leaveReadsOffline } from '@/test-support/real-gateway-guard';

leaveReadsOffline('/me/permissions');

/**
 * W17 (#11323) — LA CONSOLE DU REGISTRE DES PACKS : la liste servie, publier
 * et retirer d'un geste avec la révision lue, modifier par le formulaire,
 * revenir au dépôt quand une surcharge existe, un refus dit en mots, et la
 * piste d'audit (la révision sur la ligne, le lien vers le journal pour qui le
 * lit).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadAdminInterfaceCatalog('fr');
  globals.IS_REACT_ACT_ENVIRONMENT = true;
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

const editable = (extra: Record<string, unknown> = {}) => ({ hidden: false, order: 10, price: null, availability: null, targeting: null, ...extra });
const row = (slug: string, extra: Record<string, unknown> = {}) => ({
  domain: 'wallpaper',
  slug,
  origin: 'official',
  revision: 0,
  base: editable(),
  override: null,
  effective: editable(),
  ...extra,
});

const gateway = (answer: (request: HttpRequest) => ApiResult<unknown>) => {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      return answer(request) as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { calls, deps: { source: 'gateway' as const, transport } };
};

const confirmer = () => document.querySelector<HTMLButtonElement>('[data-admin-confirm] [data-admin-action="confirm"]');

/** Un geste du ⋯ de la ligne : ouvrir le menu, choisir, puis confirmer la feuille (#25534). */
const viaMenu = async (host: ParentNode, key: string, gesture: 'withdraw' | 'reset') => {
  await mounter.click(host.querySelector<HTMLElement>(`[data-packs-registry-row="${key}"] [data-admin-overflow]`));
  await mounter.click(document.querySelector<HTMLElement>(`[data-packs-registry-${gesture}="${key}"]`));
  await until(() => confirmer() !== null);
  await mounter.click(confirmer());
};

const mount = (deps: ReturnType<typeof gateway>['deps'], auditHref: string | null = null, onAnnounce: (message: string, tone?: string) => void = () => undefined) =>
  mounter.mount(
    <QueryClientProvider client={new QueryClient()}>
      <AdminPacksRegistryPanel language="fr" deps={deps} auditHref={auditHref} onAnnounce={onAnnounce} />
    </QueryClientProvider>,
  );

describe('AdminPacksRegistryPanel', () => {
  test('la liste servie, rangée par domaine, avec son état et sa révision', async () => {
    const { deps } = gateway(() => ({ ok: true, data: [row('aurore', { revision: 3, override: { price: 30 }, effective: editable({ price: 30 }) })] }));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-packs-registry-row="wallpaper:aurore"]') !== null);
    const text = host.querySelector('[data-packs-registry-row="wallpaper:aurore"]')?.textContent ?? '';
    expect(text).toContain('Publié');
    expect(text).toContain('30 Meeshes');
    expect(text).toContain('Surchargé · révision 3');
    expect(host.querySelector('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]')).not.toBeNull();
    expect(host.querySelector('[data-packs-registry-audit]')).toBeNull();
  });

  test('retirer : PUT avec la révision lue, la ligne suit la réponse', async () => {
    const { calls, deps } = gateway((request) =>
      request.method === 'PUT'
        ? { ok: true, data: row('aurore', { revision: 1, override: { hidden: true }, effective: editable({ hidden: true }) }) }
        : { ok: true, data: [row('aurore')] },
    );
    const host = await mount(deps);
    await until(() => host.querySelector('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]') !== null);
    expect(host.querySelector('[data-packs-registry-toggle="wallpaper:aurore"]')).toBeNull();
    await mounter.click(host.querySelector<HTMLElement>('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]'));
    expect(document.querySelector('[data-packs-registry-reset="wallpaper:aurore"]')).toBeNull();
    await mounter.click(document.querySelector<HTMLElement>('[data-packs-registry-withdraw="wallpaper:aurore"]'));
    await until(() => confirmer() !== null);
    expect(calls.some((call) => call.method === 'PUT')).toBe(false);
    await mounter.click(confirmer());
    await until(() => host.querySelector('[data-packs-registry-row="wallpaper:aurore"]')?.getAttribute('data-packs-registry-hidden') === 'true');
    expect(calls.find((call) => call.method === 'PUT')).toMatchObject({ path: '/api/v1/admin/packs/registry/wallpaper/aurore', body: { expectedRevision: 0, hidden: true } });
    expect(host.querySelector('[data-packs-registry-toggle="wallpaper:aurore"]')?.textContent).toBe('Publier');
  });

  test('une révision périmée se dit, et le registre est relu', async () => {
    const { calls, deps } = gateway((request) => (request.method === 'PUT' ? { ok: false, status: 409, error: 'revision-conflict' } : { ok: true, data: [row('aurore')] }));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]') !== null);
    await viaMenu(host, 'wallpaper:aurore', 'withdraw');
    await until(() => host.querySelector('[data-packs-registry-failure="conflict"]') !== null);
    await until(() => calls.filter((call) => call.method === 'GET').length === 2);
  });

  test('une surcharge illégale est refusée en mots, sans relecture', async () => {
    const { calls, deps } = gateway((request) => (request.method === 'PUT' ? { ok: false, status: 422, error: 'PACK_OVERRIDE_UNLAWFUL' } : { ok: true, data: [row('aurore')] }));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]') !== null);
    await viaMenu(host, 'wallpaper:aurore', 'withdraw');
    await until(() => host.querySelector('[data-packs-registry-failure="unlawful"]') !== null);
    expect(calls.filter((call) => call.method === 'GET')).toHaveLength(1);
  });

  test('revenir au dépôt : DELETE avec la révision, puis relecture', async () => {
    const { calls, deps } = gateway((request) =>
      request.method === 'DELETE' ? { ok: true, data: { domain: 'wallpaper', slug: 'aurore' } } : { ok: true, data: [row('aurore', { revision: 4, override: { hidden: true } })] },
    );
    const host = await mount(deps);
    await until(() => host.querySelector('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]') !== null);
    await viaMenu(host, 'wallpaper:aurore', 'reset');
    await until(() => calls.some((call) => call.method === 'DELETE'));
    expect(calls.find((call) => call.method === 'DELETE')?.path).toBe('/api/v1/admin/packs/registry/wallpaper/aurore?expectedRevision=4');
    await until(() => calls.filter((call) => call.method === 'GET').length === 2);
  });

  test('qui lit le journal voit le lien vers la famille « Packs »', async () => {
    const { deps } = gateway(() => ({ ok: true, data: [row('aurore')] }));
    const host = await mount(deps, '/admin/audit?family=packs');
    await until(() => host.querySelector('[data-packs-registry-audit]') !== null);
    expect(host.querySelector('[data-packs-registry-audit]')?.getAttribute('href')).toBe('/admin/audit?family=packs');
  });
  test('modifier : le formulaire saisi part comme correctif, avec la révision lue', async () => {
    const { calls, deps } = gateway((request) =>
      request.method === 'PUT' ? { ok: true, data: row('aurore', { revision: 1, override: { price: 40 }, effective: editable({ price: 40 }) }) } : { ok: true, data: [row('aurore')] },
    );
    const host = await mount(deps);
    await until(() => host.querySelector('[data-packs-registry-edit="wallpaper:aurore"]') !== null);
    await mounter.click(host.querySelector<HTMLElement>('[data-packs-registry-edit="wallpaper:aurore"]'));
    typeInto(host.querySelector<HTMLInputElement>('[data-packs-registry-editor] input[name="price"]'), '40');
    await act(settle);
    await act(async () => {
      host.querySelector<HTMLFormElement>('[data-packs-registry-editor]')?.requestSubmit();
    });
    await until(() => calls.some((call) => call.method === 'PUT'));
    expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ expectedRevision: 0, order: 10, price: 40, availability: null, targeting: null });
    await until(() => host.querySelector('[data-packs-registry-editor]') === null);
  });
});

describe('le retrait et le retour au dépôt se confirment (#25534)', () => {
  test('annuler la feuille ne touche pas au registre', async () => {
    const { calls, deps } = gateway(() => ({ ok: true, data: [row('aurore', { revision: 2, override: { order: 3 } })] }));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]') !== null);
    for (const gesture of ['withdraw', 'reset'] as const) {
      await mounter.click(host.querySelector<HTMLElement>('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]'));
      await mounter.click(document.querySelector<HTMLElement>(`[data-packs-registry-${gesture}="wallpaper:aurore"]`));
      await until(() => confirmer() !== null);
      await mounter.click(document.querySelector<HTMLElement>('[data-admin-confirm] [data-admin-action="cancel"]'));
      await until(() => document.querySelector('[data-admin-confirm]') === null);
    }
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });

  test('publier un pack retiré reste un geste en clair', async () => {
    const { calls, deps } = gateway((request) =>
      request.method === 'PUT' ? { ok: true, data: row('aurore', { revision: 1, effective: editable() }) } : { ok: true, data: [row('aurore', { effective: editable({ hidden: true }) })] },
    );
    const host = await mount(deps);
    await until(() => host.querySelector('[data-packs-registry-toggle="wallpaper:aurore"]') !== null);
    await mounter.click(host.querySelector<HTMLElement>('[data-packs-registry-toggle="wallpaper:aurore"]'));
    await until(() => calls.some((call) => call.method === 'PUT'));
    expect(calls.find((call) => call.method === 'PUT')?.body).toMatchObject({ hidden: false });
  });
});

describe('chaque geste du registre se dit (#25402)', () => {
  const heard = () => {
    const said: string[] = [];
    return { said, onAnnounce: (message: string) => said.push(message) };
  };

  test('retirer puis publier : la pastille dit le geste abouti', async () => {
    const { deps } = gateway((request) =>
      request.method === 'PUT'
        ? { ok: true, data: row('aurore', { revision: 1, override: { hidden: true }, effective: editable({ hidden: true }) }) }
        : { ok: true, data: [row('aurore')] },
    );
    const { said, onAnnounce } = heard();
    const host = await mount(deps, null, onAnnounce);
    await until(() => host.querySelector('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]') !== null);
    await viaMenu(host, 'wallpaper:aurore', 'withdraw');
    await until(() => said.length === 1);
    expect(said).toEqual(['Pack retiré']);
  });

  test('revenir au dépôt et modifier se disent aussi', async () => {
    const { deps } = gateway((request) =>
      request.method === 'DELETE' ? { ok: true, data: { domain: 'wallpaper', slug: 'aurore' } } : { ok: true, data: [row('aurore', { revision: 4, override: { hidden: true } })] },
    );
    const { said, onAnnounce } = heard();
    const host = await mount(deps, null, onAnnounce);
    await until(() => host.querySelector('[data-packs-registry-row="wallpaper:aurore"] [data-admin-overflow]') !== null);
    await viaMenu(host, 'wallpaper:aurore', 'reset');
    await until(() => said.length === 1);
    expect(said).toEqual(['Pack remis au dépôt']);
  });

  test('un registre vide se dit dans l’état vide du kit (#25446)', async () => {
    const { deps } = gateway(() => ({ ok: true, data: [] }));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-admin-empty]') !== null);
    expect(host.querySelector('[data-admin-empty]')?.textContent).toContain('Aucun pack au registre.');
  });

  test('un registre illisible rend l’état d’erreur du kit et son « Réessayer »', async () => {
    const { calls, deps } = gateway(() => ({ ok: false, status: 500, error: 'panne' }));
    const host = await mount(deps);
    await until(() => host.querySelector('[data-admin-error]') !== null);
    expect(host.querySelector('[data-admin-error]')?.textContent).toContain('Le registre n’a pas pu être lu.');
    await mounter.click(host.querySelector<HTMLElement>('[data-admin-retry]'));
    await until(() => calls.length === 2);
  });
});
