import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { settle } from '@/test-support/kernel-bench';

import OwnMediaPanel, { type OwnMediaDeps } from './composer-own-media-panel';

const mounter = createActMounter();
const clients: QueryClient[] = [];
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(async () => {
  await mounter.unmountAll();
  clients.splice(0).forEach((client) => client.unmount());
});
afterAll(() => releaseHappyDomIfRegistered());

const PLAGE = '65f0a1b2c3d4e5f6a7b8c9d0';
const STORY = '65f0a1b2c3d4e5f6a7b8c9d1';
const VIEUX = '65f0a1b2c3d4e5f6a7b8c9d2';

type Origin = { readonly postId: string; readonly type: string; readonly createdAt: string; readonly excerpt?: string; readonly mediaIndex?: number; readonly mediaCount?: number; readonly copiesEphemeralSource?: boolean };
const row = (id: string, origin: Origin, over: Record<string, unknown> = {}) => ({ id, mimeType: 'image/jpeg', fileUrl: `/uploads/${id}.jpg`, thumbnailUrl: null, originalName: `${id}.jpg`, origin: { mediaIndex: 0, mediaCount: 1, copiesEphemeralSource: false, ...origin }, ...over });

const beach = { postId: PLAGE, type: 'POST', createdAt: '2026-12-09T12:00:00.000Z', excerpt: 'À la plage', mediaCount: 2 };
const POSTS = [row('b2', { ...beach, mediaIndex: 1 }), row('b1', beach), row('v1', { postId: VIEUX, type: 'POST', createdAt: '2026-11-15T12:00:00.000Z' })];
const STORIES = [row('s1', { postId: STORY, type: 'STORY', createdAt: '2026-12-02T12:00:00.000Z' }, { mimeType: 'video/mp4', duration: 12_000 })];

const ok = (data: readonly unknown[], nextCursor?: string): ApiResult<unknown> => {
  const page = nextCursor === undefined ? { data } : { data, pagination: { nextCursor } };
  return { ok: true, ...page } as ApiResult<unknown>;
};
const NONE = (typed: string): string => `Aucune publication ne contient «\u00a0${typed}\u00a0»`;
const served = (path: string): ApiResult<unknown> => {
  const query = new URL(path, 'https://x.test').searchParams;
  if (query.has('q')) return ok(query.get('kind') === 'post' && query.get('q') === 'plage' ? POSTS.slice(0, 2) : []);
  return ok(query.get('kind') === 'post' ? POSTS : query.get('kind') === 'story' ? STORIES : []);
};

async function scenes(options: { readonly answer?: (path: string) => ApiResult<unknown> | Promise<ApiResult<unknown>>; readonly attached?: readonly string[]; readonly text?: string } = {}) {
  const asked: string[] = [];
  const written: string[] = [];
  const deps: OwnMediaDeps = {
    client: new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    transport: { request: async <T,>(request: HttpRequest) => (asked.push(request.path), (await (options.answer ?? served)(request.path)) as ApiResult<T>) },
    fetchPiece: async (media) => ({ status: 'ready', blob: new Blob(['octets']), fileName: media.originalName }),
    kernel: { isOffered: () => false, keepsLinks: () => false, prepare: async () => undefined, keep: async () => undefined, openConversation: () => undefined, Page: () => null },
  };
  deps.client.mount();
  clients.push(deps.client);
  const drawn = (text: string) => <OwnMediaPanel deps={deps} text={kernelTextOf('fr')} links={null} canBrowse message={{ text, onText: (next) => void written.push(next) }} attached={options.attached ?? []} onJoin={() => undefined} onLeave={() => undefined} onBack={() => undefined} onClose={() => undefined} />;
  const host = await mounter.mount(drawn(options.text ?? ''));
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 300 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.innerHTML}`);
  };
  const tiles = (): readonly (string | null)[] => [...host.querySelectorAll('[data-scene-media]')].map((tile) => tile.getAttribute('data-scene-media'));
  return { host, asked, written, until, tiles, say: (text: string) => mounter.rerender(host, drawn(text)), type: (value: string) => mounter.type(host, '[data-own-search]', value) };
}

/** Un moment sous les 300 ms de la frappe : ce qui se voit là n'a rien attendu. */
const AT_ONCE = 20;
const said = (host: ParentNode): readonly [boolean, string | undefined] => [host.querySelector('[role="progressbar"]') !== null, host.querySelector('[role="alert"], p[role="status"]')?.textContent ?? undefined];
const headings = (host: ParentNode): readonly string[] => [...host.querySelectorAll('[data-scene-section] h3')].map((title) => title.textContent ?? '');
const wrote = (path: string): string | null => new URL(path, 'https://x.test').searchParams.get('q');

describe('mes publications, rangées comme sur l’iPhone (#24418)', () => {
  test('une section par publication, titrée par son texte, son genre et son jour ; ses médias dans son ordre', async () => {
    const s = await scenes();
    await s.until('les sections', () => s.tiles().length === 4);
    expect(headings(s.host)).toEqual(['À la plage · Publication · 9 déc.', 'Story · 2 déc.', 'Publication · 15 nov.']);
    expect(s.tiles()).toEqual(['b1', 'b2', 's1', 'v1']);
    const [first] = s.host.querySelectorAll('[data-scene-section] ul');
    expect(s.host.querySelector(`[id="${first?.getAttribute('aria-labelledby')}"]`)?.textContent).toBe('À la plage · Publication · 9 déc.');
  });

  test('une tuile dit sa publication, sa place quand elles sont plusieurs, et son rang une fois jointe', async () => {
    const s = await scenes({ attached: ['scene:b2'] });
    await s.until('les tuiles', () => s.tiles().length === 4);
    expect(['b1', 'b2', 's1'].map((id) => s.host.querySelector(`[data-scene-media="${id}"]`)?.getAttribute('aria-label'))).toEqual(['À la plage · Publication · 9 déc., 1 sur 2', 'À la plage · Publication · 9 déc., 2 sur 2, Joint, numéro 1', 'Story · 2 déc.']);
  });
});

describe('chercher dans mes publications (#24418)', () => {
  test('le texte filtre sous le doigt, puis la passerelle cherche dans tous les genres', async () => {
    const s = await scenes();
    await s.until('le champ', () => s.host.querySelector('[data-own-search]') !== null);
    expect(s.host.querySelector('[data-own-search]')?.getAttribute('aria-label')).toBe('Chercher dans mes publications');
    s.type('plage');
    expect([s.tiles(), s.asked.some((path) => wrote(path) !== null)]).toEqual([['b1', 'b2'], false]);
    await s.until('la demande', () => s.asked.filter((path) => wrote(path) === 'plage').length === 3);
    expect(s.tiles()).toEqual(['b1', 'b2']);
  });

  test('l’absence ne se dit qu’une fois la passerelle entendue, et vider le champ rend tout', async () => {
    const answers: ((answer: ApiResult<unknown>) => void)[] = [];
    const s = await scenes({ answer: (path) => (wrote(path) === null ? served(path) : new Promise((resolve) => answers.push(resolve))) });
    await s.until('le champ', () => s.host.querySelector('[data-own-search]') !== null);
    s.type('montagne');
    await s.until('la demande', () => answers.length === 3);
    expect([s.tiles(), s.host.textContent?.includes('Aucune publication ne contient'), s.host.querySelector('[role="progressbar"]') !== null]).toEqual([[], false, true]);
    await act(async () => answers.forEach((answer) => answer(ok([]))));
    await s.until('le vide', () => s.host.querySelector('[role="status"]')?.textContent === 'Aucune publication ne contient «\u00a0montagne\u00a0»');
    expect(s.host.querySelector('[data-own-search]')).not.toBeNull();
    s.type('');
    expect([s.tiles(), ...said(s.host)]).toEqual([['b1', 'b2', 's1', 'v1'], false, undefined]);
    await act(() => settle(AT_ONCE));
    expect([s.tiles(), ...said(s.host)]).toEqual([['b1', 'b2', 's1', 'v1'], false, undefined]);
  });

  test('un champ vidé oublie son texte : en écrire un autre aussitôt ne redemande pas l’ancien', async () => {
    const s = await scenes();
    await s.until('le champ', () => s.host.querySelector('[data-own-search]') !== null);
    const asks = (typed: string): number => s.asked.filter((path) => wrote(path) === typed).length;
    s.type('montagne');
    await s.until('le vide', () => said(s.host)[1] === NONE('montagne'));
    s.type('');
    await act(() => settle(AT_ONCE));
    s.type('plage');
    await s.until('la demande', () => asks('plage') === 3);
    expect(asks('montagne')).toBe(3);
  });

  test('vider le champ après une recherche en panne rend tout aussitôt, l’erreur part avec elle', async () => {
    const s = await scenes({ answer: (path) => (wrote(path) === null ? served(path) : ({ ok: false, status: 500 } as ApiResult<unknown>)) });
    await s.until('le champ', () => s.host.querySelector('[data-own-search]') !== null);
    s.type('plage');
    await s.until('la panne', () => s.host.querySelector('[role="alert"]') !== null);
    expect(s.tiles()).toEqual([]);
    s.type('');
    expect([s.tiles(), ...said(s.host)]).toEqual([['b1', 'b2', 's1', 'v1'], false, undefined]);
  });

  test('un autre texte juste après une recherche sans résultat filtre aussitôt ce qui est déjà là', async () => {
    const s = await scenes();
    await s.until('le champ', () => s.host.querySelector('[data-own-search]') !== null);
    s.type('montagne');
    await s.until('le vide', () => said(s.host)[1] === NONE('montagne'));
    s.type('plage');
    await act(() => settle(AT_ONCE));
    expect([s.tiles(), ...said(s.host)]).toEqual([['b1', 'b2'], false, undefined]);
  });

  test('un texte raccourci après une recherche sans résultat aussi : rien trouvé ne vaut pas pour lui', async () => {
    const s = await scenes();
    await s.until('le champ', () => s.host.querySelector('[data-own-search]') !== null);
    s.type('plagex');
    await s.until('le vide', () => said(s.host)[1] === NONE('plagex'));
    s.type('plage');
    await act(() => settle(AT_ONCE));
    expect([s.tiles(), ...said(s.host)]).toEqual([['b1', 'b2'], false, undefined]);
  });

  test('la suite ne se demande pas tant que la recherche n’a pas répondu : ce serait celle d’un autre texte', async () => {
    const answers: ((answer: ApiResult<unknown>) => void)[] = [];
    const s = await scenes({ answer: (path) => (wrote(path) === null ? (path.includes('kind=post') ? ok(POSTS, 'c2') : served(path)) : new Promise((resolve) => answers.push(resolve))) });
    const hasEnd = (): boolean => s.host.querySelector('[data-scene-end]') !== null;
    await s.until('la suite de la liste', hasEnd);
    s.type('plage');
    expect([s.tiles(), hasEnd()]).toEqual([['b1', 'b2'], false]);
    await s.until('la demande', () => answers.length === 3);
    expect([s.tiles(), hasEnd()]).toEqual([['b1', 'b2'], false]);
    await act(async () => answers.forEach((answer) => answer(ok(POSTS.slice(0, 2), 'c3'))));
    await s.until('la suite de la recherche', hasEnd);
  });

  test('hors ligne, ce qui est déjà là se filtre encore ; sans rien, la coupure se dit', async () => {
    const s = await scenes();
    await s.until('le champ', () => s.host.querySelector('[data-own-search]') !== null);
    try {
      await act(async () => onlineManager.setOnline(false));
      s.type('plage');
      await act(() => settle(350));
      expect(s.tiles()).toEqual(['b1', 'b2']);
      s.type('montagne');
      await s.until('la coupure', () => s.host.querySelector('[role="alert"]')?.textContent === 'Pas de connexion. Réessaie une fois en ligne.');
      expect(s.host.querySelector('[role="progressbar"]')).toBeNull();
    } finally {
      await act(async () => onlineManager.setOnline(true));
    }
  });

  test('hors ligne après une recherche sans résultat, tout ce qui est déjà là se cherche encore', async () => {
    const s = await scenes();
    await s.until('le champ', () => s.host.querySelector('[data-own-search]') !== null);
    s.type('montagne');
    await s.until('le vide', () => s.host.querySelector('[role="status"]')?.textContent === 'Aucune publication ne contient «\u00a0montagne\u00a0»');
    try {
      await act(async () => onlineManager.setOnline(false));
      s.type('plage');
      await act(() => settle(350));
      expect(s.tiles()).toEqual(['b1', 'b2']);
    } finally {
      await act(async () => onlineManager.setOnline(true));
    }
  });

  test('sans aucun texte dans mes publications, le champ ne paraît pas', async () => {
    const s = await scenes({ answer: (path) => ok(path.includes('kind=story') ? STORIES : []) });
    await s.until('la story', () => s.tiles().length === 1);
    expect(s.host.querySelector('[data-own-search]')).toBeNull();
  });
});

describe('la publication entière en carte (#24418)', () => {
  const card = (host: ParentNode, postId: string) => host.querySelector<HTMLButtonElement>(`[data-scene-section="${postId}"] [data-scene-card]`);

  test('un toucher écrit son adresse dans le message sans quitter le panneau, un second la retire', async () => {
    const s = await scenes({ text: 'regarde' });
    await s.until('la carte', () => card(s.host, PLAGE) !== null);
    const button = card(s.host, PLAGE);
    expect([button?.getAttribute('aria-label'), button?.getAttribute('aria-pressed')]).toEqual(['Ajouter le lien au message, À la plage · Publication · 9 déc.', 'false']);
    await act(async () => button?.click());
    expect(s.written).toEqual([`regarde https://meeshy.me/post/${PLAGE}`]);
    await s.say(`regarde https://meeshy.me/post/${PLAGE}`);
    expect([card(s.host, PLAGE)?.getAttribute('aria-pressed'), card(s.host, VIEUX)?.getAttribute('aria-pressed')]).toEqual(['true', 'false']);
    await act(async () => card(s.host, PLAGE)?.click());
    expect(s.written.at(-1)).toBe('regarde');
  });

  test('une story qui n’est plus en ligne, ou recopiée d’un autre, n’en propose pas', async () => {
    const copied = row('c1', { postId: VIEUX, type: 'POST', createdAt: '2026-12-02T12:00:00.000Z', copiesEphemeralSource: true });
    const s = await scenes({ answer: (path) => ok(path.includes('kind=story') ? STORIES : path.includes('kind=post') ? [copied] : []) });
    await s.until('les tuiles', () => s.tiles().length === 2);
    expect(s.host.querySelector('[data-scene-card]')).toBeNull();
  });
});

const box = (top: number, height: number): DOMRect => ({ x: 0, y: top, left: 0, right: 0, width: 0, top, height, bottom: top + height, toJSON: () => null });

/** Le panneau mesuré à la main : 300 px de haut, les trois sections à 100, 400 et 700 px, et un défilement qui s'arrête en bas de liste comme celui du navigateur. */
const measured = (host: HTMLElement, { tops = [100, 400, 700], height = 300 }: { readonly tops?: readonly number[]; readonly height?: number } = {}) => {
  const body = host.querySelector<HTMLElement>('[data-own-body]');
  const list = host.querySelector<HTMLElement>('[data-scene-list]');
  if (body === null || list === null) throw new Error('le panneau n’est pas là');
  let reached = 0;
  Object.defineProperties(body, {
    clientHeight: { configurable: true, value: height },
    scrollHeight: { configurable: true, value: 1000 },
    scrollTop: { configurable: true, get: () => reached, set: (top: number) => void (reached = Math.min(1000 - height, Math.max(0, top))) },
  });
  body.getBoundingClientRect = () => box(0, height);
  list.getBoundingClientRect = () => box(100 - body.scrollTop, 900);
  host.querySelectorAll<HTMLElement>('[data-scene-section]').forEach((section, index) => (section.getBoundingClientRect = () => box((tops[index] ?? 0) - body.scrollTop, (tops[index + 1] ?? 1000) - (tops[index] ?? 0))));
  return { body, scrollTo: (top: number) => act(async () => { body.scrollTop = top; body.dispatchEvent(new Event('scroll')); await settle(40); }) };
};

describe('la poignée par date (#24418)', () => {
  const rail = (host: ParentNode) => host.querySelector<HTMLElement>('[role="slider"]');
  const bubble = (host: ParentNode): string | undefined => host.querySelector('[data-date-bubble]')?.textContent ?? undefined;
  const held = (host: ParentNode) => {
    const target = rail(host);
    if (target === null) throw new Error('la poignée est partie');
    target.getBoundingClientRect = () => box(100, 200);
    return (type: string, clientY: number, button = 0) => act(async () => { target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientY, button, pointerId: 1 })); await settle(5); });
  };
  const press = (target: HTMLElement | null, key: string) => act(async () => { target?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await settle(5); });

  test('un mois seulement : pas de poignée', async () => {
    const s = await scenes({ answer: (path) => ok(path.includes('kind=story') ? STORIES : []) });
    await s.until('la story', () => s.tiles().length === 1);
    await measured(s.host).scrollTo(0);
    expect([rail(s.host) !== null, s.host.querySelector<HTMLElement>('[data-scene-list]')?.style.paddingInlineEnd]).toEqual([false, '']);
  });

  test('deux mois : la liste lui laisse sa marge, et elle se tient au bord de fin, donc à gauche en arabe', async () => {
    const s = await scenes();
    await s.until('les tuiles', () => s.tiles().length === 4);
    await measured(s.host).scrollTo(0);
    const style = rail(s.host)?.style;
    expect([s.host.querySelector<HTMLElement>('[data-scene-list]')?.style.paddingInlineEnd, style?.insetInlineEnd, style?.left, style?.right]).toEqual(['26px', '-42px', '', '']);
  });

  test('sous 72 px, sa piste n’a plus où glisser : elle ne se dessine pas', async () => {
    const s = await scenes();
    await s.until('les tuiles', () => s.tiles().length === 4);
    await measured(s.host, { height: 187 }).scrollTo(0);
    expect(rail(s.host) !== null).toBe(false);
    await measured(s.host, { height: 188 }).scrollTo(0);
    expect(rail(s.host)?.style.height).toBe('72px');
  });

  test('un dernier mois trop court pour remonter en haut reste dit après la touche Fin, jusqu’au défilement suivant', async () => {
    const s = await scenes();
    await s.until('les tuiles', () => s.tiles().length === 4);
    const { body, scrollTo } = measured(s.host, { tops: [100, 400, 900] });
    await scrollTo(0);
    await press(rail(s.host), 'End');
    await scrollTo(body.scrollTop);
    expect([body.scrollTop, rail(s.host)?.getAttribute('aria-valuetext')]).toEqual([700, 'Nov. 2026']);
    await scrollTo(690);
    expect(rail(s.host)?.getAttribute('aria-valuetext')).toBe('Déc. 2026');
  });

  test('un tirage que le système interrompt rend la main au défilement, et sa bulle part', async () => {
    const s = await scenes();
    await s.until('les tuiles', () => s.tiles().length === 4);
    const { body, scrollTo } = measured(s.host);
    await scrollTo(0);
    const point = held(s.host);
    await point('pointerdown', 290);
    expect([bubble(s.host), body.scrollTop]).toEqual(['Nov. 2026', 692]);
    await point('pointercancel', 290);
    expect(bubble(s.host)).toBeUndefined();
    await point('pointermove', 110);
    expect(body.scrollTop).toBe(692);
    await scrollTo(60);
    expect([rail(s.host)?.getAttribute('aria-valuetext'), rail(s.host)?.style.height]).toEqual(['Déc. 2026', '244px']);
  });

  test('un autre bouton que le premier n’y touche pas', async () => {
    const s = await scenes();
    await s.until('les tuiles', () => s.tiles().length === 4);
    const { body, scrollTo } = measured(s.host);
    await scrollTo(0);
    const point = held(s.host);
    await point('pointerdown', 290, 2);
    await point('pointermove', 290);
    expect([bubble(s.host), body.scrollTop, rail(s.host)?.getAttribute('aria-valuetext')]).toEqual([undefined, 0, 'Déc. 2026']);
  });

  test('elle dit le mois montré, suit le défilement, et chaque flèche mène au mois voisin', async () => {
    const s = await scenes();
    await s.until('les tuiles', () => s.tiles().length === 4);
    const { body, scrollTo } = measured(s.host);
    const said = () => ['aria-label', 'aria-orientation', 'aria-valuetext', 'aria-valuenow'].map((name) => rail(s.host)?.getAttribute(name));
    await scrollTo(0);
    expect(said()).toEqual(['Défiler par date', 'vertical', 'Déc. 2026', '1']);
    await press(rail(s.host), 'ArrowDown');
    expect([said().slice(2), body.scrollTop]).toEqual([['Nov. 2026', '0'], 692]);
    await press(rail(s.host), 'ArrowUp');
    expect([said().slice(2), body.scrollTop]).toEqual([['Déc. 2026', '1'], 92]);
    await press(rail(s.host), 'End');
    expect(body.scrollTop).toBe(692);
    await scrollTo(450);
    expect(rail(s.host)?.getAttribute('aria-valuetext')).toBe('Déc. 2026');
  });

  test('tirée, elle saute au mois sous le doigt sans bouger elle-même, et l’annonce dans une bulle qui part au relâcher', async () => {
    const s = await scenes();
    await s.until('les tuiles', () => s.tiles().length === 4);
    const { body, scrollTo } = measured(s.host);
    await scrollTo(0);
    const target = rail(s.host);
    if (target === null) throw new Error('la poignée est partie');
    const point = held(s.host);
    await point('pointermove', 290);
    expect(body.scrollTop).toBe(0);
    expect(target.style.height).toBe('184px');
    await point('pointerdown', 290);
    await scrollTo(692);
    expect([body.scrollTop, s.host.querySelector('[data-date-bubble]')?.textContent, target.style.height]).toEqual([692, 'Nov. 2026', '184px']);
    await point('pointermove', 110);
    expect([body.scrollTop, s.host.querySelector('[data-date-bubble]')?.textContent]).toEqual([92, 'Déc. 2026']);
    await point('pointerup', 110);
    expect(s.host.querySelector('[data-date-bubble]')).toBeNull();
  });

  test('elle longe ce que la liste montre : sous le champ au repos, sur toute la hauteur une fois défilée', async () => {
    const s = await scenes();
    await s.until('les tuiles', () => s.tiles().length === 4);
    const { scrollTo } = measured(s.host);
    const heights: (string | undefined)[] = [];
    for (const top of [0, 60, 450]) {
      await scrollTo(top);
      heights.push(rail(s.host)?.style.height);
    }
    expect(heights).toEqual(['184px', '244px', '284px']);
  });

  test('atteinte au clavier, elle se voit et dit son mois ; Tab entre dans la publication montrée, pas au début de la liste', async () => {
    const s = await scenes();
    await s.until('les tuiles', () => s.tiles().length === 4);
    const { scrollTo } = measured(s.host);
    await scrollTo(0);
    expect(s.host.querySelector('[data-date-focus]')).toBeNull();
    await act(async () => rail(s.host)?.focus());
    expect([s.host.querySelector('[data-date-focus]') !== null, s.host.querySelector('[data-date-bubble]')?.textContent]).toEqual([true, 'Déc. 2026']);
    await press(rail(s.host), 'ArrowDown');
    await press(rail(s.host), 'Tab');
    expect(document.activeElement).toBe(s.host.querySelector(`[data-scene-section="${VIEUX}"] [data-scene-card]`));
  });
});
