import { StrictMode, act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { DeviceTranslationConsent } from './consent';
import { useDeviceTranslationSetting } from './use-device-translation-setting';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle, click } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => unmountAll());
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

/** Un consentement de témoin : ce qu'il tient, et ce qu'on lui a demandé. */
const consentHeldBy = (initial: boolean, options: { readonly refuses?: boolean } = {}) => {
  const calls: string[] = [];
  let value = initial;
  const consent: DeviceTranslationConsent = {
    granted: () => value,
    grant: () => {
      calls.push('grant');
      if (options.refuses !== true) value = true;
    },
    revoke: () => {
      calls.push('revoke');
      value = false;
    },
  };
  return { calls, load: async () => consent };
};

function Probe({ load }: { readonly load: Parameters<typeof useDeviceTranslationSetting>[0] }) {
  const toggle = useDeviceTranslationSetting(load);
  return <button type="button" data-ready={String(toggle.ready)} data-enabled={String(toggle.enabled)} onClick={() => toggle.onToggle(!toggle.enabled)} />;
}

const state = (host: HTMLElement): string => {
  const button = host.querySelector('button');
  return `${button?.getAttribute('data-ready')}/${button?.getAttribute('data-enabled')}`;
};

describe('useDeviceTranslationSetting — l’accord de l’appareil, lu et posé à la demande (#9898)', () => {
  test('pas prêt tant que l’accord n’est pas lu ; puis il dit ce que l’appareil tient', async () => {
    const held = consentHeldBy(true);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host = await mount(
      <Probe
        load={async () => {
          await gate;
          return held.load();
        }}
      />,
    );
    expect(state(host)).toBe('false/false');
    release();
    await settle();
    expect(state(host)).toBe('true/true');
  });

  test('sans accord, la bascule est prête et éteinte', async () => {
    const host = await mount(<Probe load={consentHeldBy(false).load} />);
    expect(state(host)).toBe('true/false');
  });

  test('l’allumer pose l’accord ; l’éteindre le retire', async () => {
    const held = consentHeldBy(false);
    const host = await mount(<Probe load={held.load} />);
    await click(host.querySelector('button'));
    expect(state(host)).toBe('true/true');
    await click(host.querySelector('button'));
    expect(state(host)).toBe('true/false');
    expect(held.calls).toEqual(['grant', 'revoke']);
  });

  test('un stockage qui refuse l’accord : la bascule revient à ce que l’appareil tient vraiment', async () => {
    const held = consentHeldBy(false, { refuses: true });
    const host = await mount(<Probe load={held.load} />);
    await click(host.querySelector('button'));
    expect(state(host)).toBe('true/false');
  });

  test('un module qui ne se charge pas laisse la bascule posée mais inerte, sans rien remonter', async () => {
    const host = await mount(
      <Probe
        load={async () => {
          throw new Error('chunk introuvable');
        }}
      />,
    );
    expect(state(host)).toBe('false/false');
  });

  test('un écran quitté avant la lecture ne change plus d’état', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = consentHeldBy(true);
    await mount(
      <Probe
        load={async () => {
          await gate;
          return held.load();
        }}
      />,
    );
    unmountAll();
    release();
    await settle();
  });
});

/**
 * #22338 — `onToggle` distribue une fermeture `.then/.catch(load())` qui pose
 * `setGranted` après l'import différé. L'effet de lecture est gardé, pas
 * `onToggle` : sans drapeau, un chargement résolu ou rejeté après le
 * démontage programme un rendu sur un écran parti (`delete window`).
 */
describe('useDeviceTranslationSetting — bascule résolue après démontage (#22338)', () => {
  function deferred<T>(): {
    readonly promise: Promise<T>;
    readonly resolve: (value: T) => void;
    readonly reject: (reason: unknown) => void;
  } {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  /** Le premier `load` (lecture) répond aussitôt ; le second (`onToggle`) attend la porte. */
  function loadGatedByToggle(held: ReturnType<typeof consentHeldBy>, gate: { readonly promise: Promise<unknown> }): () => Promise<DeviceTranslationConsent> {
    let calls = 0;
    return async () => {
      calls += 1;
      if (calls > 1) await gate.promise;
      return held.load();
    };
  }

  function Capture({ load }: { readonly load: Parameters<typeof useDeviceTranslationSetting>[0] }) {
    const view = useDeviceTranslationSetting(load);
    return <button type="button" data-enabled={String(view.enabled)} onClick={() => view.onToggle(!view.enabled)} />;
  }

  test('sous StrictMode, la bascule allume l’accord', async () => {
    const held = consentHeldBy(false);
    const host = await mount(
      <StrictMode>
        <Capture load={held.load} />
      </StrictMode>,
    );
    await click(host.querySelector('button'));
    expect(host.querySelector('button')?.getAttribute('data-enabled')).toBe('true');
    expect(held.calls).toEqual(['grant']);
  });

  test('le choix d’une personne partie avant la fin est quand même tenu par l’appareil', async () => {
    const held = consentHeldBy(false);
    const gate = deferred<unknown>();
    const host = await mount(<Capture load={loadGatedByToggle(held, gate)} />);
    await act(async () => {
      host.querySelector('button')?.click();
    });
    /* Optimiste : la bascule a déjà tourné, le chargement est en vol. */
    expect(host.querySelector('button')?.getAttribute('data-enabled')).toBe('true');
    unmountAll();
    gate.resolve(undefined);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    /* Le drapeau ne tait que le rendu : retirer ou donner son accord puis
       quitter l'écran aussitôt ne perd pas le choix. */
    expect(held.calls).toEqual(['grant']);
  });

  test('un chargement rejeté après le démontage ne programme AUCUN rendu, même sans window', async () => {
    const held = consentHeldBy(false);
    const gate = deferred<unknown>();
    const host = await mount(<Capture load={loadGatedByToggle(held, gate)} />);
    await act(async () => {
      host.querySelector('button')?.click();
    });
    unmountAll();
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      gate.reject(new Error('chunk introuvable'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
    }
    expect(held.calls).toEqual([]);
  });
});
