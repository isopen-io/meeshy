import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ARRIVAL_MOTION_MS } from '@/lib/view/arrival-motion';
import type { FlagMotionKind } from '@/lib/view/flag-handoff';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ReactionCapsuleSlot } from './reaction-capsule-slot';

/** LE (+) CHANGE DE MESSAGE SANS SAUTER (#25462). */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const slot = (carries: boolean, motion?: FlagMotionKind) => (
  <ReactionCapsuleSlot messageId="m1" carries={carries} flat={false} motion={motion} onReact={() => {}} onExpand={() => {}} />
);

describe('le (+) quitte l’ancien message et paraît sous le nouveau', () => {
  test('l’ancien porteur le garde peint, sans place ni toucher, puis le perd', async () => {
    const host = await mounter.mount(slot(false, 'vanishing'));
    const ghost = host.querySelector<HTMLElement>('[data-capsule-vanishing]');
    expect(ghost?.querySelector('[data-reaction-add]')).not.toBeNull();
    expect(ghost?.style.height).toBe('0px');
    expect(ghost?.hasAttribute('inert')).toBe(true);
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, ARRIVAL_MOTION_MS)));
    expect(host.querySelector('[data-reaction-add]')).toBeNull();
  });

  test('le nouveau porteur le fait paraître en fondu, sous lui', async () => {
    const host = await mounter.mount(slot(true, 'appearing'));
    expect(host.querySelector('[data-reaction-add-for="m1"]')?.classList.contains('thread-flags-appearing')).toBe(true);
  });

  test('sans passage, le (+) est posé d’un coup, et nulle part ailleurs', async () => {
    expect((await mounter.mount(slot(true))).querySelector('.thread-flags-appearing')).toBeNull();
    expect((await mounter.mount(slot(false))).querySelector('[data-reaction-add]')).toBeNull();
  });
});
