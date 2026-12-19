import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiFailure, ApiResult } from '@/lib/api/http';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { KernelDestroyPage, type KernelDestroyDeps } from './kernel-destroy';

/**
 * `/kernel/destroy#token=` RENDU (#21480) — la destruction est irréversible :
 * rien ne part au montage, seul le clic détruit, et seulement sous session.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(unmountAll);

const refused = (status: number): ApiFailure => ({ ok: false, status, error: 'refus' });

function scripted(reply: ApiResult<null>) {
  const confirmed: string[] = [];
  const deps: KernelDestroyDeps = {
    confirm: async (token) => {
      confirmed.push(token);
      return reply;
    },
  };
  return { deps, confirmed };
}

describe('/kernel/destroy — au clic, sous session', () => {
  test('sans session : rien n’est dépensé, et la page dit de se connecter', async () => {
    const script = scripted({ ok: true, data: null });
    const host = await mount(<KernelDestroyPage token="tok" signedIn={false} language="fr" deps={script.deps} />);
    expect(script.confirmed).toEqual([]);
    expect(host.querySelector('a[href="/login"]')).not.toBeNull();
  });

  test('connecté : le montage ne détruit rien, le clic détruit une fois', async () => {
    const script = scripted({ ok: true, data: null });
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
    expect(script.confirmed).toEqual([]);
    expect(host.querySelector('h1')?.textContent).toBe('Détruire My Kernel ?');

    await click(buttonNamed(host, 'Détruire mon Kernel'));
    expect(script.confirmed).toEqual(['tok']);
    expect(host.querySelector('h1')?.textContent).toBe('My Kernel est détruit');
  });

  test('un jeton refusé se dit, sans proposer de réessayer', async () => {
    const script = scripted(refused(400));
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
    await click(buttonNamed(host, 'Détruire mon Kernel'));
    expect(host.querySelector('h1')?.textContent).toBe('Kernel non détruit');
    expect(host.textContent).toContain('a expiré');
  });

  test('sans jeton : la page le dit', async () => {
    const script = scripted({ ok: true, data: null });
    const host = await mount(<KernelDestroyPage token={null} signedIn language="fr" deps={script.deps} />);
    expect(host.textContent).toContain('ne porte pas de code');
    expect(script.confirmed).toEqual([]);
  });
});

/**
 * LE POIDS DE CES LIBELLÉS NE SE PAIE PAS PAR TOUT LE MONDE (#21532) — la page
 * est atteinte UNE fois, depuis un courriel d'alerte. Ses onze clés vivent donc
 * dans un fragment importé par elle seule, hors des catalogues d'interface que
 * chaque lecteur télécharge (budget `interface_catalogs`).
 */
describe('les libellés de /kernel/destroy ne sont pas dans les catalogues d’interface', () => {
  const LANGUAGES = ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const;

  const INTERFACE_CATALOGS: Readonly<Record<(typeof LANGUAGES)[number], () => Promise<{ readonly default: Readonly<Record<string, string>> }>>> = {
    fr: () => import('@/lib/interface-catalogs/catalog-fr'),
    en: () => import('@/lib/interface-catalogs/catalog-en'),
    es: () => import('@/lib/interface-catalogs/catalog-es'),
    pt: () => import('@/lib/interface-catalogs/catalog-pt'),
    de: () => import('@/lib/interface-catalogs/catalog-de'),
    it: () => import('@/lib/interface-catalogs/catalog-it'),
    ar: () => import('@/lib/interface-catalogs/catalog-ar'),
  };

  test('aucune clé kernelDestroy.* dans les sept catalogues d’interface', async () => {
    for (const language of LANGUAGES) {
      const { default: catalog } = await INTERFACE_CATALOGS[language]();
      expect(Object.keys(catalog).filter((key) => key.startsWith('kernelDestroy.'))).toEqual([]);
    }
  });

  test('les sept fragments de la page portent les mêmes onze clés, toutes servies', async () => {
    const { KERNEL_DESTROY_KEYS, translateKernelDestroy } = await import('@/lib/i18n-kernel-destroy');
    expect(KERNEL_DESTROY_KEYS).toHaveLength(11);
    for (const language of LANGUAGES) {
      for (const key of KERNEL_DESTROY_KEYS) {
        const text = translateKernelDestroy(language, key);
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toBe(key);
      }
    }
  });

  test('une langue autre que le français sert bien son propre texte', async () => {
    const { translateKernelDestroy } = await import('@/lib/i18n-kernel-destroy');
    expect(translateKernelDestroy('de', 'kernelDestroy.confirm')).not.toBe(translateKernelDestroy('fr', 'kernelDestroy.confirm'));
  });
});
