import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiFailure, ApiResult } from '@/lib/api/http';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { KernelDestroyPage, type KernelDestroyDeps } from './kernel-destroy';

/**
 * `/kernel/destroy?token=` RENDU (#21482, #21489) — le lien « Tout supprimer »
 * des courriels d'alerte de My Kernel. La destruction est IRRÉVERSIBLE : rien
 * ne part au montage, il faut le geste ; et sous session seulement, comme la
 * route de la passerelle.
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

const refused = (status: number, error = 'refus'): ApiFailure => ({ ok: false, status, error });

function scripted(reply: ApiResult<{ readonly destroyed: true }>) {
  const sent: string[] = [];
  const deps: KernelDestroyDeps = {
    confirm: async (token) => {
      sent.push(token);
      return reply;
    },
  };
  return { deps, sent };
}

describe('/kernel/destroy — le lien « Tout supprimer » du coffre', () => {
  test('sans jeton : rien ne part, la page le dit', async () => {
    const script = scripted({ ok: true, data: { destroyed: true } });
    const host = await mount(<KernelDestroyPage token={null} signedIn language="fr" deps={script.deps} />);

    expect(script.sent).toEqual([]);
    expect(host.querySelector('h1')?.textContent).toBe('Coffre non supprimé');
  });

  test('sans session : le jeton n’est pas dépensé', async () => {
    const script = scripted({ ok: true, data: { destroyed: true } });
    const host = await mount(<KernelDestroyPage token="tok" signedIn={false} language="fr" deps={script.deps} />);

    expect(script.sent).toEqual([]);
    expect(host.querySelector('h1')?.textContent).toBe('Connectez-vous pour continuer');
  });

  test('connecté : rien ne part au montage, le geste détruit, et la page le dit', async () => {
    const script = scripted({ ok: true, data: { destroyed: true } });
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);

    expect(script.sent).toEqual([]);
    expect(host.querySelector('h1')?.textContent).toBe('Tout supprimer dans My Kernel ?');

    await click(buttonNamed(host, 'Tout supprimer'));

    expect(script.sent).toEqual(['tok']);
    expect(host.querySelector('h1')?.textContent).toBe('My Kernel est supprimé');
  });

  test('un lien déjà servi ou étranger au compte : refusé, avec son motif', async () => {
    const script = scripted(refused(400));
    const host = await mount(<KernelDestroyPage token="tok" signedIn language="fr" deps={script.deps} />);

    await click(buttonNamed(host, 'Tout supprimer'));

    expect(host.querySelector('h1')?.textContent).toBe('Coffre non supprimé');
    expect(host.textContent).toContain('Ce lien ne correspond à aucun coffre de ce compte, ou il a déjà servi.');
  });
});
