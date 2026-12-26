import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelOffer } from '@/lib/kernel/kernel-offer';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useKernelLinkDoor } from './use-kernel-link-door';

const mounter = createActMounter();
const { prepare, keepsLinks } = kernelOffer;
beforeAll(() => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(async () => {
  await mounter.unmountAll();
  Object.assign(kernelOffer, { prepare, keepsLinks });
});
afterAll(() => releaseHappyDomIfRegistered());

const Host = () => {
  const kernel = useKernelLinkDoor();
  return (
    <>
      <button type="button" onClick={kernel.prepare} />
      <output>{kernel.door?.label ?? 'absente'}</output>
    </>
  );
};

/** Ce que dit la porte avant qu'on la prépare, puis après. */
async function around(keeps: boolean): Promise<readonly (string | null | undefined)[]> {
  let asked = 0;
  Object.assign(kernelOffer, { prepare: async () => void (asked += 1), keepsLinks: () => keeps });
  const host = await mounter.mount(<Host />);
  const said = (): string | null | undefined => host.querySelector('output')?.textContent;
  const before = said();
  expect(asked).toBe(0);
  await mounter.click(host.querySelector('button'));
  for (let turn = 0; turn < 100 && asked === 0; turn += 1) await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  return [before, said()];
}

test('la porte d’un lien n’existe que devant une passerelle qui sait le garder, et ne se demande qu’en ouvrant le menu (#26059)', async () => {
  expect(await around(true)).toEqual(['absente', 'Ajouter au Kernel']);
  expect(await around(false)).toEqual(['absente', 'absente']);
});
