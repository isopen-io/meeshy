import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useDeviceTranslationCapability } from './use-device-translation-capability';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => unmountAll());
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const seen: string[] = [];
function Probe({ probe }: { readonly probe: () => Promise<'available' | 'unavailable'> }) {
  seen.push(useDeviceTranslationCapability(probe));
  return null;
}

describe('useDeviceTranslationCapability', () => {
  test('indisponible tant que la sonde n’a pas répondu, puis ce qu’elle dit', async () => {
    seen.length = 0;
    const probe = () => Promise.resolve<'available'>('available');
    await mount(<Probe probe={probe} />);
    await settle();
    expect(seen[0]).toBe('unavailable');
    expect(seen.at(-1)).toBe('available');
  });

  test('une sonde qui échoue laisse « indisponible »', async () => {
    seen.length = 0;
    const probe = () => Promise.reject<'available'>(new Error('boom'));
    await mount(<Probe probe={probe} />);
    await settle();
    expect(seen.at(-1)).toBe('unavailable');
  });
});
