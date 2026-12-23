import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { ImagerLinkPreview } from '@/lib/export/imager-link-preview';
import type { CardSource, CardVisual } from '@/lib/export/message-card-paint';
import type { MessageCardSubject } from '@/lib/export/message-card-subject';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadExportCardCatalog } from '@/lib/i18n-export-card-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { facetsOf, imagerSheetBench, isChecked, memoryStorage, messageSubject as subject, openedFacet, photosSubject, sectionsOf, valuesOf } from '@/test-support/imager-sheet-harness';

/**
 * LES NOUVEAUTÉS DE L'ATELIER (#25965) — exporter en partie, imager un lien,
 * cadrer au doigt, et envoyer sans attendre que la carte soit prête.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const { mountSheet, tap, openFacet } = imagerSheetBench(mounter);

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadExportCardCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const pixels = (width: number, height: number) => ({ width, height }) as unknown as CardSource;
const pause = (ms: number) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const deferred = <T,>() => {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: (value: T) => settle(value) };
};

describe('exporter en tout ou partie', () => {
  test('citation, texte et médias se masquent d’un toucher ; le dernier du corps reste, et le dit', async () => {
    const { host, harness } = await mountSheet({ subject: photosSubject('p1') });
    await openFacet(host, 'parts');
    expect(valuesOf(host, 'element')).toEqual(['quote', 'text', 'media']);
    await tap(host, '[data-export-element="quote"]');
    expect(harness.painted.at(-1)?.quoted).toBeNull();
    await tap(host, '[data-export-element="text"]');
    expect(harness.painted.at(-1)?.reply.text).toBe('');
    const last = host.querySelector('[data-export-element="media"]') as HTMLButtonElement;
    expect([last.disabled, last.getAttribute('aria-description')]).toEqual([true, 'Il faut garder au moins un élément']);
    await tap(host, '[data-export-element="text"]');
    expect(harness.painted.at(-1)?.reply.text).toBe('Chez Lina, à 20 h !');
    expect((host.querySelector('[data-export-element="media"]') as HTMLButtonElement).disabled).toBe(false);
  });

  test('masquer les médias retire leur section, et ne s’enregistre pas avec le format', async () => {
    const storage = memoryStorage();
    const { host, harness } = await mountSheet({ subject: photosSubject('p1', 'p2'), storage });
    expect(sectionsOf(host)).toContain('media');
    await openFacet(host, 'parts');
    await tap(host, '[data-export-element="media"]');
    expect(sectionsOf(host)).not.toContain('media');
    expect(harness.painted.at(-1)?.media ?? []).toEqual([]);
    await tap(host, '[data-export-menu]');
    await tap(host, '[data-export-default]');
    expect([...storage.entries.values()].join()).not.toContain('hidden');
  });

  test('retirer un visuel ne recharge aucun pixel : chaque visuel gardé garde les siens', async () => {
    const [first, second] = [pixels(10, 10), pixels(20, 20)];
    const loads: string[][] = [];
    const { host, harness } = await mountSheet({
      subject: photosSubject('p1', 'p2'),
      loadSources: async (items) => {
        loads.push(items.map((item) => item.id));
        return { sources: [first, second], failed: [], dispose: () => undefined };
      },
    });
    await openFacet(host, 'pick');
    await tap(host, '[data-export-visual="p1"]');
    expect(harness.paintedSources.at(-1)).toEqual([second]);
    expect(loads).toEqual([['p1', 'p2']]);
  });
});

describe('imager un lien', () => {
  const linked: MessageCardSubject = { ...subject, reply: { author: 'Jacques', text: 'À lire https://www.lemonde.fr/idees', handle: 'jacques' } };

  test('un lien ouvre sa section : pastille, carte ou dans le texte, puis sa place', async () => {
    const { host, harness } = await mountSheet({ subject: linked });
    expect(harness.painted.at(-1)?.webLink).toMatchObject({ form: 'card', place: 'below', host: 'lemonde.fr' });
    expect(harness.painted.at(-1)?.reply.text).toBe('À lire');
    await openFacet(host, 'linkForm');
    expect(valuesOf(host, 'link-form')).toEqual(['text', 'chip', 'card']);
    await tap(host, '[data-export-link-form="chip"]');
    expect(harness.painted.at(-1)?.webLink?.form).toBe('chip');
    await openFacet(host, 'linkPlace');
    await tap(host, '[data-export-link-place="above"]');
    expect(harness.painted.at(-1)?.webLink?.place).toBe('above');
    await openFacet(host, 'linkForm');
    await tap(host, '[data-export-link-form="text"]');
    expect(harness.painted.at(-1)?.reply.text).toContain('https://www.lemonde.fr/idees');
    expect(facetsOf(host)).toEqual([]);
  });

  test('l’aperçu arrive APRÈS la première image, et ouvre la bannière et le fond', async () => {
    const found = deferred<ImagerLinkPreview | null>();
    const cover = pixels(1200, 630);
    const { host, harness } = await mountSheet({ subject: linked, loadLinkPreview: () => found.promise });
    expect(harness.painted.length).toBe(1);
    expect(harness.painted[0]?.webLink?.preview).toBeNull();
    found.resolve({ title: 'Une idée', description: 'Le résumé', image: cover, content: null, avatar: null, dispose: () => undefined });
    await mounter.settle();
    await mounter.settle();
    expect(harness.painted.at(-1)?.webLink?.preview).toMatchObject({ title: 'Une idée', description: 'Le résumé' });
    expect(harness.paintedSources.at(-1)).toEqual([cover]);
    await openFacet(host, 'linkForm');
    expect(valuesOf(host, 'link-form')).toEqual(['text', 'chip', 'card', 'banner', 'backdrop']);
    await tap(host, '[data-export-link-form="banner"]');
    await tap(host, '[data-export-reframe]');
    expect(openedFacet(host)).toBe('framing');
  });

  test('toucher le lien ouvre sa forme ; le masquer retire sa section', async () => {
    const { host, harness } = await mountSheet({ subject: linked });
    await tap(host, '[data-export-part="webLink"]');
    expect(openedFacet(host)).toBe('linkForm');
    await openFacet(host, 'parts');
    await tap(host, '[data-export-element="link"]');
    expect(harness.painted.at(-1)?.webLink ?? null).toBeNull();
    expect(sectionsOf(host)).not.toContain('link');
  });

  test('enregistrer avant l’aperçu l’attend ; la carte part avec lui', async () => {
    const found = deferred<ImagerLinkPreview | null>();
    const { host, harness } = await mountSheet({ subject: linked, loadLinkPreview: () => found.promise });
    await tap(host, '[data-export-save]');
    expect(harness.delivered).toEqual([]);
    expect(host.querySelector('[data-export-save]')?.textContent).toContain('Chargement');
    found.resolve({ title: 'Une idée', description: null, image: null, content: null, avatar: null, dispose: () => undefined });
    await mounter.settle();
    await mounter.settle();
    await mounter.settle();
    expect(harness.painted.at(-1)?.webLink?.preview?.title).toBe('Une idée');
    expect(harness.delivered.length).toBe(1);
  });

  test('un aperçu qui ne vient jamais ne retient l’export que deux secondes', async () => {
    const { host, harness } = await mountSheet({ subject: linked, loadLinkPreview: () => new Promise(() => undefined) });
    await tap(host, '[data-export-save]');
    await pause(1_500);
    expect(harness.delivered).toEqual([]);
    await pause(700);
    expect(harness.delivered.length).toBe(1);
  });
});

describe('cadrer dans l’aperçu', () => {
  /* Un visuel 800 × 800 dans un cadre 1080 × 280 en haut de la carte : il déborde en hauteur seulement. */
  const visual: CardVisual = { index: 0, box: { x: 0, y: 0, width: 1080, height: 280 }, pixels: { width: 800, height: 800 } };
  const mountFramed = async () => {
    const mounted = await mountSheet({ subject: photosSubject('p1'), visuals: [visual] });
    const stage = mounted.host.querySelector('[data-export-stage]') as HTMLElement;
    /* Affichée à la moitié de sa taille : un pixel d'écran vaut deux pixels de carte. */
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, right: 540, bottom: 540, width: 540, height: 540, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    return { ...mounted, stage };
  };
  const pointer = (stage: HTMLElement, type: string, x: number, y: number, pointerId = 1) =>
    act(async () => {
      stage.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, button: 0, clientX: x, clientY: y }));
    });
  const framingOf = (input: { readonly framings?: Readonly<Record<number, { readonly zoom: number; readonly focusX: number; readonly focusY: number }>> } | undefined) => input?.framings?.[0];

  test('glisser un visuel le place : la carte bouge en direct, l’image à livrer se peint quand le doigt se pose', async () => {
    const { host, harness, stage } = await mountFramed();
    const before = harness.painted.length;
    await pointer(stage, 'pointerdown', 200, 60);
    await pointer(stage, 'pointermove', 200, 63);
    expect(openedFacet(host)).toBe('models');
    await pointer(stage, 'pointermove', 200, 90);
    expect(openedFacet(host)).toBe('framing');
    await mounter.settle();
    expect(framingOf(harness.live.at(-1))?.focusY).toBeLessThan(0.5);
    expect(harness.painted.length).toBe(before);
    await pointer(stage, 'pointerup', 200, 90);
    await pause(220);
    expect(harness.painted.length).toBe(before + 1);
    expect(framingOf(harness.painted.at(-1))?.focusY).toBeLessThan(0.5);
    expect(host.querySelector('[data-export-live]')).toBeNull();
  });

  test('un toucher sans glisser reste un toucher, et un glisser n’ouvre pas la partie qu’il survole', async () => {
    const { host, stage } = await mountFramed();
    const reply = host.querySelector('[data-export-part="reply"]') as HTMLElement;
    await pointer(stage, 'pointerdown', 200, 60);
    await pointer(stage, 'pointermove', 200, 100);
    await pointer(stage, 'pointerup', 200, 100);
    await act(async () => {
      reply.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(openedFacet(host)).toBe('framing');
    await mounter.click(reply);
    expect(openedFacet(host)).toBe('typeface');
  });

  test('pincer zoome, un double toucher recentre', async () => {
    const { harness, stage } = await mountFramed();
    await pointer(stage, 'pointerdown', 200, 60, 1);
    await pointer(stage, 'pointerdown', 300, 60, 2);
    await pointer(stage, 'pointermove', 400, 60, 2);
    await mounter.settle();
    expect(framingOf(harness.live.at(-1))?.zoom).toBeCloseTo(2, 1);
    await pointer(stage, 'pointerup', 400, 60, 2);
    await pointer(stage, 'pointerup', 200, 60, 1);
    await act(async () => {
      stage.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 200, clientY: 60 }));
    });
    await pause(220);
    expect(framingOf(harness.painted.at(-1))?.zoom ?? 1).toBe(1);
  });

  test('au clavier : les flèches déplacent, + zoome, 0 recentre', async () => {
    const { host, harness, stage } = await mountFramed();
    await openFacet(host, 'framing');
    const press = (key: string) =>
      act(async () => {
        stage.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
    await press('+');
    await press('ArrowDown');
    await pause(220);
    const moved = framingOf(harness.painted.at(-1));
    expect(moved?.zoom).toBeGreaterThan(1);
    expect(moved?.focusY).not.toBe(0.5);
    await press('0');
    await pause(220);
    expect(framingOf(harness.painted.at(-1))).toEqual({ zoom: 1, focusX: 0.5, focusY: 0.5 });
  });

  test('la ligne « Cadrage » : quatre directions, dont celles qui butent sont inertes, et « Recentrer »', async () => {
    const { host, harness } = await mountFramed();
    await openFacet(host, 'framing');
    const inert = (way: string) => (host.querySelector(`[data-export-framing-move="${way}"]`) as HTMLButtonElement).disabled;
    /* Le visuel ne déborde qu'en hauteur : il ne peut glisser que de haut en bas. */
    expect([inert('left'), inert('right'), inert('up'), inert('down')]).toEqual([true, true, false, false]);
    expect((host.querySelector('[data-export-framing-recenter]') as HTMLButtonElement).disabled).toBe(true);
    await tap(host, '[data-export-framing-move="up"]');
    expect((host.querySelector('[data-export-framing-recenter]') as HTMLButtonElement).disabled).toBe(false);
    await pause(220);
    expect(framingOf(harness.painted.at(-1))?.focusY).not.toBe(0.5);
  });

  test('une vignette de cadre par visuel seulement s’il y en a plusieurs', async () => {
    const { host } = await mountSheet({ subject: photosSubject('p1', 'p2'), visuals: [visual, { ...visual, index: 1 }] });
    await openFacet(host, 'framing');
    expect(valuesOf(host, 'framed')).toEqual(['p1', 'p2']);
    await tap(host, '[data-export-framed="p2"]');
    expect(isChecked(host, 'framed', 'p2')).toBe(true);
  });
});

describe('envoyer sans attendre', () => {
  test('un geste fait pendant que les médias chargent est retenu, et part dès qu’ils sont là', async () => {
    const loaded = deferred<{ readonly sources: readonly CardSource[]; readonly failed: readonly string[]; readonly dispose: () => void }>();
    const { host, harness } = await mountSheet({ subject: photosSubject('p1'), loadSources: () => loaded.promise });
    expect(harness.painted.length).toBe(1);
    await tap(host, '[data-export-share]');
    expect(harness.delivered).toEqual([]);
    loaded.resolve({ sources: [pixels(10, 10)], failed: [], dispose: () => undefined });
    await mounter.settle();
    await mounter.settle();
    await mounter.settle();
    expect(harness.intents).toEqual(['share']);
  });
});
