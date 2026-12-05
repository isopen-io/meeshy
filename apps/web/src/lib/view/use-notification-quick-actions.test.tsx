import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { NotificationRecord } from '@/lib/notifications/record';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useNotificationQuickActions, type NotificationQuickActionsView } from './use-notification-quick-actions';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/notifications' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

describe('« Écrire » d’une notification', () => {
  test('deux touchers pendant l’ouverture n’ouvrent qu’une conversation', async () => {
    const opened: string[] = [];
    let release: () => void = () => undefined;
    const openDirect = (userId: string) =>
      new Promise<{ readonly ok: false }>((resolve) => {
        opened.push(userId);
        release = () => resolve({ ok: false });
      });
    let view: NotificationQuickActionsView | null = null;
    function Probe() {
      view = useNotificationQuickActions({ enabled: false, openDirect });
      return null;
    }
    await mounter.mount(<Probe />);
    const notification = { id: 'n1', actor: null } as unknown as NotificationRecord;
    await act(async () => {
      void view?.perform({ kind: 'write', userId: 'u-awa' }, notification);
      void view?.perform({ kind: 'write', userId: 'u-awa' }, notification);
    });
    expect(opened).toEqual(['u-awa']);
    await act(async () => release());
  });
});
