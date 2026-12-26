import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { ApiFailure, ApiResult } from '@/lib/api/http';
import { buttonNamed, createActMounter, typeInto } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { KernelDestroyPage, type KernelDestroyDeps } from './kernel-destroy';

/**
 * `/kernel/destroy#token=` RENDU (#21480) — la destruction est irréversible :
 * rien ne part au montage ; il faut la session, le geste et le mot de passe (#26091).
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

const refused = (status: number, code?: string): ApiFailure => ({ ok: false, status, error: 'refus', ...(code === undefined ? {} : { code }) });
const DONE: ApiResult<null> = { ok: true, data: null };

function scripted(...replies: readonly ApiResult<null>[]) {
  return scriptedFor(null, ...replies);
}

function scriptedFor(hasPassword: boolean | null, ...replies: readonly ApiResult<null>[]) {
  const confirmed: Array<readonly [string, string]> = [];
  const links: string[] = [];
  const deps: KernelDestroyDeps = {
    hasPassword: async () => hasPassword,
    confirm: async (token, password) => {
      confirmed.push([token, password]);
      return replies[confirmed.length - 1] ?? DONE;
    },
    sendPasswordLink: async () => {
      links.push('sent');
      return DONE;
    },
  };
  return { deps, confirmed, links };
}

const passwordField = (host: HTMLElement) => host.querySelector<HTMLInputElement>('input[type="password"]');

const typePassword = (host: HTMLElement, value: string) => typeInto(passwordField(host), value);

const submit = (host: HTMLElement) =>
  act(async () => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });

describe('/kernel/destroy — avec le mot de passe, sous session', () => {
  test('sans session : rien n’est dépensé, et la page dit de se connecter', async () => {
    const script = scripted();
    const host = await mount(<KernelDestroyPage token="tok" signedIn={false} language="fr" deps={script.deps} />);
    expect(script.confirmed).toEqual([]);
    expect(passwordField(host)).toBeNull();
    expect(host.querySelector('a[href="/login"]')).not.toBeNull();
  });

  test('connecté : ni le montage ni un champ vide ne détruisent ; le mot de passe part avec le jeton', async () => {
    const script = scripted();
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
    expect(host.querySelector('h1')?.textContent).toBe('Détruire My Kernel ?');
    expect(host.querySelector(`label[for="${passwordField(host)!.id}"]`)?.textContent).toBe('Mot de passe du compte');
    await submit(host);
    expect(script.confirmed).toEqual([]);

    typePassword(host, 'secret');
    await submit(host);
    expect(script.confirmed).toEqual([['tok', 'secret']]);
    expect(host.querySelector('h1')?.textContent).toBe('My Kernel est détruit');
  });

  test('un mauvais mot de passe se dit sous le champ, et le lien sert encore', async () => {
    const script = scripted(refused(400, 'INVALID_PASSWORD'), DONE);
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
    typePassword(host, 'faux');
    await submit(host);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Mot de passe incorrect');
    expect(passwordField(host)?.getAttribute('aria-describedby')).toBe(host.querySelector('[role="alert"]')!.id);

    typePassword(host, 'secret');
    await submit(host);
    expect(script.confirmed).toEqual([['tok', 'faux'], ['tok', 'secret']]);
    expect(host.querySelector('h1')?.textContent).toBe('My Kernel est détruit');
  });

  test('quitter la page des yeux vide le mot de passe : au retour, il se retape', async () => {
    const script = scripted();
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
    await typePassword(host, 'mon mot de passe');
    await act(async () => void window.dispatchEvent(new Event('pagehide')));
    expect(passwordField(host)?.value).toBe('');
    await submit(host);
    expect(script.confirmed).toEqual([]);
  });

  test('trop d’essais : la page le dit, sans accuser le lien', async () => {
    const script = scripted(refused(429, 'RATE_LIMIT_EXCEEDED'));
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
    typePassword(host, 'faux');
    await submit(host);
    expect(host.textContent).toContain('Trop de tentatives');
    expect(host.textContent).not.toContain('a expiré');
  });

  test('un compte sans mot de passe reçoit le lien pour en créer un, au clic', async () => {
    const script = scripted(refused(409, 'PASSWORD_NOT_SET'));
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
    typePassword(host, 'x');
    await submit(host);
    expect(host.querySelector('h1')?.textContent).toBe('Crée d’abord un mot de passe');
    expect(script.links).toEqual([]);
    await click(buttonNamed(host, 'Recevoir le lien par e-mail'));
    expect(script.links).toEqual(['sent']);
    expect(host.textContent).toContain('rouvre le courriel');
  });

  test('sans mot de passe, l’écran le sait à l’ouverture : rien à inventer, le lien au clic', async () => {
    const script = scriptedFor(false);
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
    expect(host.querySelector('h1')?.textContent).toBe('Crée d’abord un mot de passe');
    expect(passwordField(host)).toBeNull();
    expect([script.confirmed, script.links]).toEqual([[], []]);
    await click(buttonNamed(host, 'Recevoir le lien par e-mail'));
    expect(script.links).toEqual(['sent']);
  });

  for (const hasPassword of [true, null])
    test(`mot de passe présent ou inconnu (${hasPassword}) : le champ reste, la passerelle tranche`, async () => {
      const script = scriptedFor(hasPassword);
      const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
      expect(passwordField(host)).not.toBeNull();
    });

  test('un jeton refusé se dit, sans proposer de réessayer', async () => {
    const script = scripted(refused(400, 'KERNEL_INVALID_INPUT'));
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);
    typePassword(host, 'secret');
    await submit(host);
    expect(host.querySelector('h1')?.textContent).toBe('Kernel non détruit');
    expect(host.textContent).toContain('a expiré');
  });

  test('sans jeton : la page le dit', async () => {
    const script = scripted();
    const host = await mount(<KernelDestroyPage token={null} signedIn language="fr" deps={script.deps} />);
    expect(host.textContent).toContain('ne porte pas de code');
    expect(script.confirmed).toEqual([]);
  });
});

/**
 * LE POIDS DE CES LIBELLÉS NE SE PAIE PAS PAR TOUT LE MONDE (#21532) — la page
 * est atteinte UNE fois, depuis un courriel d'alerte. Ses dix-sept clés vivent donc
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

  test('les sept fragments de la page portent les mêmes dix-sept clés, toutes servies', async () => {
    const { KERNEL_DESTROY_KEYS, translateKernelDestroy } = await import('@/lib/i18n-kernel-destroy');
    expect(KERNEL_DESTROY_KEYS).toHaveLength(17);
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
