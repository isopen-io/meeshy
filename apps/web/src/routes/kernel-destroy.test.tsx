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
