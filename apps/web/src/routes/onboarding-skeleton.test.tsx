import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import type { HttpRequest } from '@/lib/api/http';
import { sessionStore } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadOnboardingCatalog } from '@/lib/i18n-onboarding-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { harness, signIn } from '@/test-support/onboarding-harness';

import { OnboardingJourney } from './onboarding';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/onboarding' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadOnboardingCatalog('fr'), loadInterfaceCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  sessionStore.getState().clearSession();
});

type Reply = { readonly ok: boolean };

function coldJourney(replies: ReadonlyArray<'hold' | 'fail' | 'serve'>) {
  const { deps } = harness();
  let reads = 0;
  const base = deps.api.transport;
  const request = (async (req: HttpRequest) => {
    const reply = replies[Math.min(reads, replies.length - 1)];
    reads += 1;
    if (reply === 'hold') return new Promise<Reply>(() => undefined);
    if (reply === 'fail') return { ok: false, status: 0, error: 'network' };
    return base.request(req);
  }) as typeof base.request;
  return {
    deps: {
      ...deps,
      queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
      api: { ...deps.api, transport: { ...base, request } },
    },
    reads: () => reads,
  };
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('le squelette des premiers pas respire, et son échec se rattrape sur place', () => {
  test('pendant le chargement, le disque et les lignes pulsent', async () => {
    signIn();
    const { deps } = coldJourney(['hold']);
    const host = await mount(<OnboardingJourney deps={deps} search={new URLSearchParams()} clearSearch={() => undefined} />);
    const shapes = host.querySelectorAll('.onb-skeleton-disc, .onb-skeleton-line');
    expect(shapes.length).toBe(3);
    expect([...shapes].every((shape) => shape.classList.contains('auth-wait-pulse'))).toBe(true);
  });

  test('en échec : la note est une alerte en fondu, « Réessayer » précède « Plus tard » et relit l’état', async () => {
    signIn();
    const journey = coldJourney(['fail', 'serve']);
    const host = await mount(<OnboardingJourney deps={journey.deps} search={new URLSearchParams()} clearSearch={() => undefined} />);
    await settle();
    const note = host.querySelector('.onb-note');
    expect(note?.getAttribute('role')).toBe('alert');
    expect(note?.hasAttribute('data-layer-motion')).toBe(true);
    expect(host.querySelectorAll('.onb-skeleton-disc.auth-wait-pulse').length).toBe(0);
    const buttons = [...host.querySelectorAll('.onb-actions button')].map((b) => text(b));
    expect(buttons).toEqual(['Réessayer', 'Plus tard']);
    const retry = [...host.querySelectorAll('.onb-actions button')].find((b) => text(b) === 'Réessayer');
    expect(retry?.className).toContain('onb-primary');
    await click(retry as HTMLElement);
    for (let tick = 0; tick < 50 && host.querySelector('[data-onb-card]') === null; tick += 1) await settle();
    expect(journey.reads()).toBe(2);
    expect(host.querySelector('[data-onb-card]')?.getAttribute('data-onb-card')).toBe('languages');
  });
});
