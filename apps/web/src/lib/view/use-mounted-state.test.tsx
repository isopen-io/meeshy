import { StrictMode, act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useMountedState } from './use-mounted-state';

const { mount, unmountAll } = createActMounter();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => unmountAll());
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let write: (next: number) => void = () => undefined;
function Probe() {
  const [value, setValue] = useMountedState(1);
  write = setValue;
  return <p>{value}</p>;
}

describe('useMountedState (#22338)', () => {
  test('monté, sous StrictMode compris, il écrit comme useState', async () => {
    const host = await mount(<StrictMode><Probe /></StrictMode>);
    act(() => write(2));
    expect(host.textContent).toBe('2');
  });

  test('démonté, une écriture tardive ne programme aucun rendu, même sans window', async () => {
    await mount(<Probe />);
    unmountAll();
    const realWindow = globalThis.window;
    delete (globalThis as { window?: unknown }).window;
    try {
      expect(() => write(3)).not.toThrow();
    } finally {
      (globalThis as { window?: unknown }).window = realWindow;
    }
  });
});
