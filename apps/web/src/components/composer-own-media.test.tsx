import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import { sessionStore } from '@/lib/api/session';
import { setInterfaceLanguage } from '@/lib/interface-language';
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

const message = { text: '', onText: () => undefined };
const Probe = () => <output>{useOwnMedia({ isOpen: true, canBrowse: true, pending: [], message, onJoin: () => undefined, onLeave: () => undefined, onClose: () => undefined }).tile === undefined ? 'absente' : 'offerte'}</output>;

const shown = async (status: 'authenticated' | 'anonymous'): Promise<string | null> => {
  sessionStore.setState({ session: { status, user: { id: 'u1' } } as never });
  return (await mounter.mount(<Probe />)).textContent;
};

const Panel = () => {
  const own = useOwnMedia({ isOpen: true, canBrowse: true, pending: [], message, onJoin: () => undefined, onLeave: () => undefined, onClose: () => undefined });
  return own.panel === null ? <button type="button" data-composer-source="meeshy" onClick={own.tile?.onRequest} /> : <>{own.panel}</>;
};

describe('la tuile « Meeshy » du panneau d’ajout (#21489)', () => {
  test('un compte la voit, même sur une passerelle sans Scènes : ses conversations y sont ; un invité non (#23089)', async () => {
    expect([await shown('authenticated'), await shown('anonymous')]).toEqual(['offerte', 'absente']);
    mediaLibraryAvailability.learnAbsent();
    expect(await shown('authenticated')).toBe('offerte');
  });

  test('le panneau parle la langue du moment, ouvert ou rouvert', async () => {
    const rendre = stubGlobal(globalThis, 'fetch', async () => Response.json({ success: true, data: [] }));
    sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u1' } } as never });
    const opened = async (): Promise<() => string | null | undefined> => {
      const host = await mounter.mount(<Panel />);
      await mounter.click(host.querySelector('button'));
      return () => host.querySelector('[data-kernel-action="own-media-back"]')?.getAttribute('aria-label');
    };
    const speaks = async (name: () => string | null | undefined, expected: string): Promise<void> => {
      for (let turn = 0; turn < 200 && name() !== expected; turn += 1) await act(() => settle(5));
      expect(name()).toBe(expected);
    };
    try {
      const name = await opened();
      await speaks(name, 'Retour');
      await act(() => setInterfaceLanguage('de'));
      await speaks(name, 'Zurück');
      await mounter.unmountAll();
      await speaks(await opened(), 'Zurück');
    } finally {
      await act(() => setInterfaceLanguage('fr'));
      rendre();
    }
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
