import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from 'bun:test';
import { act } from 'react';

import { apiDeps } from '@/lib/api/deps';
import type { HttpTransport } from '@/lib/api/http';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { LINK_ANNOUNCE_MS } from '@/lib/links/link-copy';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import LinksScreen from './links';
import { LinksCodeSheet } from './links-code-sheet';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();
const copied: string[] = [];

/* LA SOURCE RÉELLE, réseau muet : celle des fixtures sert un lecteur constant (`VIEWER_HANDLE`), et ce témoin prouve
   que le lien copié porte le pseudo du compte CONNECTÉ. */
const deps = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const FIXTURES = { source: apiDeps.source, transport: apiDeps.transport };

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr')]);
  deps.source = 'gateway';
  deps.transport = { request: () => new Promise<never>(() => undefined) } as unknown as HttpTransport;
  ensureHappyDomRegistered({ url: 'http://localhost/links' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
  sessionStore.setState({
    session: { status: 'authenticated', token: 'jwt', sessionToken: 's', expiresAt: Number.MAX_SAFE_INTEGER, user: { id: 'u1', username: 'aissa', displayName: 'Aïssa' } } as unknown as AuthenticatedSession,
  });
});
afterAll(async () => {
  Object.assign(deps, FIXTURES);
  sessionStore.setState({ session: { status: 'anonymous' } });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  jest.useRealTimers();
  unmountAll();
});

const ANNOUNCE_EXIT_WAIT_MS = 400;
const announcement = (host: ParentNode) => host.querySelector('[data-links-announcement]')?.textContent ?? null;

describe('copier mon lien de profil depuis la face Liens', () => {
  test('la copie se dit avec les mots des autres liens, puis l’annonce s’efface', async () => {
    const host = await mount(<LinksScreen />);
    const button = host.querySelector<HTMLButtonElement>('[data-links-profile-action="copy"] button');
    expect(button).not.toBeNull();
    jest.useFakeTimers();
    await act(async () => {
      button?.click();
      for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    });
    expect(copied.at(-1)).toBe('https://meeshy.me/@aissa');
    expect(announcement(host)).toBe('Lien copié');
    act(() => jest.advanceTimersByTime(LINK_ANNOUNCE_MS + 50));
    act(() => jest.advanceTimersByTime(ANNOUNCE_EXIT_WAIT_MS));
    expect(announcement(host)).toBe('');
  });

  test('le lien suit le compte connecté, jamais une constante', async () => {
    const before = sessionStore.getState().session;
    sessionStore.setState({ session: { ...before, user: { id: 'u2', username: 'noor', displayName: 'Noor' } } as unknown as AuthenticatedSession });
    const host = await mount(<LinksScreen />);
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-links-profile-action="copy"] button')?.click();
      for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    });
    sessionStore.setState({ session: before });
    expect(copied.at(-1)).toBe('https://meeshy.me/@noor');
  });
});

describe('la feuille du QR agrandi', () => {
  test('c’est la feuille du kit : une seule fermeture, la croix, et le titre nomme le code', async () => {
    await mount(<LinksCodeSheet language="fr" url="https://meeshy.me/@aissa" onClose={() => undefined} />);
    const sheet = document.querySelector('dialog[data-links-code-sheet]');
    expect(sheet).not.toBeNull();
    expect(sheet?.querySelectorAll('button').length).toBe(1);
    expect(sheet?.querySelector('[data-sheet-close]')).not.toBeNull();
    expect(sheet?.querySelector('[data-sheet-title]')?.textContent).toBe('Mon QR de profil');
  });

  test('elle dit les visites du jour quand le serveur les sert, et rien sinon', async () => {
    const today = () => document.querySelector('[data-links-code-today]')?.textContent ?? null;
    await mount(<LinksCodeSheet language="fr" url="https://meeshy.me/@aissa" onClose={() => undefined} />);
    expect(today()).toBeNull();
    unmountAll();
    await mount(<LinksCodeSheet language="fr" url="https://meeshy.me/@aissa" visitsToday={57} onClose={() => undefined} />);
    expect(today()).toBe('57 aujourd’hui');
  });

  test('un lien prête son propre nom à la feuille', async () => {
    await mount(<LinksCodeSheet language="fr" url="https://meeshy.me/chat/mshy_l1" label="Nova Club" onClose={() => undefined} />);
    expect(document.querySelector('dialog[data-links-code-sheet] [data-sheet-title]')?.textContent).toBe('Nova Club');
  });
});
