import { act } from 'react';
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { setInterfaceLanguage } from '@/lib/interface-language';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { settle } from '@/test-support/kernel-bench';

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

test('la porte des réglages suit la langue du moment, même quand ses phrases n’étaient pas encore là', async () => {
  const { default: KernelEntryRow, prepareKernelEntry } = await import('./kernel-entry');
  await prepareKernelEntry('fr');
  const isServed = () => Promise.resolve(true);
  const host = await mounter.mount(<KernelEntryRow isServed={isServed} />);
  const summary = (): string => host.querySelector('[data-settings-kernel]')?.textContent ?? '';
  try {
    expect(summary()).toContain('Un coffre chiffré');
    await act(() => setInterfaceLanguage('it'));
    for (let turn = 0; turn < 200 && !summary().includes('cassaforte'); turn += 1) await act(() => settle(5));
    expect(summary()).toContain('cassaforte');
  } finally {
    await act(() => setInterfaceLanguage('fr'));
  }
});
