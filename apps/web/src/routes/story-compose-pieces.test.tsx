import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, describe, expect, test } from 'bun:test';

import { SCENE_LINK_STYLES } from '@meeshy/shared/utils/scene-sticker-style';

import { apiDeps } from '@/lib/api/deps';
import { createHttpTransport, type HttpTransport } from '@/lib/api/http';
import { postQueryKey } from '@/lib/api/publication-detail';
import { appQueryClient } from '@/lib/api/query-client';
import { loadSceneObjectCatalog } from '@/lib/i18n-scene-object-catalog';
import { createStudioDraftStore, type StudioDraftStore } from '@/lib/stories/studio-draft-store';
import { IMPRESSION_DWELL_MS, readingTelemetry } from '@/lib/view/reading-telemetry';
import { MENTION_REMOTE_DEBOUNCE_MS } from '@/lib/view/use-mention-suggestions';
import StoryComposeScreen, { type StoryStudioDeps } from '@/routes/story-compose';
import { VIEWER_ID, addDoor, fakeRect, flush, harness, image, mount, onePageSnapshot, publishButton, registerStudioBench, tapStageAt, typeText } from '@/test-support/story-studio-bench';
import { stubGlobal } from '@/test-support/global-patch';

/**
 * **POSER UN LIEN, UNE MENTION, UNE PUBLICATION** (#26804, #26805, #26806) —
 * les GESTES du studio, du panneau « Ajouter » à la publication. Ce que chaque
 * geste écrit est à `studio-pieces.test.ts`.
 */
registerStudioBench();
beforeAll(async () => {
  await Promise.all([loadSceneObjectCatalog('fr'), import('@/routes/story-compose-piece-panel'), import('@/components/scene-link-sticker'), import('@/components/scene-content-card')]);
});

const POST_ID = '65f0a1b2c3d4e5f6a7b8c9d0';

const click = (element: Element | null | undefined) => {
  if (element === null || element === undefined) throw new Error('élément absent');
  act(() => (element as HTMLElement).click());
};
const write = (field: HTMLInputElement | null, value: string) => {
  if (field === null) throw new Error('champ absent');
  act(() => {
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const layers = (drafts: StudioDraftStore) => (drafts.get(VIEWER_ID)?.pages[0]?.texts ?? []) as ReadonlyArray<{ readonly id: string; readonly text: string; readonly link?: { readonly templateId: string; readonly slots: Record<string, string> }; readonly mention?: { readonly userId: string } }>;
const forms = (drafts: StudioDraftStore) => layers(drafts).map((layer) => layer.link?.templateId ?? layer.text);
const option = (host: ParentNode, id: string) => host.querySelector(`[data-story-option="${id}"]`);
const panel = (host: ParentNode) => host.querySelector<HTMLElement>('[data-story-piece-panel]');
const field = (host: ParentNode) => host.querySelector<HTMLInputElement>('[data-story-piece-panel] input');
const formChoice = (host: ParentNode, form: string) => host.querySelector(`[data-story-piece-form="${form}"]`);
const refusal = (host: ParentNode) => host.querySelector('[data-story-piece-panel] [role="alert"]')?.textContent ?? null;

const open = async (host: ParentNode, tile: 'link' | 'mention' | 'publication') => {
  click(addDoor(host));
  await flush(() => host.querySelector(`[data-composer-source="scene-${tile}"]`) !== null);
  click(host.querySelector(`[data-composer-source="scene-${tile}"]`));
  await flush(() => field(host) !== null);
};

const studio = (options: { readonly deps?: Partial<StoryStudioDeps>; readonly drafts?: StudioDraftStore } = {}) => {
  const drafts = options.drafts ?? createStudioDraftStore(null);
  const bench = harness({ drafts });
  return { drafts, bench, host: mount({ ...bench.deps, ...options.deps }, 'POST') };
};

/** Deux touchers rapprochés sur l'objet peint — comme le doigt. */
const doubleTap = async (host: ParentNode, id: string) => {
  await flush(() => host.querySelector(`[data-scene-object-id="${id}"]`) !== null);
  host.querySelector<HTMLElement>(`[data-scene-object-id="${id}"]`)!.getBoundingClientRect = () => fakeRect({ top: 300, left: 50, width: 100, height: 60 });
  tapStageAt(host, { clientX: 100, clientY: 330 });
  tapStageAt(host, { clientX: 100, clientY: 330 });
  await flush();
};

const posedLink = async (address = 'exemple.fr/page', form = 'link.card') => {
  const bench = studio();
  await open(bench.host, 'link');
  write(field(bench.host), address);
  click(formChoice(bench.host, form));
  await flush(() => panel(bench.host) === null);
  return { ...bench, id: layers(bench.drafts)[0]!.id };
};

describe('« Ajouter » offre un lien, une mention, une publication', () => {
  test('les trois portes suivent les fichiers ; toucher un lien l’adresse sous six formes', async () => {
    const { host } = studio();
    click(addDoor(host));
    await flush(() => host.querySelector('[data-composer-source="scene-link"]') !== null);
    expect([...host.querySelectorAll('[data-composer-source]')].map((tile) => tile.getAttribute('data-composer-source')).slice(-3)).toEqual(['scene-link', 'scene-mention', 'scene-publication']);
    click(host.querySelector('[data-composer-source="scene-link"]'));
    await flush(() => panel(host) !== null);
    expect([...host.querySelectorAll('[data-story-piece-form]')].map((choice) => choice.getAttribute('data-story-piece-form'))).toEqual([...SCENE_LINK_STYLES]);
  });

  test('une adresse, puis une forme : le lien est posé dans cette forme, le panneau se referme, ses gestes sont à droite', async () => {
    const { host, drafts } = await posedLink('exemple.fr/page', 'link.button');
    expect(layers(drafts).map((layer) => layer.link)).toEqual([{ templateId: 'link.button', slots: { linkUrl: 'https://exemple.fr/page', linkHost: 'exemple.fr' } }]);
    await flush(() => host.querySelector('[data-scene-link="link.button"]') !== null);
    expect(host.querySelector('[data-scene-stage] [data-scene-link="link.button"]')).not.toBeNull();
    expect(option(host, 'object:restyle')).not.toBeNull();
    expect(host.querySelector('#story-studio-text')).toBeNull();
  });

  test('ce qui n’est pas une adresse du web est refusé, et rien ne se pose', async () => {
    const { host, drafts } = studio();
    await open(host, 'link');
    for (const value of ['javascript:alert(1)', 'file:///etc/passwd', 'bonjour', '']) {
      write(field(host), value);
      click(formChoice(host, 'link.card'));
      expect(refusal(host)).toContain('https');
      expect(layers(drafts).every((layer) => layer.link === undefined)).toBe(true);
    }
    write(field(host), 'exemple.fr');
    expect(refusal(host)).toBeNull();
  });

  test('« Coller » remplit le champ de ce que porte le presse-papiers', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
    Object.defineProperty(globalThis.navigator, 'clipboard', { configurable: true, value: { readText: async () => ' https://colle.fr/a ' } });
    try {
      const { host, drafts } = studio();
      await open(host, 'link');
      click(host.querySelector('[data-story-piece-paste]'));
      await flush(() => field(host)?.value !== '');
      expect(field(host)?.value).toBe('https://colle.fr/a');
      click(host.querySelector('[data-story-piece-place]'));
      await flush();
      expect(forms(drafts)).toEqual(['link.card']);
    } finally {
      if (original !== undefined) Object.defineProperty(globalThis.navigator, 'clipboard', original);
      else Reflect.deleteProperty(globalThis.navigator, 'clipboard');
    }
  });

  test('en retouche d’une image du fil, rien de tout cela : une adresse écrite dessus reste du texte', async () => {
    const container = document.body.appendChild(document.createElement('div'));
    const root = createRoot(container);
    const retouch = { file: image(), onDone: () => undefined, onCancel: () => undefined };
    act(() => root.render(<StoryComposeScreen deps={harness({}).deps} retouch={retouch} />));
    await flush();
    expect(addDoor(container)).toBeNull();
    typeText(container, 'exemple.fr');
    click(option(container, 'edit:exit'));
    await flush(() => option(container, 'edit:exit') === null);
    expect(container.querySelector('[data-scene-link]')).toBeNull();
    expect(container.querySelector('[data-scene-object-id="text-1"]')?.textContent).toContain('exemple.fr');
    act(() => root.unmount());
    container.remove();
  });
});

describe('le double toucher change la forme', () => {
  test('d’un lien : la suivante, au même endroit ; « Annuler » rend la précédente ; « Changer de style » fait de même au clavier', async () => {
    const { host, drafts, id } = await posedLink();
    await doubleTap(host, id);
    expect(forms(drafts)).toEqual(['link.pill']);
    expect(panel(host)).toBeNull();
    click(option(host, 'undo'));
    await flush();
    expect(forms(drafts)).toEqual(['link.card']);
    click(option(host, 'object:restyle'));
    await flush();
    expect(forms(drafts)).toEqual(['link.pill']);
    expect(host.querySelector('[data-story-piece-said]')?.textContent).toBe('Pastille de lien');
  });

  test('d’un texte : il ouvre toujours sa saisie', async () => {
    const { host, drafts } = studio();
    typeText(host, 'Bonjour');
    click(option(host, 'edit:exit'));
    await flush(() => option(host, 'edit:exit') === null);
    await doubleTap(host, 'text-1');
    expect(option(host, 'edit:exit')).not.toBeNull();
    expect(option(host, 'object:restyle')).toBeNull();
    expect(forms(drafts)).toEqual(['Bonjour']);
  });

  test('« Modifier » rouvre toujours l’adresse : la changer garde l’objet et sa forme', async () => {
    const { host, drafts, id } = await posedLink('exemple.fr/page', 'link.note');
    click(option(host, 'object:edit'));
    await flush(() => field(host) !== null);
    expect(field(host)?.value).toBe('https://exemple.fr/page');
    expect(formChoice(host, 'link.note')?.getAttribute('aria-pressed')).toBe('true');
    write(field(host), 'https://autre.fr');
    click(host.querySelector('[data-story-piece-place]'));
    await flush();
    expect(layers(drafts).map((layer) => [layer.id, layer.link?.templateId, layer.link?.slots.linkUrl])).toEqual([[id, 'link.note', 'https://autre.fr']]);
  });
});

describe('un texte tapé qui est une adresse devient un lien quand on le quitte', () => {
  const leave = async (host: ParentNode) => {
    click(option(host, 'edit:exit'));
    await flush(() => option(host, 'edit:exit') === null);
  };

  test('en un pas : « Annuler » rend le texte, et le quitter encore ne le reconvertit pas', async () => {
    const { host, drafts } = studio();
    typeText(host, 'exemple.fr/page');
    expect(forms(drafts)).toEqual(['exemple.fr/page']);
    await leave(host);
    expect(forms(drafts)).toEqual(['link.card']);
    expect(host.querySelector('[data-story-piece-said]')?.textContent).toBe('Le texte est devenu un lien');
    click(option(host, 'undo'));
    await flush();
    expect(forms(drafts)).toEqual(['exemple.fr/page']);
    await doubleTap(host, 'text-1');
    await leave(host);
    expect(forms(drafts)).toEqual(['exemple.fr/page']);
  });

  test('une phrase qui contient un lien reste une phrase', async () => {
    const { host, drafts } = studio();
    typeText(host, 'Regarde https://exemple.fr');
    await leave(host);
    expect(forms(drafts)).toEqual(['Regarde https://exemple.fr']);
  });

  test('ajouter une scène pendant la saisie finit d’abord ce texte', async () => {
    const { host, drafts } = studio();
    typeText(host, 'exemple.fr');
    click(option(host, 'add-page'));
    await flush(() => drafts.get(VIEWER_ID)?.pages.length === 2);
    expect(forms(drafts)).toEqual(['link.card']);
  });

  test('publier au clavier pendant la saisie envoie le lien, pas son adresse', async () => {
    const { host, bench } = studio();
    typeText(host, 'https://exemple.fr');
    act(() => {
      host.querySelector('#story-studio-text')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    });
    await flush(() => bench.posts.length > 0);
    const objects = (bench.posts[0]?.storyEffects as { scenes: Array<{ objects: Array<{ kind: string }> }> }).scenes[0]!.objects;
    expect(objects.filter((object) => object.kind !== 'media').map((object) => object.kind)).toEqual(['sticker']);
  });
});

describe('mentionner une personne', () => {
  const choose = async (host: ParentNode, query: string, username: string) => {
    await open(host, 'mention');
    write(field(host), query);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, MENTION_REMOTE_DEBOUNCE_MS + 80));
    });
    click(host.querySelector(`[data-mention-option="${username}"]`));
    await flush(() => panel(host) === null);
  };

  test('chercher, choisir : « @pseudo » est posé ; le double toucher change sa variante ; publier la déclare PINNED', async () => {
    const { host, drafts, bench } = studio();
    await choose(host, 'Bruno', 'bruno.laurent');
    const [badge] = layers(drafts);
    expect(badge).toMatchObject({ text: '@bruno.laurent', mention: { username: 'bruno.laurent' } });
    await doubleTap(host, badge!.id);
    expect(layers(drafts)[0]).toMatchObject({ color: '4338CA', background: 'FFFFFF' });
    click(publishButton(host));
    await flush(() => bench.posts.length > 0);
    expect(bench.posts[0]?.mentions).toEqual([{ userId: badge!.mention!.userId, display: 'PINNED' }]);
  });
});

describe('poser une publication', () => {
  test('son adresse suffit : la carte se pose, et seule l’adresse part', async () => {
    const { host, bench } = studio();
    await open(host, 'publication');
    write(field(host), `https://meeshy.me/reel/${POST_ID}?utm=x`);
    click(host.querySelector('[data-story-piece-place]'));
    await flush(() => panel(host) === null);
    click(publishButton(host));
    await flush(() => bench.posts.length > 0);
    const sticker = (bench.posts[0]?.storyEffects as { scenes: Array<{ objects: Array<{ kind: string; payload: unknown }> }> }).scenes[0]!.objects.find((object) => object.kind === 'sticker')!;
    expect(sticker.payload).toEqual({ emoji: '🔗', templateId: 'link.card', slots: { linkUrl: `https://meeshy.me/reel/${POST_ID}`, linkHost: 'meeshy.me', linkContent: 'REEL' } });
  });

  test('un lien partagé `/l/<jeton>` est résolu ; une adresse qui ne mène à aucune publication est refusée', async () => {
    const asked: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return new Response(JSON.stringify({ success: true, data: { kind: 'tracking', token: 'abc123', originalUrl: `https://meeshy.me/story/${POST_ID}`, targetType: 'STORY', targetId: POST_ID, isActive: true } }), { status: 200 });
    }) as typeof fetch;
    const { host, drafts } = studio({ deps: { api: { source: 'gateway', transport: createHttpTransport({ base: '', fetchImpl }) } } });
    await open(host, 'publication');
    write(field(host), 'https://exemple.fr/page');
    click(host.querySelector('[data-story-piece-place]'));
    await flush(() => refusal(host) !== null);
    expect(refusal(host)).toBe('Cette adresse ne mène à aucune publication Meeshy');
    expect(asked).toEqual([]);
    write(field(host), 'https://meeshy.me/l/abc123');
    click(host.querySelector('[data-story-piece-place]'));
    await flush(() => panel(host) === null);
    expect(asked.some((url) => url.includes('/tracking-links/abc123/resolve'))).toBe(true);
    expect(layers(drafts)[0]?.link?.slots).toEqual({ linkUrl: `https://meeshy.me/story/${POST_ID}`, linkHost: 'meeshy.me', linkContent: 'STORY' });
  });

  test('un lien suivi posé par la porte « Lien » devient la carte dès que sa cible est connue', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ success: true, data: { kind: 'tracking', token: 'abc123', originalUrl: `https://meeshy.me/post/${POST_ID}`, targetType: 'POST', targetId: POST_ID, isActive: true } }), { status: 200 })) as unknown as typeof fetch;
    const { host, drafts } = studio({ deps: { api: { source: 'gateway', transport: createHttpTransport({ base: '', fetchImpl }) } } });
    await open(host, 'link');
    write(field(host), 'https://meeshy.me/l/abc123');
    click(formChoice(host, 'link.dark'));
    await flush(() => layers(drafts)[0]?.link?.slots.linkContent !== undefined);
    expect(layers(drafts)[0]?.link).toEqual({ templateId: 'link.dark', slots: { linkUrl: `https://meeshy.me/post/${POST_ID}`, linkHost: 'meeshy.me', linkContent: 'POST' } });
  });
});

describe('le titre de la page visée', () => {
  const served = (answer: unknown) => {
    const asked: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return new Response(JSON.stringify({ success: true, data: answer }), { status: 200 });
    }) as typeof fetch;
    return { asked, deps: { api: { source: 'gateway' as const, transport: createHttpTransport({ base: '', fetchImpl }) } } };
  };
  const page = { title: 'Dix recettes d’hiver', description: null, siteName: null, image: null };

  test('un lien posé le montre dès que la passerelle l’a lu ; « Annuler » retire le lien, pas seulement son titre', async () => {
    const { asked, deps } = served(page);
    const { host, drafts } = studio({ deps });
    await open(host, 'link');
    write(field(host), 'exemple.fr/page');
    click(formChoice(host, 'link.card'));
    await flush(() => layers(drafts)[0]?.link?.slots.linkTitle !== undefined);
    expect(asked.some((url) => url.includes(encodeURIComponent('https://exemple.fr/page')))).toBe(true);
    expect(layers(drafts)[0]?.link?.slots).toEqual({ linkUrl: 'https://exemple.fr/page', linkHost: 'exemple.fr', linkTitle: 'Dix recettes d’hiver' });
    click(option(host, 'undo'));
    await flush();
    expect(layers(drafts).every((layer) => layer.link === undefined)).toBe(true);
  });

  test('l’adresse directe d’une publication Meeshy ne le demande pas : sa carte se lit chez chaque lecteur', async () => {
    const { asked, deps } = served(page);
    const { host, drafts } = studio({ deps });
    await open(host, 'link');
    write(field(host), `https://meeshy.me/post/${POST_ID}`);
    click(formChoice(host, 'link.card'));
    await flush();
    expect(layers(drafts)[0]?.link?.slots.linkTitle).toBeUndefined();
    expect(asked.filter((url) => url.includes('link-preview'))).toEqual([]);
  });
});

describe('sur la scène du composeur, rien ne s’ouvre', () => {
  test('ni le lien, ni la mention, ni la publication ne portent de porte à toucher', async () => {
    const drafts = createStudioDraftStore(null);
    const link = (url: string, linkContent?: string) => ({ templateId: 'link.card', slots: { linkUrl: url, linkHost: 'meeshy.me', ...(linkContent === undefined ? {} : { linkContent }) } });
    drafts.set(
      VIEWER_ID,
      onePageSnapshot({
        texts: [
          { id: 'text-1', text: 'https://exemple.fr', link: link('https://exemple.fr') },
          { id: 'text-2', text: `https://meeshy.me/post/${POST_ID}`, link: link(`https://meeshy.me/post/${POST_ID}`, 'POST') },
          { id: 'text-3', text: '@lea', mention: { userId: 'u-lea', username: 'lea' } },
        ],
      }),
    );
    const { host } = studio({ drafts });
    await flush(() => host.querySelectorAll('[data-scene-stage] [data-scene-object-id]').length === 3);
    expect(host.querySelectorAll('[data-scene-stage] [data-scene-object-id] :is(a, button)')).toHaveLength(0);
    expect(option(host, 'object:restyle')).toBeNull();
  });

  test('la publication posée y est montrée sans être comptée', async () => {
    const counted: unknown[] = [];
    const record = readingTelemetry.record;
    readingTelemetry.record = (event) => void counted.push(event);
    const undo = [
      () => {
        readingTelemetry.record = record;
        appQueryClient.removeQueries({ queryKey: postQueryKey(POST_ID) });
      },
      stubGlobal(apiDeps, 'source', 'gateway'),
      stubGlobal(apiDeps, 'transport', { request: () => new Promise(() => {}) } as unknown as HttpTransport),
      stubGlobal(
        globalThis,
        'IntersectionObserver',
        class {
          constructor(private readonly callback: IntersectionObserverCallback) {}
          observe(target: Element) {
            queueMicrotask(() => this.callback([{ target, isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
          }
          unobserve() {}
          disconnect() {}
          takeRecords() {
            return [];
          }
        } as unknown as typeof IntersectionObserver,
      ),
    ];
    appQueryClient.setQueryData(postQueryKey(POST_ID), { id: POST_ID, type: 'POST', createdAt: new Date().toISOString(), content: 'Le mafé', originalLanguage: 'fr', author: { id: 'u1', username: 'amani', displayName: 'Amani', avatar: null } });
    const { host } = studio();
    await open(host, 'publication');
    write(field(host), `https://meeshy.me/post/${POST_ID}`);
    click(host.querySelector('[data-story-piece-place]'));
    await flush(() => host.querySelector('[data-scene-stage] [data-scene-content="ready"]') !== null);
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, IMPRESSION_DWELL_MS + 60)));
    undo.forEach((back) => back());
    expect(host.querySelector('[data-scene-stage] [data-scene-content="ready"]')).not.toBeNull();
    expect(counted).toEqual([]);
  });
});
