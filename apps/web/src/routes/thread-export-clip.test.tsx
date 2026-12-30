import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { ImagerLinkPreview } from '@/lib/export/imager-link-preview';
import type { MessageCardSubject } from '@/lib/export/message-card-subject';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadExportCardCatalog } from '@/lib/i18n-export-card-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { facetsOf, imagerSheetBench, isChecked, messageSubject as subject, openedFacet, sectionsOf, valuesOf } from '@/test-support/imager-sheet-harness';

/**
 * L'EXTRAIT D'UN SON OU D'UNE VIDÉO, ET LES LIENS (#26086) — une partie ou tout,
 * écouté dans l'aperçu, exporté avec sa progression, annulable ; un lien interne
 * se montre en carte de contenu, un site externe par son aperçu, jamais demandé
 * quand le lien vient d'un échange chiffré.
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

const voice = (seconds: number): MessageCardSubject => ({
  ...subject,
  media: [{ id: 'a', card: { kind: 'audio', durationMs: seconds * 1000, name: 'note.m4a', peaks: [0.2, 1] }, url: '/a.m4a', mimeType: 'audio/mp4', posterUrl: null }],
});
const film: MessageCardSubject = { ...subject, media: [{ id: 'v', card: { kind: 'video', width: 1080, height: 1920 }, url: '/v.mp4', mimeType: 'video/mp4', posterUrl: '/v.jpg' }] };
const fileOf = (durationS: number | null) => async () => ({ url: 'blob:clip', durationS, dispose: () => undefined });

const slide = async (host: HTMLElement, handle: 'start' | 'end', to: number) => {
  const input = host.querySelector<HTMLInputElement>(`[data-export-clip-handle="${handle}"]`);
  if (input === null) throw new Error(`poignée absente : ${handle}`);
  await act(async () => {
    input.value = String(to);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await mounter.settle();
};

describe('l’extrait', () => {
  test('il ne s’offre que pour une sortie animée, et s’ouvre avec elle', async () => {
    const { host } = await mountSheet({ subject: voice(90) });
    await openFacet(host, 'sound');
    expect(facetsOf(host)).not.toContain('clip');
    await tap(host, '[data-export-output="video"]');
    expect(openedFacet(host)).toBe('clip');
    expect(valuesOf(host, 'clip-length')).toEqual(['all', 's5', 's15', 's30', 's60', 'q1', 'q2', 'q3']);
    expect(isChecked(host, 'clip-length', 'all')).toBe(true);
    await tap(host, '[data-export-output="image"]');
    expect(facetsOf(host)).not.toContain('clip');
  });

  test('tout le son par défaut ; une durée choisie n’en exporte que cette part', async () => {
    const { host, harness } = await mountSheet({ subject: voice(90), delivery: 'expired' });
    await tap(host, '[data-export-output="video"]');
    await tap(host, '[data-export-save]');
    expect(harness.films.at(-1)).toMatchObject({ item: 'a', window: { start: 0, duration: 90 }, durationMs: 90_000 });
    await tap(host, '[data-export-clip-length="s15"]');
    await tap(host, '[data-export-save]');
    expect(harness.films.at(-1)).toMatchObject({ window: { start: 0, duration: 15 }, durationMs: 15_000 });
    expect(harness.films).toHaveLength(2);
  });

  test('les deux poignées gardent un passage ; leur position se lit en minutes et secondes', async () => {
    const { host, harness } = await mountSheet({ subject: voice(90) });
    await tap(host, '[data-export-output="video"]');
    await slide(host, 'end', 40);
    await slide(host, 'start', 12);
    const start = host.querySelector('[data-export-clip-handle="start"]');
    expect([start?.getAttribute('aria-label'), start?.getAttribute('aria-valuetext')]).toEqual(['Début', '0:12']);
    expect(valuesOf(host, 'clip-length').some((length) => isChecked(host, 'clip-length', length ?? ''))).toBe(false);
    await tap(host, '[data-export-save]');
    expect(harness.films[0]?.window).toEqual({ start: 12, duration: 28 });
  });

  test('un GIF tient en six secondes ; la même vidéo part en entier', async () => {
    const { host, harness } = await mountSheet({ subject: film, delivery: 'expired', loadClip: fileOf(42) });
    await tap(host, '[data-export-output="gif"]');
    expect(valuesOf(host, 'clip-length')).toEqual(['s3', 's6']);
    await tap(host, '[data-export-save]');
    expect(harness.films.at(-1)).toMatchObject({ output: 'gif', window: { start: 0, duration: 6 } });
    await tap(host, '[data-export-output="video"]');
    await tap(host, '[data-export-save]');
    expect(harness.films.at(-1)).toMatchObject({ output: 'video', window: { start: 0, duration: 42 } });
  });

  test('l’écoute joue l’extrait choisi dans l’aperçu, et un second toucher l’arrête', async () => {
    const heard: { readonly window: object; readonly signal: AbortSignal }[] = [];
    const { host } = await mountSheet({
      subject: voice(90),
      playClip: async ({ window, signal, onShown }) => {
        heard.push({ window, signal });
        onShown();
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
        return true;
      },
    });
    await tap(host, '[data-export-output="video"]');
    await tap(host, '[data-export-clip-length="s5"]');
    await tap(host, '[data-export-clip-listen]');
    expect(heard[0]?.window).toEqual({ start: 0, duration: 5 });
    expect(host.querySelector('[data-export-clip-listen="playing"]')?.getAttribute('aria-label')).toBe('Pause');
    expect(host.querySelector('[data-export-live]')).not.toBeNull();
    await tap(host, '[data-export-clip-listen]');
    expect(heard[0]?.signal.aborted).toBe(true);
    expect(host.querySelector('[data-export-clip-listen="playing"]')).toBeNull();
  });

  test('changer la carte pendant l’écoute la fait taire', async () => {
    const signals: AbortSignal[] = [];
    const { host } = await mountSheet({
      subject: voice(90),
      playClip: async ({ signal, onShown }) => {
        signals.push(signal);
        onShown();
        await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true }));
        return true;
      },
    });
    await tap(host, '[data-export-output="video"]');
    await tap(host, '[data-export-clip-listen]');
    await openFacet(host, 'sound');
    await tap(host, '[data-export-audio-style="spectre"]');
    expect(signals[0]?.aborted).toBe(true);
  });
});

describe('l’export animé', () => {
  test('il dit où il en est et s’annule, sans rien livrer ni annoncer un échec', async () => {
    const { host, harness } = await mountSheet({
      subject: voice(90),
      recordMotion: ({ onProgress, signal }) =>
        new Promise((resolve) => {
          onProgress(0.42);
          signal.addEventListener('abort', () => resolve(null), { once: true });
        }),
    });
    await tap(host, '[data-export-output="video"]');
    await tap(host, '[data-export-save]');
    expect(host.querySelector('[data-export-motion-progress]')?.getAttribute('aria-valuenow')).toBe('42');
    await tap(host, '[data-export-motion-cancel]');
    await mounter.settle();
    expect(host.querySelector('[data-layer-motion]:not([data-leaving]) > [data-export-motion]')).toBeNull();
    expect(harness.delivered).toEqual([]);
    expect(harness.announced).not.toContain('Ce navigateur ne sait pas créer cette animation');
  });

  test('un son sur une carte qui défile : l’extrait et le défilement partent ensemble', async () => {
    const { host, harness } = await mountSheet({ subject: voice(90), scrollHeights: { contentHeight: 1920 + 540, viewportHeight: 1920 } });
    await tap(host, '[data-export-output="video"]');
    expect(openedFacet(host)).toBe('scroll');
    await openFacet(host, 'clip');
    await tap(host, '[data-export-clip-length="s5"]');
    await tap(host, '[data-export-save]');
    expect(harness.films[0]).toMatchObject({ item: 'a', window: { start: 0, duration: 5 }, durationMs: 13_500 });
    expect(harness.films[0]?.scrollDuration).toBeGreaterThan(0);
  });
});

describe('les liens', () => {
  const content = { kind: 'reel', label: 'Réel', author: 'Awa', initials: 'A', text: 'Le port', ratio: 2 / 3, video: { durationMs: 12_000 }, sound: null, likes: 4, favorites: 1 } as const;
  const linked = (text: string): MessageCardSubject => ({ ...subject, reply: { ...subject.reply, text } });
  const preview = (extra: Partial<ImagerLinkPreview>): ImagerLinkPreview => ({ title: 'Titre', description: null, image: null, content: null, avatar: null, dispose: () => undefined, ...extra });

  test('un contenu Meeshy se montre d’abord en carte de contenu, son avatar compris', async () => {
    const image = { width: 720, height: 1280 } as unknown as CanvasImageSource & ImagerLinkPreview['image'];
    const avatar = { width: 96, height: 96 } as unknown as CanvasImageSource & ImagerLinkPreview['avatar'];
    const { host, harness } = await mountSheet({ subject: linked('Regarde https://meeshy.me/l/abc123'), loadLinkPreview: async () => preview({ content, image, avatar }) });
    expect(harness.painted.at(-1)?.webLink).toMatchObject({ form: 'content', content, image: 0, avatar: 1 });
    expect(harness.paintedSources.at(-1)).toEqual([image, avatar]);
    await openFacet(host, 'linkForm');
    expect(valuesOf(host, 'link-form')).toEqual(['content', 'text', 'chip', 'card', 'banner', 'backdrop']);
  });

  test('un site externe garde la carte de lien, sans la forme « contenu »', async () => {
    const { host, harness } = await mountSheet({ subject: linked('Lis https://example.org/article'), loadLinkPreview: async () => preview({}) });
    expect(harness.painted.at(-1)?.webLink?.form).toBe('card');
    await openFacet(host, 'linkForm');
    expect(valuesOf(host, 'link-form')).not.toContain('content');
  });

  test('né d’un échange chiffré, un site externe n’est JAMAIS demandé ; un contenu Meeshy l’est encore', async () => {
    const asked: string[] = [];
    const loadLinkPreview = async (url: string) => {
      asked.push(url);
      return null;
    };
    const outside = await mountSheet({ sealed: true, subject: linked('Lis https://example.org/secret'), loadLinkPreview });
    expect(asked).toEqual([]);
    expect(sectionsOf(outside.host)).toContain('link');
    await tap(outside.host, '[data-export-save]');
    expect(outside.harness.delivered).toHaveLength(1);
    await mountSheet({ sealed: true, subject: linked('Lis https://meeshy.me/l/abc123'), loadLinkPreview });
    expect(asked).toEqual(['https://meeshy.me/l/abc123']);
  });
});
