import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { sessionStore } from '@/lib/api/session';
import type { IncomingShare } from '@/lib/share-incoming/incoming-share';
import { SHARE_FAILED_PATH } from '@/lib/share-incoming/share-target';
import type { ShareEntryDeps } from '@/lib/share-incoming/web-entry';
import { clearFeedbackPill, feedbackPillStore } from '@/lib/view/feedback-pill';
import ShareIncomingScreen from '@/routes/share-incoming';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

/**
 * `/share` — la page où atterrit un partage venu d'une autre application
 * (#8884). Elle ne montre rien : elle ouvre la feuille d'envoi et s'efface.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/share' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
    sessionStore.getState().clearSession();
  });
  container.remove();
  clearFeedbackPill();
  window.history.replaceState(null, '', '/share');
});

const received: IncomingShare = { files: [], text: 'Bonjour', title: '', url: '' };

async function mount(take: ShareEntryDeps['take'] = async () => received) {
  const opened: unknown[] = [];
  const navigations: string[] = [];
  const deps: Pick<ShareEntryDeps, 'source' | 'take' | 'open' | 'navigate'> = {
    source: 'gateway',
    take,
    open: (request) => opened.push(request),
    navigate: (path) => navigations.push(path),
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<ShareIncomingScreen deps={deps} />);
  });
  return { opened, navigations };
}

async function waitForPill(): Promise<void> {
  for (let turn = 0; turn < 50 && feedbackPillStore.getState().current === null; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
}

const signIn = () =>
  act(() => {
    sessionStore.getState().establish({
      user: { id: '0'.repeat(24), username: 'ada', displayName: 'Ada', avatar: '' },
      token: 'jeton-du-temoin',
      sessionToken: 'session-du-temoin',
      expiresIn: 3600,
    });
  });

describe('/share', () => {
  test('connecté : ouvre la feuille d’envoi sur le partage reçu, puis retourne à l’accueil', async () => {
    signIn();
    const { opened, navigations } = await mount();
    expect(opened).toEqual([{ intent: 'share', payload: { kind: 'text', text: 'Bonjour' } }]);
    expect(navigations).toEqual(['/chats']);
  });

  test('pas connecté : envoie à la connexion et garde le partage pour le retour', async () => {
    const { opened, navigations } = await mount();
    expect(opened).toEqual([]);
    expect(navigations).toEqual(['/login?next=%2Fshare']);
  });

  test('un partage nommé par le worker (#26814) : la connexion y ramène, et y retrouve le sien', async () => {
    window.history.replaceState(null, '', '/share?s=1800000000000-a1');
    const { navigations } = await mount();
    expect(navigations).toEqual([`/login?next=${encodeURIComponent('/share?s=1800000000000-a1')}`]);
  });

  test('quitter la page pendant que les fichiers arrivent n’ouvre rien et ne navigue pas (#26814)', async () => {
    signIn();
    const { opened, navigations } = await mount((signal) => new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason))));
    act(() => root.unmount());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(opened).toEqual([]);
    expect(navigations).toEqual([]);
    root = createRoot(container);
  });

  test('ne montre aucun texte : la feuille est l’écran', async () => {
    signIn();
    await mount();
    expect(container.textContent).toBe('');
  });

  test('pendant la lecture, un cercle indéterminé, nommé pour qui ne le voit pas (#26812)', async () => {
    signIn();
    await mount();
    const ring = container.querySelector('[data-kit-progress-ring]');
    expect(ring?.getAttribute('role')).toBe('progressbar');
    expect(ring?.getAttribute('aria-label')).toBe('Chargement…');
    expect(ring?.hasAttribute('aria-valuenow')).toBe(false);
  });

  test('le cercle se voit en thème clair : grand, et de l’encre du thème, jamais celle posée sur un média (#26814)', async () => {
    signIn();
    await mount();
    const ring = container.querySelector<HTMLElement>('[data-kit-progress-ring]');
    expect(ring?.style.width).toBe('44px');
    expect(ring?.outerHTML).toContain('--color-ios-ink');
    expect(ring?.outerHTML).not.toContain('--ios-on-media');
  });

  test('un partage que le worker n’a pas pu ranger se dit, et l’accueil s’ouvre (#26812)', async () => {
    signIn();
    window.history.replaceState(null, '', SHARE_FAILED_PATH);
    const { opened, navigations } = await mount();
    await waitForPill();
    expect(opened).toEqual([]);
    expect(navigations).toEqual(['/chats']);
    expect(feedbackPillStore.getState().current).toMatchObject({
      kind: 'error',
      message: 'Le partage n’a pas pu être reçu. Il faut le refaire depuis l’autre application.',
    });
  });
});
