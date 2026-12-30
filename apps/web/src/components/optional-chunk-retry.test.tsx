import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { retryableChunk } from '@/lib/view/retryable-chunk';

import { COMEBACK_DELAYS_MS, OptionalChunk } from './optional-chunk';

/**
 * UN CHROME OPTIONNEL DONT LE CHUNK A ÉCHOUÉ HORS LIGNE REVIENT AU RETOUR DU RÉSEAU (#12914) — `lazy()` garde le
 * rejet de son `import()` jusqu'au rechargement de la page : sans oublier ce rejet, la pastille de synchronisation,
 * dont le rôle est de servir pendant une coupure, reste absente même une fois le réseau revenu.
 *
 * Contrat testé : la vue d'un `retryableChunk(load)` se rend dans un `OptionalChunk` ordinaire ; l'échec affiché, le
 * premier `online` — ou la prochaine montée — retente, sans jamais relancer un chargement en vol ni un succès.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  unmountAll();
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
};

const sansBruit = async (run: () => Promise<void>): Promise<void> => {
  const silenced = console.error;
  console.error = () => undefined;
  try {
    await run();
  } finally {
    console.error = silenced;
  }
};

const goOnline = async (): Promise<void> => {
  await act(async () => {
    window.dispatchEvent(new Event('online'));
  });
  await settle();
};

describe('un chunk optionnel retenté au retour du réseau (#12914)', () => {
  const PresentHost = ({ label }: { readonly label: string }) => <span data-host="">{label}</span>;

  test('rejet puis servi : l’hôte paraît après l’événement online', () =>
    sansBruit(async () => {
      let calls = 0;
      const chunk = retryableChunk<{ readonly label: string }>(() => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/host.js'))
          : Promise.resolve({ default: PresentHost });
      });
      const root = await mount(
        <OptionalChunk failed={<span data-failed="">absent</span>}>
          <chunk.View label="présent" />
        </OptionalChunk>,
      );
      await settle();

      expect(calls).toBe(1);
      expect(root.querySelector('[data-host]')).toBeNull();
      expect(root.querySelector('[data-failed]')?.textContent).toBe('absent');

      await goOnline();

      expect(calls).toBe(2);
      expect(root.querySelector('[data-host]')?.textContent).toBe('présent');
      expect(root.querySelector('[data-failed]')).toBeNull();
    }));

  test('online pendant un chargement en vol ne relance pas le chargeur', () =>
    sansBruit(async () => {
      let calls = 0;
      let arrive: (module: { readonly default: typeof PresentHost }) => void = () => undefined;
      const chunk = retryableChunk<{ readonly label: string }>(() => {
        calls += 1;
        return new Promise<{ readonly default: typeof PresentHost }>((resolve) => {
          arrive = resolve;
        });
      });
      const root = await mount(
        <OptionalChunk>
          <chunk.View label="présent" />
        </OptionalChunk>,
      );
      await settle();

      expect(calls).toBe(1);
      expect(root.querySelector('[data-host]')).toBeNull();

      await goOnline();

      expect(calls).toBe(1);
      expect(root.querySelector('[data-host]')).toBeNull();

      await act(async () => {
        arrive({ default: PresentHost });
      });
      await settle();

      expect(calls).toBe(1);
      expect(root.querySelector('[data-host]')?.textContent).toBe('présent');
    }));

  test('online après succès ne relance pas et ne remonte pas l’hôte', async () => {
    let calls = 0;
    const chunk = retryableChunk<{ readonly label: string }>(() => {
      calls += 1;
      return Promise.resolve({ default: PresentHost });
    });
    const root = await mount(
      <OptionalChunk>
        <chunk.View label="présent" />
      </OptionalChunk>,
    );
    await settle();

    expect(calls).toBe(1);
    const first = root.querySelector('[data-host]');
    expect(first?.textContent).toBe('présent');

    await goOnline();

    expect(calls).toBe(1);
    expect(root.querySelector('[data-host]')).toBe(first);
  });

  test('le réseau à peine revenu refuse encore le fichier : la reprise se retente sans second événement', () =>
    sansBruit(async () => {
      let calls = 0;
      const chunk = retryableChunk<{ readonly label: string }>(() => {
        calls += 1;
        return calls < 3
          ? Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/host.js'))
          : Promise.resolve({ default: PresentHost });
      });
      const root = await mount(
        <OptionalChunk failed={<span data-failed="">absent</span>}>
          <chunk.View label="présent" />
        </OptionalChunk>,
      );
      await settle();

      expect(calls).toBe(1);

      await goOnline();
      await settle();

      expect(calls).toBe(3);
      expect(root.querySelector('[data-host]')?.textContent).toBe('présent');
      expect(root.querySelector('[data-failed]')).toBeNull();
    }));

  test('un fichier qui ne vient toujours pas : les reprises s’arrêtent, puis l’online suivant recommence', () =>
    sansBruit(async () => {
      let calls = 0;
      let served = false;
      const chunk = retryableChunk<{ readonly label: string }>(() => {
        calls += 1;
        return served ? Promise.resolve({ default: PresentHost }) : Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/host.js'));
      });
      const root = await mount(
        <OptionalChunk>
          <chunk.View label="présent" />
        </OptionalChunk>,
      );
      await settle();
      await goOnline();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, COMEBACK_DELAYS_MS.reduce((sum, delay) => sum + delay, 100)));
      });

      expect(calls).toBe(2 + COMEBACK_DELAYS_MS.length);
      await settle();
      expect(calls).toBe(2 + COMEBACK_DELAYS_MS.length);
      expect(root.querySelector('[data-host]')).toBeNull();

      served = true;
      await goOnline();

      expect(root.querySelector('[data-host]')?.textContent).toBe('présent');
    }));

  test('démonté pendant une reprise en attente, plus rien ne se charge', () =>
    sansBruit(async () => {
      let calls = 0;
      const chunk = retryableChunk<{ readonly label: string }>(() => {
        calls += 1;
        return Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/host.js'));
      });
      await mount(
        <OptionalChunk>
          <chunk.View label="présent" />
        </OptionalChunk>,
      );
      await settle();
      await goOnline();
      const before = calls;
      unmountAll();
      await new Promise((resolve) => setTimeout(resolve, COMEBACK_DELAYS_MS.reduce((sum, delay) => sum + delay, 100)));

      expect(calls).toBe(before);
    }));

  test('la prochaine montée retente sans événement online', () =>
    sansBruit(async () => {
      let calls = 0;
      const chunk = retryableChunk<{ readonly label: string }>(() => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/host.js'))
          : Promise.resolve({ default: PresentHost });
      });
      const firstRoot = await mount(
        <OptionalChunk>
          <chunk.View label="présent" />
        </OptionalChunk>,
      );
      await settle();

      expect(calls).toBe(1);
      expect(firstRoot.querySelector('[data-host]')).toBeNull();

      unmountAll();
      const root = await mount(
        <OptionalChunk>
          <chunk.View label="présent" />
        </OptionalChunk>,
      );
      await settle();

      expect(calls).toBe(2);
      expect(root.querySelector('[data-host]')?.textContent).toBe('présent');
    }));

  test('preload charge une fois et sert au montage sans second chargement', async () => {
    let calls = 0;
    const chunk = retryableChunk<{ readonly label: string }>(() => {
      calls += 1;
      return Promise.resolve({ default: PresentHost });
    });
    await chunk.load();
    await chunk.load();

    expect(calls).toBe(1);

    const root = await mount(
      <OptionalChunk>
        <chunk.View label="présent" />
      </OptionalChunk>,
    );
    await settle();

    expect(calls).toBe(1);
    expect(root.querySelector('[data-host]')?.textContent).toBe('présent');
  });
});
