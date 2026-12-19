import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PersonSummary } from '@/lib/api/friend-requests';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FriendsSkeleton, PersonRow } from './conversation-new-person';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let mounted: { readonly host: HTMLDivElement; readonly root: Root } | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  if (mounted === null) return;
  const { host, root } = mounted;
  act(() => root.unmount());
  host.remove();
  mounted = null;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mount = (node: React.ReactNode): HTMLDivElement => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted = { host, root };
  act(() => root.render(node));
  return host;
};

const person = (overrides: Partial<PersonSummary> = {}): PersonSummary => ({
  id: 'u1',
  username: 'jdoe',
  displayName: 'Jane Doe',
  avatar: null,
  ...overrides,
});

const row = (props: { readonly who: PersonSummary; readonly blocked?: boolean; readonly onPick?: (id: string) => void }) => (
  <ul>
    <PersonRow person={props.who} disabled={false} opening={false} blocked={props.blocked ?? false} onPick={props.onPick ?? (() => {})} />
  </ul>
);

describe('PersonRow — le nom et le pseudo se lisent, comme iOS (#21704)', () => {
  test('un nom affiché porte son @pseudo sur une seconde ligne, lue par le nom accessible', () => {
    const host = mount(row({ who: person() }));
    const button = host.querySelector('button') as HTMLButtonElement;
    expect(host.querySelector('[data-person-name]')?.textContent).toBe('Jane Doe');
    expect(host.querySelector('[data-person-handle]')?.textContent).toBe('@jdoe');
    expect(button.getAttribute('aria-label')).toBe('Jane Doe, @jdoe');
  });

  test('sans nom affiché, le pseudo se dit une fois', () => {
    const host = mount(row({ who: person({ displayName: null }) }));
    expect(host.querySelector('[data-person-name]')?.textContent).toBe('jdoe');
    expect(host.querySelector('[data-person-handle]')).toBeNull();
  });
});

describe('PersonRow — une personne bloquée ne s’ouvre pas (#21704)', () => {
  test('la rangée est désactivée, dit « Bloqué » et le nom accessible le lit', () => {
    const picked: string[] = [];
    const host = mount(row({ who: person(), blocked: true, onPick: (id) => picked.push(id) }));
    const button = host.querySelector('button') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(host.querySelector('[data-person-blocked]')?.textContent).toBe('Bloqué');
    expect(button.getAttribute('aria-label')).toBe('Jane Doe, @jdoe, Bloqué');
    act(() => button.click());
    expect(picked).toEqual([]);
  });
});

describe('FriendsSkeleton — l’attente à froid a la géométrie des rangées (#21704)', () => {
  test('six rangées squelettes, occupées et nommées par le libellé de chargement, sans texte visible', () => {
    const host = mount(<FriendsSkeleton />);
    const busy = host.querySelector('[aria-busy="true"]');
    expect(busy?.getAttribute('aria-label')).toBe('Chargement de vos amis…');
    expect(host.querySelectorAll('[data-person-skeleton]').length).toBe(6);
    expect(host.querySelectorAll('[data-kit-skeleton][data-shape="circle"]').length).toBe(6);
    expect((host.textContent ?? '').trim()).toBe('');
  });
});
