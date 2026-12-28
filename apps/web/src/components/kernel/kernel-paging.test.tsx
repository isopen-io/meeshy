import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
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
  const watched = new Set<() => void>();
  const rendre = stubGlobal(globalThis, 'IntersectionObserver', class {
    constructor(private readonly seen: (entries: readonly { readonly isIntersecting: boolean }[]) => void) {}
    private readonly reach = (): void => this.seen([{ isIntersecting: true }]);
    observe(): void { watched.add(this.reach); }
    disconnect(): void { watched.delete(this.reach); }
  });
  const appears = (): Promise<void> => act(async () => [...watched].forEach((reach) => reach()));
  let change: (of: string) => void = () => undefined;
  const Host = () => {
    const [of, setOf] = useState('RECENTS');
    change = setOf;
    return <List of={of} total={KERNEL_PAGE * 2 + 5} />;
  };
  try {
    const host = await mounter.mount(<Host />);
    const count = (): number => Number(host.querySelector('output')?.textContent);
    const more = (): HTMLElement | null => host.querySelector('[data-scene-end] button');
    expect(count()).toBe(KERNEL_PAGE);
    await appears();
    expect(count()).toBe(KERNEL_PAGE * 2);
    await act(async () => change('IMAGE'));
    expect(count()).toBe(KERNEL_PAGE);
    await mounter.click(more());
    await appears();
    expect([count(), more(), watched.size]).toEqual([KERNEL_PAGE * 2 + 5, null, 0]);
  } finally {
    rendre();
  }
});
