import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { resolveProfileCircleView, type ProfileCircleView } from '@meeshy/shared/utils/profile-circle-view';

import { profileCircleQueryKey } from '@/lib/api/profile-circle';
import { resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { sendSheetStore } from '@/lib/send/send-sheet-store';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UserProfileView } from './user-profile';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const VIEWER = 'u-lecteur';

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/u/kwame-mensah' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
  resetFixtureFriendsForTests();
  sessionStore.getState().clearSession();
  sendSheetStore.getState().close();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const publicVerdict = (): ProfileCircleView =>
  resolveProfileCircleView({
    viewerId: VIEWER,
    targetId: 'u-kwame',
    grantedByViewer: 'PUBLIC',
    grantedByTarget: 'PUBLIC',
    sharesCommunity: false,
    viewerMinor: 'adult',
    targetMinor: 'adult',
  });

async function mount(username: string, options: { readonly verdict?: ProfileCircleView; readonly signedIn?: boolean } = {}): Promise<HTMLDivElement> {
  if (options.signedIn === true || options.verdict !== undefined) {
    sessionStore.getState().establish({ user: { id: VIEWER, username: 'lecteur', displayName: 'Lecteur' }, token: 't', sessionToken: 's', expiresIn: 3600 });
  }
  if (options.verdict !== undefined) appQueryClient.setQueryData(profileCircleQueryKey(username, VIEWER), options.verdict);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <UserProfileView username={username} />
      </QueryClientProvider>,
    );
  });
  await settle();
  await settle();
  return container;
}

async function openFace(el: HTMLElement, face: 'vitrine' | 'actions'): Promise<void> {
  act(() => el.querySelector<HTMLButtonElement>(`[data-profile-face-tab="${face}"]`)?.click());
  const deadline = Date.now() + 2000;
  while (el.querySelector('.kit-seg-pages__page[data-phase="exit"]') !== null && Date.now() < deadline) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
}

const faceTabs = (el: Element) => [...el.querySelectorAll('[data-profile-face-tab]')].map((node) => node.getAttribute('data-profile-face-tab'));

describe('le sélecteur des faces vit en bas, en verre, hors du défilement (iOS overlay .bottom)', () => {
  test('deux faces, Vitrine puis Actions', async () => {
    const el = await mount('kwame-mensah');
    expect(faceTabs(el)).toEqual(['vitrine', 'actions']);
  });

  test('la barre n’est pas dans la colonne qui défile, et son sélecteur est posé dans le verre du kit', async () => {
    const el = await mount('kwame-mensah');
    const bar = el.querySelector('[data-profile-faces-bar]');
    expect(bar).not.toBeNull();
    expect(bar?.closest('main')).toBeNull();
    expect(bar?.querySelector('[data-glass] [role="tablist"], [data-glass-tone] [role="tablist"]')).not.toBeNull();
  });

  test('sur sa propre fiche, aucune barre de faces : on reste sur la Vitrine', async () => {
    const el = await mount('vous');
    expect(el.querySelector('[data-profile-faces-bar]')).toBeNull();
    expect(el.querySelector('[data-profile-face]')?.getAttribute('data-profile-face')).toBe('vitrine');
    expect(el.querySelectorAll('[data-profile-self]').length).toBe(1);
  });

  test('sur une fiche bloquée, aucune barre', async () => {
    const el = await mount('yann.legoff');
    expect(el.querySelector('[data-profile-faces-bar]')).toBeNull();
  });
});

describe('« Parler » : écrire a UNE place, le bouton rond de la Vitrine', () => {
  test('sur la Vitrine, le bouton de verre « Écrire » est à droite du sélecteur', async () => {
    const el = await mount('kwame-mensah');
    const talk = el.querySelector<HTMLButtonElement>('[data-profile-faces-bar] [data-profile-talk]');
    expect(talk).not.toBeNull();
    expect(talk?.getAttribute('aria-label')).toBe('Écrire');
    expect(talk?.className).toContain('kit-btn');
  });

  test('sur la face Actions, ni le bouton rond ni aucun autre « Écrire »', async () => {
    const el = await mount('kwame-mensah');
    act(() => el.querySelector<HTMLButtonElement>('[data-profile-face-tab="actions"]')?.click());
    expect(el.querySelector('[data-profile-talk]')?.closest('[data-layer-motion]')?.hasAttribute('data-leaving')).toBe(true);
    await openFace(el, 'actions');
    expect(el.querySelector('[data-profile-talk]')).toBeNull();
    expect(el.querySelector('[data-profile-action="write"]')).toBeNull();
    expect(el.querySelector('[data-relation-write]')).toBeNull();
  });

  test('avec un verdict servi qui ouvre la demande d’écrire, le bouton dit « Demander à écrire »', async () => {
    const el = await mount('kwame-mensah', { verdict: publicVerdict() });
    expect(el.querySelector('[data-profile-talk]')?.getAttribute('aria-label')).toBe('Demander à écrire');
  });

  test('« En commun » n’offre plus d’écrire : la Vitrine n’a que le bouton rond', async () => {
    const el = await mount('kwame-mensah', { signedIn: true });
    expect(el.querySelector('[data-in-common-first-message]')).toBeNull();
  });
});

describe('« Sa fiche » : le lien de la personne vit dans Actions, une seule fois', () => {
  test('l’en-tête ne porte plus d’envoi du profil', async () => {
    const el = await mount('kwame-mensah');
    expect(el.querySelector('[data-profile-send]')).toBeNull();
  });

  test('Actions porte « Sa fiche » : envoyer son profil ouvre l’écran de partage avec SA carte', async () => {
    const el = await mount('kwame-mensah');
    await openFace(el, 'actions');
    const card = el.querySelector('[data-profile-card]');
    expect(card?.textContent).toContain('Sa fiche');
    const send = card?.querySelector<HTMLButtonElement>('[data-profile-card-send]');
    act(() => send?.click());
    expect(sendSheetStore.getState().request?.payload).toMatchObject({ kind: 'profile', url: 'https://meeshy.me/u/kwame-mensah' });
    expect(card?.querySelector('[data-profile-card-copy]')).not.toBeNull();
  });

  test('« Sa fiche » est un seul verre de rangées : envoyer, copier (le lien dit), son QR', async () => {
    const el = await mount('kwame-mensah');
    await openFace(el, 'actions');
    const card = el.querySelector('[data-profile-card]');
    const rows = [...(card?.querySelectorAll('[data-profile-card-send], [data-profile-card-share-out], [data-profile-card-copy], [data-profile-card-qr]') ?? [])].map((row) =>
      ['send', 'share-out', 'copy', 'qr'].find((key) => row.hasAttribute(`data-profile-card-${key}`)),
    );
    expect(rows).toEqual(['send', 'copy', 'qr']);
    expect(card?.querySelector('[data-profile-card-copy]')?.textContent).toContain('meeshy.me/u/kwame-mensah');
    expect(card?.querySelector('[data-profile-card-copy]')?.textContent).not.toContain('https://');
    await act(async () => {
      card?.querySelector<HTMLButtonElement>('[data-profile-card-qr]')?.click();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(el.querySelector('[data-links-code-sheet]')).not.toBeNull();
  });

  test('« Envoyer son profil » n’apparaît qu’une fois sur la face', async () => {
    const el = await mount('kwame-mensah');
    await openFace(el, 'actions');
    expect([...el.querySelectorAll('button')].filter((button) => (button.textContent ?? '').includes('Envoyer son profil')).length).toBe(1);
  });
});

describe('Bloquer et Signaler ferment la face Actions, sans dépli', () => {
  test('les deux gestes sont visibles d’emblée, après « Sa fiche », sans bouton ⋯', async () => {
    const el = await mount('kwame-mensah');
    await openFace(el, 'actions');
    expect(el.querySelector('[data-profile-more]')).toBeNull();
    const block = el.querySelector('[data-profile-action="block"]');
    const report = el.querySelector('[data-profile-action="report"]');
    const card = el.querySelector('[data-profile-card]');
    expect(block).not.toBeNull();
    expect(report).not.toBeNull();
    expect(card !== null && block !== null && Boolean(card.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });
});

describe('l’ancienneté se lit sous le pseudo, une seule fois', () => {
  test('le héros porte « Sur Meeshy depuis … », les statistiques ne la redisent pas', async () => {
    const el = await mount('kwame-mensah');
    expect(el.querySelector('[data-user-hero] [data-profile-membership]')?.textContent).toContain('Sur Meeshy depuis');
    expect(el.querySelector('[data-profile-member-since]')).toBeNull();
  });
});

describe('changer de face fait glisser la face dans le sens du geste (MeeshySegmentedPages, iso #19606)', () => {
  test('vers Actions, la face entre en avançant et la Vitrine sort, inerte et cachée au lecteur d’écran', async () => {
    const el = await mount('kwame-mensah');
    act(() => el.querySelector<HTMLButtonElement>('[data-profile-face-tab="actions"]')?.click());
    const entering = el.querySelector('.kit-seg-pages__page[data-phase="enter"]');
    const leaving = el.querySelector('.kit-seg-pages__page[data-phase="exit"]');
    expect(entering?.querySelector('[data-profile-face]')?.getAttribute('data-profile-face')).toBe('actions');
    expect(entering?.getAttribute('data-travel')).toBe('forward');
    expect(leaving?.querySelector('[data-profile-face]')?.getAttribute('data-profile-face')).toBe('vitrine');
    expect(leaving?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('les gestes relationnels s’enfoncent sous le doigt', () => {
  test('chaque geste relationnel s’enfonce sous le doigt par la recette du dépôt', async () => {
    const el = await mount('kwame-mensah');
    await openFace(el, 'actions');
    const classes = [...el.querySelectorAll('[data-profile-action]')].map((node) => node.className.includes('btn-press'));
    expect(classes.length).toBeGreaterThan(0);
    expect(classes.every(Boolean)).toBe(true);
  });
});

describe('« Pour aller plus loin » remplace les rangées verrouillées (loi 4, #19674)', () => {
  test('aucune rangée fantôme ni cadenas par outil : une carte, les cercles à gagner, le prochain d’abord', async () => {
    const el = await mount('kwame-mensah', { verdict: publicVerdict() });
    await openFace(el, 'actions');
    expect(el.querySelector('[data-relation-locked]')).toBeNull();
    expect(el.querySelectorAll('[data-kit-lock]').length).toBe(0);
    const card = el.querySelector('[data-profile-next-circles]');
    expect(card?.textContent).toContain('Pour aller plus loin');
    expect([...(card?.querySelectorAll('[data-next-circle]') ?? [])].map((step) => step.getAttribute('data-next-circle'))).toEqual(['FRIEND', 'CLOSE', 'BLOOD']);
    expect(card?.querySelector('[data-next-circle="FRIEND"]')?.hasAttribute('data-next')).toBe(true);
  });

  test('au Sang, la carte se tait', async () => {
    const blood = resolveProfileCircleView({ viewerId: VIEWER, targetId: 'u-kwame', grantedByViewer: 'BLOOD', grantedByTarget: 'BLOOD', sharesCommunity: false, viewerMinor: 'adult', targetMinor: 'adult' });
    const el = await mount('kwame-mensah', { verdict: blood });
    await openFace(el, 'actions');
    expect(el.querySelector('[data-profile-next-circles]')).toBeNull();
  });
});

