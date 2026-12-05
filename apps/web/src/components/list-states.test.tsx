import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ListError, ListFilterEmpty } from './list-states';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, click, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/chats' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(unmountAll);

describe('les états de la liste confirment l’appui (#21704)', () => {
  test('« Réessayer » est le bouton plein du kit, enfoncé à l’appui, et l’erreur entre en fondu', async () => {
    const calls: string[] = [];
    const host = await mount(
      <ul>
        <ListError online onRetry={() => calls.push('retry')} />
      </ul>,
    );
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.classList.contains('list-error-in')).toBe(true);
    const retry = alert?.querySelector('button') ?? null;
    expect(retry?.classList.contains('btn-primary')).toBe(true);
    expect(retry?.getAttribute('style') ?? '').not.toContain('background');
    await click(retry);
    expect(calls).toEqual(['retry']);
  });

  test('« Tout afficher » est le bouton plein du kit et lève le filtre', async () => {
    const calls: string[] = [];
    const host = await mount(
      <ul>
        <ListFilterEmpty message="Aucun résultat" onShowAll={() => calls.push('all')} />
      </ul>,
    );
    const button = host.querySelector('button');
    expect(button?.classList.contains('btn-primary')).toBe(true);
    expect(button?.getAttribute('style') ?? '').not.toContain('background');
    expect(host.textContent).toContain('Aucun résultat');
    await click(button);
    expect(calls).toEqual(['all']);
  });
});
