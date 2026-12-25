import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { KernelTextProvider } from './kernel-parts';
import { KERNEL_PAGE, NextPage, useKernelWindow } from './kernel-paging';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

function List({ of, total }: { readonly of: string; readonly total: number }) {
  const { shown, more } = useKernelWindow(Array.from({ length: total }, (_, index) => index), of);
  return (
    <KernelTextProvider value={kernelTextOf('fr')}>
      <output>{shown.length}</output>
      {more === null ? null : <NextPage key={shown.length} isLoading={false} onReach={more} />}
    </KernelTextProvider>
  );
}

test('la grille grandit d’une page quand sa fin paraît, jusqu’au bout, et repart de zéro sous une autre puce (#24423)', async () => {
  const host = await mounter.mount(<List of="RECENTS" total={KERNEL_PAGE * 2 + 5} />);
  const count = (): number => Number(host.querySelector('output')?.textContent);
  const more = (): HTMLElement | null => host.querySelector('[data-scene-end] button');
  expect(count()).toBe(KERNEL_PAGE);
  await mounter.click(more());
  await mounter.click(more());
  expect([count(), more()]).toEqual([KERNEL_PAGE * 2 + 5, null]);
  const other = await mounter.mount(<List of="IMAGE" total={3} />);
  expect(other.querySelector('output')?.textContent).toBe('3');
});
