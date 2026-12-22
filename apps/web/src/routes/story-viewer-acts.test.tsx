import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { callStore } from '@/lib/calls/call-store';
import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';

import { STORY_FEED } from '@/lib/api/fixtures-stories';
import { navigate } from '@/lib/router';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { patchPrototypes } from '@/test-support/prototype-patch';

import { Router } from './route-table';
import Shell from '@/components/shell';
import { clearDepartureNotice } from '@/lib/view/departure-notice';

/**
 * La route ENTIÈRE montée sur fixtures (patron `story-languages.test.tsx`) :
 * Republier au rail de la story d'autrui, Signaler et Supprimer au menu « … »
 * — les gestes de la section « acte » du menu d'iOS (`StoryViewerView+Header.swift`).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/feed' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
  appQueryClient.clear();
  callStore.setState({ call: null });
  navigate('/feed', true);
});

const tick = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

async function waitFor(container: HTMLDivElement, selector: string): Promise<Element> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const found = container.querySelector(selector);
    if (found !== null) return found;
    await tick();
  }
  throw new Error(`élément jamais monté : ${selector}`);
}

async function mountAt(url: string): Promise<HTMLDivElement> {
  navigate(url, true);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  await act(async () => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <Router wrap={(children) => children} skeleton={null} />
      </QueryClientProvider>,
    );
  });
  await waitFor(container, '[data-story-scene]');
  return container;
}

const actions = (host: HTMLElement): readonly string[] =>
  [...host.querySelectorAll('[data-story-action]')].map((el) => el.getAttribute('data-story-action') ?? '');

const openMenu = async (host: HTMLDivElement): Promise<readonly string[]> => {
  await act(async () => host.querySelector<HTMLButtonElement>('[data-story-options]')?.click());
  return [...host.querySelectorAll('[role="menuitem"]')].map((el) => el.getAttribute('data-viewer-menu-item') ?? '');
};

describe('/story/st-amie-1 — la story d’autrui se manie comme sur iOS', () => {
  test('« Republier » est au rail, juste après « Envoyer », et demande confirmation avant de republier', async () => {
    const host = await mountAt('/story/st-amie-1');
    const rail = actions(host);
    expect(rail).toContain('repost');
    expect(rail.indexOf('repost')).toBe(rail.indexOf('forward') + 1);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-story-action="repost"]')?.click());
    await waitFor(host, '[data-confirm-dialog="post-repost"]');
  });

  test('le menu « … » offre « Signaler », jamais « Supprimer »', async () => {
    const host = await mountAt('/story/st-amie-1');
    const items = await openMenu(host);
    expect(items).toContain('report');
    expect(items).not.toContain('delete');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-viewer-menu-item="report"]')?.click());
    await waitFor(host, '[data-report-reason]');
  });
});

describe('/story/st-mienne — ma story se manie comme sur iOS', () => {
  test('le menu « … » offre « Supprimer », jamais « Signaler » ; le rail ne porte aucun « Enregistrer » (#25787)', async () => {
    const host = await mountAt('/story/st-mienne');
    const rail = actions(host);
    expect(rail).not.toContain('repost');
    expect(rail).not.toContain('save');
    const items = await openMenu(host);
    expect(items).toContain('delete');
    expect(items).not.toContain('report');
    await act(async () => host.querySelector<HTMLButtonElement>('[data-viewer-menu-item="delete"]')?.click());
    await waitFor(host, '[data-confirm-dialog="my-story-delete"]');
  });
});

describe('/story/st-mienne — supprimer laisse une confirmation lisible après la fermeture (#21855)', () => {
  test('la story supprimée, le lecteur se ferme et « Story supprimée » se lit sur l’écran d’arrivée', async () => {
    navigate('/story/st-mienne', true);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { container, root };
    await act(async () => {
      root.render(
        <QueryClientProvider client={appQueryClient}>
          <Router wrap={(children) => <Shell>{children}</Shell>} skeleton={null} />
        </QueryClientProvider>,
      );
    });
    const host = container;
    await waitFor(host, '[data-story-scene]');
    await openMenu(host);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-viewer-menu-item="delete"]')?.click());
    const confirm = await waitFor(document.body as HTMLDivElement, '[data-confirm-dialog="my-story-delete"] [data-confirm="confirm"]');
    await act(async () => (confirm as HTMLButtonElement).click());
    const notice = await waitFor(host, '[data-departure-announce]:not(.sr-only)');
    for (let attempt = 0; attempt < 80 && host.querySelector('[data-story-scene]') !== null; attempt += 1) await tick();
    expect(window.location.pathname.startsWith('/story/')).toBe(false);
    expect(host.querySelector('[data-story-scene]')).toBeNull();
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toBe('Story supprimée');
    clearDepartureNotice();
    act(() => root.unmount());
    mounted = { container, root: createRoot(document.createElement('div')) };
    for (let settled = 0; settled < 25; settled += 1) await tick();
  });
});

describe('/story/:id — le chargement à cache vide', () => {

  test('montre l’anneau indéterminé du kit, jamais un disque qui pulse', async () => {
    navigate('/story/st-amie-1', true);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { container, root };
    await act(async () => {
      root.render(
        <QueryClientProvider client={appQueryClient}>
          <Router wrap={(children) => children} skeleton={null} />
        </QueryClientProvider>,
      );
    });
    const status = await waitFor(container, '[role="status"]:has([data-kit-progress-ring]), [role="status"] .animate-pulse');
    expect(status.querySelector('[data-kit-progress-ring]')).not.toBeNull();
    expect(status.querySelector('.animate-pulse')).toBeNull();
  });
});

describe('/story/:id — le menu « … » ne répète pas le rail', () => {
  test('sur la story d’autrui, « Envoyer » vit au rail seul', async () => {
    const host = await mountAt('/story/st-amie-1');
    expect(actions(host)).toContain('forward');
    const items = await openMenu(host);
    expect(items).not.toContain('share');
  });

  test('sur ma story, ni « Envoyer » ni « Imager » ne se répètent au menu quand le rail les porte', async () => {
    const host = await mountAt('/story/st-mienne');
    const rail = actions(host);
    const items = await openMenu(host);
    expect(rail).toContain('forward');
    expect(items).not.toContain('share');
    if (rail.includes('imager')) expect(items).not.toContain('imager');
  });
});

describe('/story/:id — la session plein écran', () => {
  test('« Plein écran » masque la barre haute jusqu’au choix inverse', async () => {
    const host = await mountAt('/story/st-amie-1');
    const header = () => host.querySelector('[data-story-header]');
    expect(header()?.getAttribute('data-chrome-yields')).not.toBe('hidden');
    await openMenu(host);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-viewer-menu-item="fullscreen"]')?.click());
    await tick();
    expect(header()?.getAttribute('data-chrome-yields')).toBe('hidden');
  });

  /* Directive porteur du 2026-12-05 (#21966) : en plein écran, RIEN ne révèle
     le chrome — l'appui long y fige sans le rendre (il le rendait, et le menu
     servait de sortie). On en sort par le glisser vers le bas, Échap, ou la
     sortie offerte au clavier et au lecteur d'écran (miroir de
     `StoryFullscreenExitAction` d'iOS). */
  test('en plein écran un appui long ne ramène pas la barre haute ; la sortie accessible la ramène', async () => {
    const host = await mountAt('/story/st-amie-1');
    const header = () => host.querySelector('[data-story-header]');
    expect(host.querySelector('[data-story-fullscreen-exit]')).toBeNull();
    await openMenu(host);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-viewer-menu-item="fullscreen"]')?.click());
    await tick();
    expect(header()?.getAttribute('data-chrome-yields')).toBe('hidden');
    const scene = host.querySelector('[data-story-scene]');
    await act(async () => {
      scene?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 195, clientY: 400 }));
      await new Promise((resolve) => setTimeout(resolve, 500));
      scene?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientX: 195, clientY: 400 }));
    });
    await tick();
    expect(header()?.getAttribute('data-chrome-yields')).toBe('hidden');
    expect(scene?.getAttribute('data-story-hold')).toBe('pause');
    const exit = host.querySelector<HTMLButtonElement>('[data-story-fullscreen-exit]');
    expect(exit?.textContent).toBe('Quitter le plein écran');
    await act(async () => exit?.click());
    await tick();
    expect(scene?.getAttribute('data-story-fullscreen')).toBeNull();
    expect(host.querySelector('[data-story-fullscreen-exit]')).toBeNull();
    expect(header()?.getAttribute('data-chrome-yields')).toBe('hidden');
    await act(async () => {
      scene?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: 195, clientY: 400 }));
      await new Promise((resolve) => setTimeout(resolve, 500));
      scene?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientX: 195, clientY: 400 }));
    });
    await tick();
    expect(header()?.getAttribute('data-chrome-yields')).not.toBe('hidden');
  });
});

describe('/story/st-amie-2 — « Composer » au menu « … » de la story d’autrui à média, comme iOS (#25787)', () => {
  test('le menu l’offre après « Envoyer » quand le rail porte Envoyer, le rail ne le porte plus', async () => {
    const host = await mountAt('/story/st-amie-2');
    expect(actions(host)).not.toContain('compose');
    const items = await openMenu(host);
    expect(items).toContain('compose');
    if (items.includes('save')) expect(items.indexOf('save')).toBeGreaterThan(items.indexOf('compose'));
  });

  test('ma story n’offre « Composer » ni au rail ni au menu', async () => {
    const host = await mountAt('/story/st-mienne');
    expect(actions(host)).not.toContain('compose');
    expect(await openMenu(host)).not.toContain('compose');
  });
});

describe('/story/:id — aucune action n’est à la fois au rail et au menu « … » (#25787, règle 3 de #21517)', () => {
  /* Les clés du menu dans le vocabulaire du rail : « share » y est « Envoyer » (`forward` au rail), et « comments »
     y ferme ou rouvre les commentaires (`commentSettings` chez iOS), un AUTRE geste que les lire. */
  const GESTURE_OF: Readonly<Record<string, string>> = { share: 'forward', comments: 'commentSettings' };
  const sameGesture = (item: string): string => GESTURE_OF[item] ?? item;

  for (const id of ['st-amie-1', 'st-amie-2', 'st-mienne']) {
    test(`/story/${id}`, async () => {
      const host = await mountAt(`/story/${id}`);
      const rail = actions(host);
      expect(rail.length).toBeGreaterThan(0);
      const items = (await openMenu(host)).map(sameGesture);
      expect(items.filter((item) => rail.includes(item))).toEqual([]);
    });
  }
});

describe('/story/:id — la légende tronquée se déplie', () => {
  const overflow = (): (() => void) => {
    const proto = HTMLElement.prototype;
    return patchPrototypes([
      [proto, 'scrollHeight', { get: () => 240 }],
      [proto, 'clientHeight', { get: () => 40 }],
    ]);
  };

  test('le tap tient la lecture et efface la scène ; le second la rend', async () => {
    const restore = overflow();
    try {
      const host = await mountAt('/story/st-amie-2');
      const fold = await waitFor(host, '[data-story-caption-fold]');
      const toggle = await waitFor(host, 'button[data-story-caption-toggle]');
      const sceneLayer = () => host.querySelector<HTMLElement>('[data-story-scene-yield]');
      const hold = () => host.querySelector('[data-story-hold]')?.getAttribute('data-story-hold');
      expect(sceneLayer()?.style.opacity).not.toBe('0.28');
      await act(async () => (fold as HTMLElement).click());
      await tick();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(sceneLayer()?.style.opacity).toBe('0.28');
      expect(hold()).toBe('loop');
      await act(async () => (fold as HTMLElement).click());
      await tick();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(sceneLayer()?.style.opacity).toBe('1');
    } finally {
      restore();
    }
  });
});

describe('/story/:id — fermer rend l’écran qui a ouvert le lecteur', () => {
  const stubNavigation = (canGoBack: boolean) => Object.defineProperty(window, 'navigation', { value: { canGoBack }, configurable: true });
  const backSpy = () => {
    const calls: number[] = [];
    const original = window.history.back.bind(window.history);
    window.history.back = () => {
      calls.push(1);
    };
    return { calls, restore: () => (window.history.back = original) };
  };
  const close = async (host: HTMLDivElement) => {
    await act(async () => host.querySelector<HTMLButtonElement>('[data-story-header] [data-viewer-exit="close"]')?.click());
    await tick();
  };

  test('ouvert depuis « Mes stories », la croix recule l’historique au lieu d’aller à la liste', async () => {
    const host = await mountAt('/story/st-mienne?scope=mine');
    stubNavigation(true);
    const spy = backSpy();
    try {
      await close(host);
      expect(spy.calls).toHaveLength(1);
      expect(window.location.pathname).toBe('/story/st-mienne');
    } finally {
      spy.restore();
      Reflect.deleteProperty(window, 'navigation');
    }
  });

  test('ouvert par lien profond sur « Mes stories », la croix remplace l’adresse par « Mes stories »', async () => {
    const host = await mountAt('/story/st-mienne?scope=mine');
    stubNavigation(false);
    const spy = backSpy();
    try {
      await close(host);
      expect(spy.calls).toHaveLength(0);
      expect(window.location.pathname).toBe('/stories/mine');
    } finally {
      spy.restore();
      Reflect.deleteProperty(window, 'navigation');
    }
  });

  test('ouvert par lien profond hors de « Mes stories », la croix remplace l’adresse par la liste', async () => {
    const host = await mountAt('/story/st-amie-1');
    stubNavigation(false);
    await close(host);
    Reflect.deleteProperty(window, 'navigation');
    expect(window.location.pathname).toBe('/chats');
  });
});

describe('/story/:id — on sort du plein écran avant de sortir du lecteur', () => {
  const enterFullscreen = async (host: HTMLDivElement) => {
    await openMenu(host);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-viewer-menu-item="fullscreen"]')?.click());
    await tick();
  };
  const header = (host: HTMLDivElement) => host.querySelector('[data-story-header]')?.getAttribute('data-chrome-yields');

  test('Échap rend la barre haute sans démonter le lecteur ; le suivant ferme', async () => {
    const host = await mountAt('/story/st-amie-1');
    await enterFullscreen(host);
    expect(header(host)).toBe('hidden');
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await tick();
    expect(host.querySelector('[data-story-scene]')).not.toBeNull();
    expect(header(host)).not.toBe('hidden');
    expect(window.location.pathname).toBe('/story/st-amie-1');
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await tick();
    expect(window.location.pathname).not.toBe('/story/st-amie-1');
  });

  test('le glissé vers le bas rend la barre haute sans fermer', async () => {
    const host = await mountAt('/story/st-amie-1');
    await enterFullscreen(host);
    const scene = host.querySelector('[data-story-scene]');
    const pointer = (type: string, y: number) => new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, isPrimary: true, clientX: 195, clientY: y });
    await act(async () => {
      scene?.dispatchEvent(pointer('pointerdown', 200));
      scene?.dispatchEvent(pointer('pointermove', 420));
      scene?.dispatchEvent(pointer('pointerup', 420));
    });
    await tick();
    expect(window.location.pathname).toBe('/story/st-amie-1');
    expect(header(host)).not.toBe('hidden');
  });
});

describe('/story/:id — un contenu refusé n’a qu’une sortie', () => {
  test('la notice garde « Retour » seule : la croix du coin ne s’y ajoute pas', async () => {
    navigate('/story/st-inconnue-refusee', true);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { container, root };
    await act(async () => {
      root.render(
        <QueryClientProvider client={appQueryClient}>
          <Router wrap={(children) => children} skeleton={null} />
        </QueryClientProvider>,
      );
    });
    const notice = await waitFor(container, '[data-refused-notice], [role="alert"]');
    expect(notice.hasAttribute('data-refused-notice')).toBe(true);
    expect(container.querySelector('[data-viewer-exit]')).toBeNull();
    expect(notice.querySelector('[data-kit-button]')).not.toBeNull();
  });
});

describe('/story/st-amie-2 — « Réagir » n’est enfoncé que si son tap le relâche (#21853)', () => {
  const withMine = async (mine: readonly string[], run: () => Promise<void>): Promise<void> => {
    const served = STORY_FEED.find((story) => story.id === 'st-amie-2');
    const before = served?.currentUserReactions;
    const count = served?.reactionCount;
    Reflect.set(served ?? {}, 'currentUserReactions', [...mine]);
    Reflect.set(served ?? {}, 'reactionCount', mine.length);
    try {
      await run();
    } finally {
      Reflect.set(served ?? {}, 'currentUserReactions', before);
      Reflect.set(served ?? {}, 'reactionCount', count);
    }
  };
  const shownCount = (react: Element): string => react.querySelector('[data-viewer-count]')?.textContent ?? '';

  test('une réaction 😂 du lecteur garde le cœur relâché : son tap AJOUTE ❤️, qui l’enfonce et compte', async () => {
    await withMine(['😂'], async () => {
      const host = await mountAt('/story/st-amie-2');
      const react = await waitFor(host, '[data-story-action="react"]');
      expect(react.getAttribute('aria-pressed')).toBe('false');
      expect(shownCount(react)).toBe('1');
      await act(async () => (react as HTMLButtonElement).click());
      await tick();
      const after = host.querySelector('[data-story-action="react"]');
      expect(after?.getAttribute('aria-pressed')).toBe('true');
      expect(shownCount(after as Element)).toBe('2');
    });
  });

  test('un ❤️ du lecteur enfonce le cœur : son tap le retire, et le compte descend', async () => {
    await withMine(['❤️'], async () => {
      const host = await mountAt('/story/st-amie-2');
      const react = await waitFor(host, '[data-story-action="react"]');
      expect(react.getAttribute('aria-pressed')).toBe('true');
      await act(async () => (react as HTMLButtonElement).click());
      await tick();
      expect(host.querySelector('[data-story-action="react"]')?.getAttribute('aria-pressed')).toBe('false');
    });
  });
});

describe('/story/st-amie-1 — la capsule « Répondre… »', () => {
  test('vit dans la scène de la story, là où sa règle d’appui la trouve', async () => {
    const host = await mountAt('/story/st-amie-1');
    expect(host.querySelector('[data-story-scene] [data-viewer-reply]')).not.toBeNull();
  });
});

describe('/story/st-amie-2 — l’anneau « déjà fait » et l’avatar disent la couleur de l’auteur', () => {
  const rgbOf = (hex: string) => {
    const n = Number.parseInt(hex.replace('#', ''), 16);
    return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  };

  test('l’anneau de « Réagir » porte authorAccentColor de l’auteur', async () => {
    const served = STORY_FEED.find((story) => story.id === 'st-amie-2');
    const before = served?.currentUserReactions;
    Reflect.set(served ?? {}, 'currentUserReactions', ['😂']);
    try {
      const host = await mountAt('/story/st-amie-2');
      const accent = authorAccentColor('u-ines', 'Inès Baraka').toLowerCase();
      const matches = (value: string | undefined) => {
        const lowered = (value ?? '').toLowerCase();
        return lowered.includes(accent) || lowered.includes(rgbOf(accent));
      };
      const ring = (await waitFor(host, '[data-story-action="react"] [data-viewer-contour]')) as HTMLElement;
      expect(matches(ring.style.boxShadow)).toBe(true);
    } finally {
      Reflect.set(served ?? {}, 'currentUserReactions', before);
    }
  });
});
