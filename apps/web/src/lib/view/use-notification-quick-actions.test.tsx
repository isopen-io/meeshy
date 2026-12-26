import { StrictMode, act } from 'react';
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

/**
 * #22338 — `perform('write')` pose `writingId` avant `await openDirect`, puis
 * le réinitialise après. Sans drapeau, une ouverture résolue après le
 * démontage programme un rendu sur un écran parti (`delete window`).
 */
describe('« Écrire » résolu après le démontage (#22338)', () => {
  const notification = { id: 'n1', actor: null } as unknown as NotificationRecord;

  test('sous StrictMode, une ouverture refusée rend writingId à null', async () => {
    const opened: string[] = [];
    const openDirect = (userId: string) => {
      opened.push(userId);
      return Promise.resolve({ ok: false } as const);
    };
    let view: NotificationQuickActionsView | null = null;
    function Probe() {
      view = useNotificationQuickActions({ enabled: false, openDirect });
      return null;
    }
    const current = (): NotificationQuickActionsView => {
      if (view === null) throw new Error('sonde non montée');
      return view;
    };
    await mounter.mount(
      <StrictMode>
        <Probe />
      </StrictMode>,
    );
    await act(async () => {
      await current().perform({ kind: 'write', userId: 'u-awa' }, notification);
    });
    expect(opened).toEqual(['u-awa']);
    expect(current().writingId).toBeNull();
  });

  test('une ouverture résolue après le démontage ne programme AUCUN rendu, même sans window', async () => {
    const gate: { release?: (value: { readonly ok: false }) => void } = {};
    const openDirect = (_userId: string) =>
      new Promise<{ readonly ok: false }>((resolve) => {
        gate.release = resolve;
      });
    let view: NotificationQuickActionsView | null = null;
    function Probe() {
      view = useNotificationQuickActions({ enabled: false, openDirect });
      return null;
    }
    const current = (): NotificationQuickActionsView => {
      if (view === null) throw new Error('sonde non montée');
      return view;
    };
    await mounter.mount(<Probe />);
    await act(async () => {
      void current().perform({ kind: 'write', userId: 'u-awa' }, notification);
      await Promise.resolve();
    });
    expect(current().writingId).toBe('u-awa');
    mounter.unmountAll();
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      gate.release?.({ ok: false });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
    }
    expect(current().writingId).toBe('u-awa');
  });
});
