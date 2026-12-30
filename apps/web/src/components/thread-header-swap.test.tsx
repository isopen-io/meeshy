import { readFileSync } from 'node:fs';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import type { Conversation } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import type { ActiveMember } from '@/lib/view/top-active-members';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubReducedMotion } from '@/test-support/match-media';

import { ThreadHeader } from './thread-header';

/**
 * SUR TÉLÉPHONE, L'IDENTITÉ ET LES ACTIONS SE CÈDENT LA PLACE EN FONDU (#18324) — celle qui arrive entre déjà en
 * mouvement (`data-thread-expanded`, `data-thread-header-returning`) ; celle qui part s'efface où elle était.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
let reduced = false;
let rendre = () => {};

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/c/c-groupe' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  rendre = stubReducedMotion(() => reduced);
  sessionStore.setState({
    session: { status: 'authenticated', token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER, user: { id: 'u-moi', username: 'moi', displayName: 'Moi' } } as unknown as AuthenticatedSession,
  });
  await loadInterfaceCatalog('fr');
});
afterEach(() => {
  mounter.unmountAll();
  document.querySelectorAll('.layer-leaving-copy').forEach((copy) => copy.remove());
  reduced = false;
});
afterAll(async () => {
  rendre();
  sessionStore.setState({ session: { status: 'anonymous' } });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const CONVERSATION = {
  id: 'c-groupe',
  type: 'group',
  title: 'Équipe Lyon',
  status: 'active',
  visibility: 'private',
  isActive: true,
  memberCount: 12,
  participants: [],
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  unreadCount: 0,
} as unknown as Conversation;

const MEMBERS: readonly ActiveMember[] = [
  { id: 'u-nour', name: 'Nour Haddad', username: 'nour', avatar: undefined, count: 5 },
  { id: 'u-ali', name: 'Ali Ben', username: 'ali', avatar: undefined, count: 3 },
];

const header = (expanded: boolean, activeMembers?: readonly ActiveMember[]) => (
  <ThreadHeader
    title="Équipe Lyon"
    accent="#0ea5e9"
    conversation={CONVERSATION}
    viewerId="u-moi"
    group
    otherUnread={0}
    expanded={expanded}
    onToggleExpanded={() => {}}
    readingMenuRows={[]}
    onSelectReadingMode={() => {}}
    composing={false}
    {...(activeMembers === undefined ? {} : { activeMembers })}
  />
);
const copies = () => [...document.querySelectorAll<HTMLElement>('.layer-leaving-copy')];

describe('l’en-tête du fil échange ses deux grappes (#18324)', () => {
  test('déplié, les actions s’effacent à leur place, inertes, pendant que l’identité arrive', async () => {
    const host = await mounter.mount(header(false));
    const actions = host.querySelector<HTMLElement>('.thread-header-actions');
    if (actions === null) throw new Error('grappe absente');
    actions.getBoundingClientRect = () => new DOMRect(60, 8, 240, 44);

    await mounter.rerender(host, header(true));

    expect(host.querySelector('.thread-header-actions')).toBeNull();
    expect(host.querySelector('[data-thread-expanded]')).not.toBeNull();
    const [copy, ...others] = copies();
    expect(others).toEqual([]);
    expect(copy?.hasAttribute('inert')).toBe(true);
    expect(copy?.style.position).toBe('fixed');
    expect([copy?.style.left, copy?.style.top, copy?.style.width, copy?.style.height]).toEqual(['60px', '8px', '240px', '44px']);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 40));
    });
    expect(copies()).toEqual([]);
  });

  test('replié, c’est l’identité qui s’efface', async () => {
    const host = await mounter.mount(header(true));
    await mounter.rerender(host, header(false));
    expect(copies().map((copy) => copy.textContent)).toEqual([expect.stringContaining('Équipe Lyon')]);
    expect(host.querySelector('.thread-header-actions')).not.toBeNull();
  });

  test('les plus actifs partent avec elle, chacun d’où il était', async () => {
    const host = await mounter.mount(header(true, MEMBERS));
    const stack = host.querySelector<HTMLElement>('[data-active-members]');
    if (stack === null) throw new Error('pile absente');
    stack.getBoundingClientRect = () => new DOMRect(250, 14, 48, 28);
    await mounter.rerender(host, header(false, MEMBERS));
    expect(host.querySelector('[data-active-members]')).toBeNull();
    expect(copies().map((copy) => copy.style.left)).toContain('250px');
    expect(copies().length).toBe(2);
  });

  test('ce que le dépli ajoute entre avec l’identité, et par un fondu seul sous mouvement réduit', () => {
    const css = readFileSync(new URL('../styles/thread-scene.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\[data-thread-expanded\] ~ :is\(\[data-engagement-pill\], \[data-active-members\]\)\s*\{[^}]*animation:\s*thread-header-drop/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*\[data-thread-expanded\] ~ :is\([^}]*animation-name:\s*thread-chrome-fade/);
  });

  test('une grappe que le défilement cachait ne reparaît pas pour s’effacer', async () => {
    const host = await mounter.mount(header(false));
    const actions = host.querySelector<HTMLElement>('.thread-header-actions');
    actions?.style.setProperty('opacity', '0');
    await mounter.rerender(host, header(true));
    expect(copies()).toEqual([]);
  });

  test('quitter le fil ne laisse rien de l’en-tête derrière lui', async () => {
    await mounter.mount(header(true));
    act(() => mounter.unmountAll());
    expect(copies()).toEqual([]);
  });

  test('sous « Réduire les animations », l’échange est immédiat', async () => {
    reduced = true;
    const host = await mounter.mount(header(false));
    await mounter.rerender(host, header(true));
    expect(copies()).toEqual([]);
  });
});
