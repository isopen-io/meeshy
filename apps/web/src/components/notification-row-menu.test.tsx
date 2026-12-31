import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { NotificationRowMenu } from './notification-row-menu';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/notifications' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const trigger = (host: ParentNode) => host.querySelector<HTMLButtonElement>('[aria-label="Actions de la notification"]');

describe('le menu d’une ligne de la cloche (#18330)', () => {
  test('le bouton ⋮ s’enfonce, et son apparition au survol tient la durée du domaine', async () => {
    const host = await mounter.mount(<NotificationRowMenu language="fr" unread onMarkRead={noop} onDelete={noop} />);
    expect(trigger(host)?.classList.contains('btn-press-fade')).toBe(true);
    expect(trigger(host)?.classList.contains('transition-opacity')).toBe(false);
  });
});
