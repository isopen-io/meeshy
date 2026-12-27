import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

const mounter = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

test('la porte des réglages ne paraît que si la passerelle sert le Kernel', async () => {
  const { default: KernelEntryRow, prepareKernelEntry } = await import('./kernel-entry');
  const { currentInterfaceLanguage } = await import('@/lib/interface-language');
  await prepareKernelEntry(currentInterfaceLanguage());
  const doors = [];
  for (const served of [true, false]) {
    const isServed = () => Promise.resolve(served);
    const host = await mounter.mount(<KernelEntryRow isServed={isServed} />);
    doors.push(host.querySelector('[data-settings-kernel]')?.getAttribute('href') ?? null);
  }
  expect(doors).toEqual(['/kernel', null]);
});
