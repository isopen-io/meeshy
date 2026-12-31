import { act } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { deletePost, type PostActionOutcome } from '@/lib/api/publication-actions';
import { appQueryClient } from '@/lib/api/query-client';
import { STORY_TRAY_QUERY_KEY, type StoryTrayPost } from '@/lib/api/stories';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import * as storySaveStore from '@/lib/stories/save-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { scriptedTransport } from '@/test-support/scripted-transport';

import { StoriesMineView, type RemoveStory } from './stories-mine';

/**
 * **« MES STORIES », MONTÉ POUR DE VRAI** (revue-correction #6149) — le
 * critère de fin exige le RENDU de trois états et du geste : liste vide,
 * liste, suppression optimiste PUIS retour en arrière sur une `ApiResult`
 * refusée. Les témoins statiques de `stories-mine.test.tsx` ne montent ni le
 * cache ni la modale ; ceux-ci montent l'écran sur `appQueryClient` et les
 * fixtures (`st-mienne`, seule story ACTIVE du lecteur de fixtures), et font
 * répondre la passerelle par un geste injecté (`remove`).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();

const setOnline = (online: boolean): void => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
  window.dispatchEvent(new Event(online ? 'online' : 'offline'));
};

afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
  setOnline(true);
});

/** Une promesse dont le témoin décide QUAND et COMMENT la passerelle répond. */
const deferredRemove = () => {
  const calls: string[] = [];
  let answer: (outcome: PostActionOutcome) => void = () => undefined;
  const remove: RemoveStory = (postId) => {
    calls.push(postId);
    return new Promise<PostActionOutcome>((resolve) => {
      answer = resolve;
    });
  };
  return {
    remove,
    calls,
    answer: async (outcome: PostActionOutcome): Promise<void> => {
      await act(async () => {
        answer(outcome);
      });
    },
  };
};

async function mountScreen(remove?: RemoveStory): Promise<HTMLElement> {
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      {remove === undefined ? <StoriesMineView /> : <StoriesMineView remove={remove} />}
    </QueryClientProvider>,
  );
  /* Le corpus de fixtures se charge par `import()` : sur une machine lente,
     deux tours ne suffisent pas et la liste restait à l'état « chargement ».
     On laisse passer des tours jusqu'à ce que l'écran quitte cet état (borné). */
  for (let tour = 0; tour < 50 && !host.querySelector(SETTLED_STATE); tour++) {
    await mounter.settle();
  }
  return host;
}

const live = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const restores: (() => void)[] = [];
afterEach(() => restores.splice(0).forEach((restore) => restore()));

/** L'écran ouvert sur une passerelle qui sert ces stories ; `stories()` rend les lectures de stories parties. */
async function openedOnGateway(served: readonly StoryTrayPost[]) {
  const { source, transport } = live;
  const paths: string[] = [];
  live.source = 'gateway';
  live.transport = Object.assign(Object.create(transport) as HttpTransport, {
    request: async (request: HttpRequest) => {
      paths.push(request.path);
      return { ok: true, data: request.path.includes('scope=stories') ? served : [] };
    },
  });
  restores.push(() => Object.assign(live, { source, transport }));
  const host = await mountScreen();
  return { host, stories: () => paths.filter((path) => path.includes('scope=stories')) };
}

const SETTLED_STATE = '[data-my-stories-list], [data-my-stories-empty], [data-my-stories-offline]';

const rows = (host: HTMLElement): readonly string[] =>
  [...host.querySelectorAll('[data-my-stories-list] li[data-my-story]')].map((li) => li.getAttribute('data-my-story') ?? '');

const menuOf = async (host: HTMLElement, postId: string): Promise<void> => {
  await mounter.click(host.querySelector<HTMLButtonElement>(`li[data-my-story="${postId}"] [data-my-story-menu] [data-viewer-menu-button]`));
};

const deleteEntryOf = (host: HTMLElement, postId: string): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>(`li[data-my-story="${postId}"] [data-viewer-menu-item="delete"]`);

async function confirmDeleteOf(host: HTMLElement, postId: string): Promise<void> {
  await menuOf(host, postId);
  await mounter.click(deleteEntryOf(host, postId));
  await mounter.click(host.querySelector<HTMLButtonElement>('[data-confirm-dialog="my-story-delete"] [data-confirm="confirm"]'));
}

describe('StoriesMineView — les trois états', () => {
  test('LISTE : une rangée par story ACTIVE du lecteur, jamais celles des autres', async () => {
    const host = await mountScreen();
    expect(rows(host)).toEqual(['st-mienne']);
  });

  test('VIDE : aucune story de moi ⇒ l’état vide, et le (+) d’en-tête reste la seule porte vers le studio', async () => {
    const autrui: readonly StoryTrayPost[] = [
      { id: 'st-x', type: 'STORY', createdAt: new Date().toISOString(), author: { id: 'u-ines', username: 'ines' } },
    ];
    const { host } = await openedOnGateway(autrui);
    expect(rows(host)).toEqual([]);
    expect(host.querySelector('[data-my-stories-empty]')?.textContent).toContain('Aucune story envoyée');
    expect(host.querySelector('[data-my-stories-empty] a')).toBeNull();
    expect([...host.querySelectorAll('a[href="/stories/new"]')]).toEqual([host.querySelector('[data-my-stories-create]')]);
  });

  test('ouvrir l’écran ne lit les stories qu’UNE fois ; le plateau en cache se peint en attendant (#26655)', async () => {
    const mienne: StoryTrayPost = { id: 'st-neuve', type: 'STORY', createdAt: new Date().toISOString(), author: { id: 'u-moi', username: 'moi' } };
    appQueryClient.setQueryData(STORY_TRAY_QUERY_KEY, [mienne], { updatedAt: Date.now() - 10 * 60_000 });
    const { stories } = await openedOnGateway([mienne]);
    expect(stories()).toHaveLength(1);
    expect(stories()[0]).not.toContain('projection=tray');
  });

  test('l’en-tête porte le (+) « Créer une story » — la barre d’iOS, même quand la liste n’est pas vide', async () => {
    const host = await mountScreen();
    const create = host.querySelector('[data-my-stories-create]');
    expect(create?.getAttribute('href')).toBe('/stories/new');
    expect(create?.getAttribute('aria-label')).toBe('Créer une story');
  });
});

describe('StoriesMineView — la carte ouvre ce qu’iOS ouvre', () => {
  test('le menu « … » offre « Envoyer » à côté de Modifier et Supprimer', async () => {
    const host = await mountScreen();
    await menuOf(host, 'st-mienne');
    const keys = [...host.querySelectorAll('li[data-my-story="st-mienne"] [data-viewer-menu-item]')].map((el) => el.getAttribute('data-viewer-menu-item'));
    expect(keys.filter((key) => key !== 'save')).toEqual(['share', 'edit', 'delete']);
    expect(host.querySelector('li[data-my-story="st-mienne"] [data-viewer-menu-item="share"]')?.textContent).toContain('Envoyer');
  });
});

describe('StoriesMineView — la bande compte comme le lecteur (#21852)', () => {
  test('« Ma story à moi » montre sous sa bulle les commentaires que le lecteur compte', async () => {
    const host = await mountScreen();
    for (let tour = 0; tour < 50 && host.querySelector('li[data-my-story="st-mienne"] [data-my-story-comments] span') === null; tour++) {
      await mounter.settle();
    }
    expect(host.querySelector('li[data-my-story="st-mienne"] [data-my-story-comments] span')?.textContent).toBe('2');
    expect(host.querySelector('li[data-my-story="st-mienne"] [data-my-story-reactions] span')?.textContent).toBe('4');
  });
});

describe('StoriesMineView — supprimer, optimiste', () => {
  test('la rangée ET la modale partent AVANT la réponse réseau', async () => {
    const gateway = deferredRemove();
    const host = await mountScreen(gateway.remove);

    await menuOf(host, 'st-mienne');
    expect(deleteEntryOf(host, 'st-mienne')?.getAttribute('data-destructive')).toBe('true');
    await mounter.click(deleteEntryOf(host, 'st-mienne'));
    expect(host.querySelectorAll('[data-confirm-dialog="my-story-delete"]').length).toBe(1);
    expect(gateway.calls).toEqual([]);

    await mounter.click(host.querySelector<HTMLButtonElement>('[data-confirm-dialog="my-story-delete"] [data-confirm="confirm"]'));

    expect(gateway.calls).toEqual(['st-mienne']);
    expect(host.querySelectorAll('[data-confirm-dialog="my-story-delete"]').length).toBe(0);
    /* Le geste injecté ne touche pas le cache : la rangée qui part ici est
       celle que le VRAI geste retire (`removeStoryFromCaches`) — voir le
       témoin suivant, qui passe par `deletePost` lui-même. */
    await gateway.answer('done');
    expect(host.querySelector('[data-my-stories-announce]')?.textContent).toBe('Story supprimée');
  });

  test('un refus de la passerelle RAMÈNE la rangée et le DIT, visiblement', async () => {
    const { transport } = scriptedTransport({
      'DELETE /api/v1/posts/st-mienne': { ok: false, status: 500, error: 'INTERNAL_ERROR' },
      'GET /api/v1/posts/st-mienne': { ok: true, data: { id: 'st-mienne', type: 'STORY' } },
    });
    const remove: RemoveStory = (postId) =>
      deletePost({ postId, deps: { source: 'gateway', transport, queryClient: appQueryClient } });
    const host = await mountScreen(remove);
    expect(rows(host)).toEqual(['st-mienne']);

    await confirmDeleteOf(host, 'st-mienne');
    await mounter.settle();
    await mounter.settle();

    expect(rows(host)).toEqual(['st-mienne']);
    const annonce = host.querySelector('[data-my-stories-announce]');
    expect(annonce?.textContent).toBe('Échec de la suppression');
    expect(annonce?.getAttribute('data-announce-tone')).toBe('error');
    expect(annonce?.className).not.toContain('sr-only');
  });

  test('le retrait optimiste se VOIT dans le DOM avant la réponse', async () => {
    const { transport } = scriptedTransport({});
    let answer: () => void = () => undefined;
    transport.request = <T,>() =>
      new Promise<ApiResult<T>>((resolve) => {
        answer = () => resolve({ ok: true, data: null as T });
      });
    const remove: RemoveStory = (postId) =>
      deletePost({ postId, deps: { source: 'gateway', transport, queryClient: appQueryClient } });
    const host = await mountScreen(remove);

    await confirmDeleteOf(host, 'st-mienne');
    /* Elle part tout de suite, inerte, en fondu (#18335) ; la réponse n'est toujours pas venue. */
    expect(host.querySelectorAll('li[data-my-story="st-mienne"]:not([inert])')).toHaveLength(0);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(rows(host)).toEqual([]);
    expect(host.querySelectorAll('[data-my-stories-empty]').length).toBe(1);

    await act(async () => {
      answer();
    });
    await mounter.settle();
    expect(rows(host)).toEqual([]);
    expect(host.querySelector('[data-my-stories-announce]')?.textContent).toBe('Story supprimée');
  });

  test('le focus rejoint le titre de l’écran, jamais `<body>`', async () => {
    const gateway = deferredRemove();
    const host = await mountScreen(gateway.remove);
    await confirmDeleteOf(host, 'st-mienne');
    await mounter.settle();
    expect(document.activeElement?.tagName).toBe('H1');
    expect(document.activeElement?.textContent).toBe('Mes stories');
    await gateway.answer('done');
  });
});

describe('StoriesMineView — la carte supprimée sort gardée montée (#18335)', () => {
  test('suppression confirmée : la carte reste montée, inerte, puis quitte la grille', async () => {
    const { transport } = scriptedTransport({});
    let answer: () => void = () => undefined;
    transport.request = <T,>() =>
      new Promise<ApiResult<T>>((resolve) => {
        answer = () => resolve({ ok: true, data: null as T });
      });
    const remove: RemoveStory = (postId) => deletePost({ postId, deps: { source: 'gateway', transport, queryClient: appQueryClient } });
    const host = await mountScreen(remove);

    await menuOf(host, 'st-mienne');
    await mounter.click(deleteEntryOf(host, 'st-mienne'));
    act(() => host.querySelector<HTMLButtonElement>('[data-confirm-dialog="my-story-delete"] [data-confirm="confirm"]')!.click());
    const leaving = host.querySelector<HTMLLIElement>('li[data-my-story="st-mienne"]');
    expect(leaving).not.toBeNull();
    expect(leaving?.hasAttribute('data-row-exiting')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);

    await act(async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    await mounter.settle();
    expect(rows(host)).toEqual([]);
  });

  test('refus de la passerelle : la carte est rendue, sans sortie', async () => {
    const { transport } = scriptedTransport({
      'DELETE /api/v1/posts/st-mienne': { ok: false, status: 500, error: 'INTERNAL_ERROR' },
      'GET /api/v1/posts/st-mienne': { ok: true, data: { id: 'st-mienne', type: 'STORY' } },
    });
    const remove: RemoveStory = (postId) => deletePost({ postId, deps: { source: 'gateway', transport, queryClient: appQueryClient } });
    const host = await mountScreen(remove);

    await confirmDeleteOf(host, 'st-mienne');
    await mounter.settle();
    await mounter.settle();
    const card = host.querySelector<HTMLLIElement>('li[data-my-story="st-mienne"]');
    expect(card).not.toBeNull();
    expect(card?.hasAttribute('data-row-exiting')).toBe(false);
    expect(card?.hasAttribute('inert')).toBe(false);
  });
});

describe('StoriesMineView — hors ligne, l’écran le dit AVANT le geste', () => {
  test('« Supprimer » est éteint et un bandeau dit pourquoi ; rien ne part', async () => {
    const gateway = deferredRemove();
    setOnline(false);
    const host = await mountScreen(gateway.remove);

    expect(host.querySelector('[data-my-stories-offline]')?.textContent).toContain('Hors ligne');
    await menuOf(host, 'st-mienne');
    expect(deleteEntryOf(host, 'st-mienne')).toBeNull();
    expect(host.querySelector('li[data-my-story="st-mienne"] [data-viewer-menu-item="edit"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-confirm-dialog="my-story-delete"]').length).toBe(0);
    expect(gateway.calls).toEqual([]);
  });

  test('le réseau revenu rallume « Supprimer » et retire le bandeau', async () => {
    setOnline(false);
    const host = await mountScreen(deferredRemove().remove);
    await act(async () => {
      setOnline(true);
    });
    await mounter.settle();
    expect(host.querySelectorAll('[data-my-stories-offline]').length).toBe(0);
    await menuOf(host, 'st-mienne');
    expect(deleteEntryOf(host, 'st-mienne')).not.toBeNull();
  });
});

describe('StoriesMineView — le « … » de la vignette', () => {
  test('« Modifier » rouvre la story dans le studio', async () => {
    window.history.replaceState(null, '', '/stories/mine');
    const host = await mountScreen();
    await menuOf(host, 'st-mienne');
    const edit = host.querySelector<HTMLButtonElement>('li[data-my-story="st-mienne"] [data-viewer-menu-item="edit"]');
    expect(edit?.textContent).toContain('Modifier');
    await mounter.click(edit);
    expect(window.location.pathname).toBe('/posts/st-mienne/edit');
  });
});

describe('StoriesMineView — un export lancé depuis le lecteur progresse aussi sur la carte', () => {
  test('la vignette porte l’anneau tant que le job tourne, et son bouton l’annule', async () => {
    const host = await mountScreen();
    const card = () => host.querySelector('li[data-my-story="st-mienne"]');
    expect(card()?.querySelector('[data-story-save-ring]')).toBeNull();
    const started: storySaveStore.StorySaveJobHandle[] = [];
    await act(async () => {
      const job = storySaveStore.start('st-mienne');
      if (job !== null) started.push(job);
    });
    try {
      expect(card()?.querySelector('[data-story-save-ring]')).not.toBeNull();
      const cancel = card()?.querySelector<HTMLButtonElement>('[data-story-save-cancel]');
      expect(cancel?.getAttribute('aria-label')).toBe('Annuler l’enregistrement');
      await mounter.click(cancel ?? null);
      expect(storySaveStore.getState('st-mienne')).toBeNull();
      expect(card()?.querySelector('[data-story-save-ring]')).toBeNull();
    } finally {
      for (const job of started) job.finish();
    }
  });
});

describe('StoriesMineView — « Enregistrer » au menu « … » de la carte, comme iOS', () => {
  test('placé entre « Envoyer » et « Modifier », il lance le même export que le rail, dont la carte montre l’anneau', async () => {
    const host = await mountScreen();
    const saveEntry = () => host.querySelector('li[data-my-story="st-mienne"] [data-viewer-menu-item="save"]');
    await menuOf(host, 'st-mienne');
    for (let tour = 0; tour < 50 && saveEntry() === null; tour++) {
      await menuOf(host, 'st-mienne');
      await mounter.settle();
      await menuOf(host, 'st-mienne');
    }
    const items = [...host.querySelectorAll('li[data-my-story="st-mienne"] [role="menuitem"]')].map((el) => el.getAttribute('data-viewer-menu-item'));
    expect(items.indexOf('save')).toBe(items.indexOf('share') + 1);
    expect(items.indexOf('edit')).toBe(items.indexOf('save') + 1);
    const seen: boolean[] = [];
    const unsubscribe = storySaveStore.subscribe(() => {
      if (storySaveStore.getState('st-mienne') === null) return;
      seen.push(host.querySelector('li[data-my-story="st-mienne"] [data-story-save-ring]') !== null);
    });
    try {
      host.querySelector<HTMLButtonElement>('li[data-my-story="st-mienne"] [data-viewer-menu-item="save"]')?.click();
      expect(seen.length).toBeGreaterThan(0);
      await mounter.settle();
    } finally {
      unsubscribe();
      storySaveStore.cancel('st-mienne');
    }
  });
});
