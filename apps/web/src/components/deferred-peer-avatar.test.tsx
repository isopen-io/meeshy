import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { RELATION_LINKS_QUERY_KEY } from '@/lib/api/friends-keys';
import { appQueryClient } from '@/lib/api/query-client';
import { BATTERY_STATES_QUERY_KEY } from '@/lib/battery/battery-live';
import { contentFirst } from '@/lib/view/content-first';
import { loadBatteryCatalog } from '@/lib/i18n-battery-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { fixtureRealtimeSettled } from '@/test-support/fixture-realtime-settled';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * **L'AVATAR D'AUTEUR D'UNE STORY SE PEINT AVANT SES SIGNAUX, ET NE BOUGE PAS QUAND ILS ARRIVENT** (#25659) — la
 * visionneuse ne charge plus la chaîne des signaux (présence, cercle, batterie, humeur, contour) avant son premier
 * média. L'avatar se peint d'abord nu, à sa taille, avec sa photo ; les signaux se posent par-dessus à l'arrivée de
 * leur chunk, sur la MÊME photo : l'`<img>` n'est pas remontée, donc ni les initiales ni un vide ne passent devant.
 * Une instance NEUVE du module rejoue une session où le chunk n'est pas encore là.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const ADA = 'a'.repeat(24);

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadBatteryCatalog('fr');
  await fixtureRealtimeSettled();
  appQueryClient.clear();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
});

const serve = () => {
  appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [{ userId: ADA, effectiveLevel: 'CLOSE', grantedByMe: 'CLOSE' }]);
  appQueryClient.setQueryData(BATTERY_STATES_QUERY_KEY, {
    [ADA]: { userId: ADA, phase: 'low', level: 18, charging: false, lowPower: false, measuredAt: new Date().toISOString(), receivedAt: Date.now() },
  });
};

type DeferredModule = typeof import('./deferred-peer-avatar');
const freshDeferred = (): Promise<DeferredModule> => import(`./deferred-peer-avatar.tsx?arrival=${Math.random()}`) as Promise<DeferredModule>;

const until = async (host: Element, mark: string) => {
  for (let i = 0; i < 300 && host.querySelector(mark) === null; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};

const footprint = (host: Element): string => {
  const root = host.querySelector<HTMLElement>('.avatar-root');
  return `${root?.style.width ?? ''}×${root?.style.height ?? ''}`;
};

describe('l’avatar d’auteur d’une story arrive en deux temps (#25659)', () => {
  test('nu au premier rendu, ses signaux posés à l’arrivée, sur la même photo et dans la même empreinte', async () => {
    serve();
    const { DeferredPeerAvatar } = await freshDeferred();
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<DeferredPeerAvatar presenceKey={ADA} ringRef={null} initials="AD" color="#6366f1" size={44} name="Ada" src="https://cdn.example/ada.jpg" />));
    const before = { photo: host.querySelector('img'), footprint: footprint(host), circle: host.querySelector('[data-avatar-circle]') };

    await until(host, '[data-avatar-circle]');

    expect(before.photo).not.toBe(null);
    expect(before.circle).toBe(null);
    expect(before.footprint).toBe('44px×44px');
    expect(host.querySelector('[data-avatar-circle]')?.getAttribute('data-avatar-circle')).toBe('CLOSE');
    expect(host.querySelector('[data-avatar-battery]')).not.toBe(null);
    expect(host.querySelector('img')).toBe(before.photo);
    expect(footprint(host)).toBe(before.footprint);
    act(() => root.unmount());
    host.remove();
  });

  test('une fois le chunk arrivé, un avatar monté ensuite porte ses signaux dès sa première peinture', async () => {
    serve();
    const { DeferredPeerAvatar } = await freshDeferred();
    const first = await mounter.mount(<DeferredPeerAvatar presenceKey={ADA} ringRef={null} initials="AD" color="#6366f1" size={32} />);
    await until(first, '[data-avatar-circle]');

    const next = await mounter.mount(<DeferredPeerAvatar presenceKey={ADA} ringRef={null} initials="AD" color="#6366f1" size={32} />);

    expect(next.querySelector('[data-avatar-circle]')).not.toBe(null);
  });

  test('sur une story, ses signaux attendent que la route ait montré son contenu', async () => {
    serve();
    const { DeferredPeerAvatar } = await freshDeferred();
    const gate = contentFirst('/story/st-video', () => undefined);
    const host = await mounter.mount(<DeferredPeerAvatar presenceKey={ADA} ringRef={null} initials="AD" color="#6366f1" size={44} gate={gate} />);
    for (let i = 0; i < 10; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    const held = host.querySelector('[data-avatar-circle]');

    gate.release();
    await until(host, '[data-avatar-circle]');

    expect(held).toBe(null);
    expect(host.querySelector('[data-avatar-circle]')).not.toBe(null);
  });

  test('ce que l’hôte pose lui-même prime sur ce qui arrive', async () => {
    serve();
    const { DeferredPeerAvatar } = await freshDeferred();
    const host = await mounter.mount(
      <DeferredPeerAvatar presenceKey={ADA} ringRef={null} initials="AD" color="#6366f1" size={44} circle={{ level: 'FRIEND', icon: '🤝', spoken: 'Ami' }} />,
    );
    await until(host, '[data-avatar-battery]');

    expect(host.querySelector('[data-avatar-circle]')?.getAttribute('data-avatar-circle')).toBe('FRIEND');
  });
});
