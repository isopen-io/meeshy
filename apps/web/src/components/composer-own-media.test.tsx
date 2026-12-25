import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { mediaLibraryAvailability } from '@/lib/api/media-library-availability';
import { sessionStore } from '@/lib/api/session';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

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

describe('la tuile « Meeshy » du panneau d’ajout (#21489)', () => {
  test('un compte la voit, un invité non, une passerelle sans Scènes non plus', async () => {
    expect([await shown('authenticated'), await shown('anonymous')]).toEqual(['offerte', 'absente']);
    mediaLibraryAvailability.learnAbsent();
    expect(await shown('authenticated')).toBe('absente');
  });
});
