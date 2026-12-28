import { afterAll, beforeAll, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from './happy-dom-environment';

beforeAll(() => ensureHappyDomRegistered());
afterAll(releaseHappyDomIfRegistered);

test('le lecteur de fixture ne prend pas la langue de happy-dom, même importé une fois le DOM posé', async () => {
  expect(navigator.language).toBe('en-US');
  const { READER_LANGUAGES } = await import('@/lib/reader');
  expect(READER_LANGUAGES).toEqual(['fr']);
});
