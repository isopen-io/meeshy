import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import { sessionStore } from '@/lib/api/session';
import { kernelOffer } from '@/lib/kernel/kernel-offer';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { settle } from '@/test-support/kernel-bench';

import { useOwnMedia } from './composer-own-media';

const mounter = createActMounter();
const before = sessionStore.getState().session;
beforeAll(() => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(async () => {
  await mounter.unmountAll();
  mediaLibraryAvailability.learnServed();
  sessionStore.setState({ session: before });
});
afterAll(() => releaseHappyDomIfRegistered());

const Probe = () => <output>{useOwnMedia({ isOpen: true, pending: [], onJoin: () => undefined, onLeave: () => undefined }).tile === undefined ? 'absente' : 'offerte'}</output>;

const shown = async (status: 'authenticated' | 'anonymous'): Promise<string | null> => {
  sessionStore.setState({ session: { status, user: { id: 'u1' } } as never });
  return (await mounter.mount(<Probe />)).textContent;
};

const Panel = () => {
  const own = useOwnMedia({ isOpen: true, pending: [], onJoin: () => undefined, onLeave: () => undefined });
  return own.panel === null ? <button type="button" data-composer-source="meeshy" onClick={own.tile?.onRequest} /> : <>{own.panel}</>;
};

describe('la tuile « Meeshy » du panneau d’ajout (#21489)', () => {
  test('un compte la voit, un invité non, une passerelle sans Scènes non plus', async () => {
    expect([await shown('authenticated'), await shown('anonymous')]).toEqual(['offerte', 'absente']);
    mediaLibraryAvailability.learnAbsent();
    expect(await shown('authenticated')).toBe('absente');
  });

  test('sans Scènes mais avec un Kernel servi, elle se montre dès que la passerelle l’a dit', async () => {
    const asked: string[] = [];
    let isServed = false;
    const undo = [stubGlobal(kernelOffer, 'isOffered', () => isServed), stubGlobal(kernelOffer, 'prepare', async () => { asked.push('kernel'); isServed = true; })];
    mediaLibraryAvailability.learnAbsent();
    const host = await mounter.mount(<Probe />);
    await act(async () => sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u1' } } as never }));
    expect([host.textContent, asked]).toEqual(['offerte', ['kernel']]);
    undo.forEach((restore) => restore());
  });

  test('revenir du panneau rend le focus à sa tuile', async () => {
    const rendre = stubGlobal(globalThis, 'fetch', async () => Response.json({ success: true, data: [] }));
    const host = await mounter.mount(<Panel />);
    await act(async () => sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u1' } } as never }));
    await mounter.click(host.querySelector('button'));
    for (let turn = 0; turn < 200 && host.querySelector('[data-kernel-action="own-media-back"]') === null; turn += 1) await act(() => settle(5));
    await mounter.click(host.querySelector('[data-kernel-action="own-media-back"]'));
    expect(document.activeElement).toBe(host.querySelector('[data-composer-source="meeshy"]'));
    rendre();
  });
});
