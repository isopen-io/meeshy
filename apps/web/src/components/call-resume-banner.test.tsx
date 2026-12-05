import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ACTIVE_CALL_QUERY_KEY } from '@/lib/api/call-sessions';
import { FIXTURE_ACTIVE_CALL_KEY, FIXTURE_LIVE_CALL_ID } from '@/lib/api/fixtures-calls';
import { appQueryClient } from '@/lib/api/query-client';
import { callActions } from '@/lib/calls/call-actions';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import CallResumeBanner from './call-resume-banner';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem(FIXTURE_ACTIVE_CALL_KEY);
  appQueryClient.removeQueries({ queryKey: ACTIVE_CALL_QUERY_KEY });
  installHapticsDriver(null);
});

const settle = async () => {
  for (let round = 0; round < 6; round += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
};

const mount = async () => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<CallResumeBanner />));
  await settle();
};

const banner = () => container.querySelector<HTMLButtonElement>('[data-call-resume]');

describe('« Reprendre l’appel » se pose en verre et répond au doigt (#21935)', () => {
  test('la bannière est en verre du kit, s’enfonce et vibre avant de rejoindre', async () => {
    localStorage.setItem(FIXTURE_ACTIVE_CALL_KEY, FIXTURE_LIVE_CALL_ID);
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const joined: string[] = [];
    const original = callActions.join;
    Object.assign(callActions, { join: (request: { readonly callId: string }) => joined.push(request.callId) });
    await mount();
    const button = banner();
    expect(button).not.toBeNull();
    expect(button?.className.split(' ')).toContain('call-press');
    expect(button?.className.split(' ')).toContain('glass-tone');
    expect(button?.style.backgroundColor).toBe('');
    act(() => button?.click());
    expect(cues).toEqual(['medium']);
    Object.assign(callActions, { join: original });
    expect(joined).toEqual([FIXTURE_LIVE_CALL_ID]);
  });

  test('elle arrive en fondu, et repart de même quand l’appel n’est plus à reprendre', async () => {
    localStorage.setItem(FIXTURE_ACTIVE_CALL_KEY, FIXTURE_LIVE_CALL_ID);
    const played: Keyframe[][] = [];
    const saved = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: (frames: Keyframe[]) => (played.push(frames), { finished: new Promise(() => undefined), cancel: () => undefined }) });
    await mount();
    expect(played.some((frames) => frames[0]?.opacity === 0)).toBe(true);
    localStorage.removeItem(FIXTURE_ACTIVE_CALL_KEY);
    act(() => appQueryClient.setQueryData(ACTIVE_CALL_QUERY_KEY, null));
    await settle();
    expect(played.some((frames) => frames[0]?.opacity === 1 && frames[1]?.opacity === 0)).toBe(true);
    expect(banner()).not.toBeNull();
    if (saved === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    else Object.defineProperty(HTMLElement.prototype, 'animate', saved);
  });
});
