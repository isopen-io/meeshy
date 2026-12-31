import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { ComposeLanguage } from './use-compose-language';
import { useComposeLanguageQuestion, type ComposeLanguageGate } from './use-compose-language-question';

/**
 * #22338 — `ask()` distribue une fermeture `.then(loadEverything)` qui pose
 * `setAsked` après l'import différé. `loadEverything` n'est pas injectable :
 * le témoin démonte donc synchroniquement, avant que l'import ne se résolve,
 * puis laisse la promesse se résoudre sans `window` (trace de la CI). Le cas
 * monté sous StrictMode prouve que la question finit par être posée.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const compose: ComposeLanguage = {
  language: 'fr',
  source: 'chosen',
  setText: () => undefined,
  choose: () => undefined,
  question: () => 'en',
  noteAnswered: () => undefined,
  noteSent: () => undefined,
};

function mountGate(strict: boolean): { readonly current: () => ComposeLanguageGate } {
  let latest: ComposeLanguageGate | null = null;
  function Probe() {
    latest = useComposeLanguageQuestion(compose, 'message');
    return <>{latest.question}</>;
  }
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(strict ? <StrictMode>{<Probe />}</StrictMode> : <Probe />);
  });
  return {
    current: () => {
      if (latest === null) throw new Error('sonde non montée');
      return latest;
    },
  };
}

describe('useComposeLanguageQuestion — question posée après démontage (#22338)', () => {
  test('sous StrictMode, ask() finit par poser la question', async () => {
    const probe = mountGate(true);
    const sent: string[] = [];
    act(() => {
      probe.current().ask('Hello world', (language) => sent.push(language));
    });
    expect(probe.current().question).toBeNull();
    for (let attempt = 0; attempt < 30 && probe.current().question === null; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    expect(probe.current().question).not.toBeNull();
    expect(sent).toEqual([]);
  });

  test('une question résolue après le démontage ne programme AUCUN rendu, même sans window', async () => {
    const probe = mountGate(false);
    const sent: string[] = [];
    act(() => {
      probe.current().ask('Hello world', (language) => sent.push(language));
    });
    act(() => {
      root.unmount();
    });
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
    }
    expect(sent).toEqual([]);
    expect(probe.current().question).toBeNull();
  });
});
