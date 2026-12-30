import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { SPEECH_ENTER, SPEECH_EXIT } from '@/lib/calls/call-speaking';
import type { ClipEnv } from '@/lib/calls/call-capture-live';
import type { CallMember } from '@/lib/calls/call-store';
import type { CaptureFile } from '@/lib/calls/call-capture-save';
import { NO_EFFECTS, videoEffectsStore, type VideoEffects } from '@/lib/calls/video-effects';
import { loadModeMotion } from '@/lib/calls/use-mode-motion';
import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadCallStudioCatalog } from '@/lib/i18n-call-studio-catalog';
import { patchPrototypes, stubPrototype } from '@/test-support/prototype-patch';

import type { EffectsCompanion } from './call-effects-companions';
import { STOW_REDUCED_MS } from '@/lib/calls/call-pill-motion';
import { CallEffectsMode, companionsOf, type CallOthers, type FrameGrab } from './call-effects-mode';

/**
 * LE MODE EFFETS (#8578) — l'écran se libère : ma vidéo en plein écran, un
 * seul carrousel en bas, et UNE barre de verre ‹ · Réglages · (+) qui porte
 * aussi la catégorie « Visage · Couleur » (P8, P8b, #17580). Chaque choix part
 * aussitôt et reste : ni Valider ni ✕, ‹ revient à l'appel. Réglages remplace la
 * bande de looks par un verre SÉPARÉ, Luminosité · Flou du fond, qui monte en
 * fondu pendant que la barre se resserre. Plus de déclencheur (#8625) : deux
 * tapes sur l'effet choisi capturent mon image, un appui long la filme.
 */

/* Un niveau PAR flux que le témoin règle : l'analyseur rend un signal dont la valeur efficace vaut celle du flux que sa source lui branche (un contexte sert tous les compagnons, comme `call-grid-speech.test.tsx`). */
const levels = new Map<MediaStream, number>();
const metered: MediaStream[] = [];
const closed: unknown[] = [];
class FakeAudioContext {
  createMediaStreamSource(stream: MediaStream) {
    metered.push(stream);
    return { connect: (analyser: { stream: MediaStream | null }) => void (analyser.stream = stream), disconnect: () => undefined };
  }
  createAnalyser() {
    const analyser: { stream: MediaStream | null; fftSize: number; connect: () => void; disconnect: () => void; getFloatTimeDomainData: (into: Float32Array) => void } = {
      stream: null,
      fftSize: 0,
      connect: () => undefined,
      disconnect: () => undefined,
      getFloatTimeDomainData: (into: Float32Array) => into.fill(levels.get(analyser.stream as MediaStream) ?? 0),
    };
    return analyser;
  }
  resume = async () => undefined;
  close = async () => void closed.push(true);
}

const voiceStream = (): MediaStream => Object.defineProperty(new MediaStream(), 'getAudioTracks', { value: () => [{ kind: 'audio', readyState: 'live' }] });
const silentStream = (): MediaStream => Object.defineProperty(new MediaStream(), 'getAudioTracks', { value: () => [] });

describe('CallEffectsMode', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeAll(async () => {
    await loadCallStudioCatalog('fr');
    await loadCallControlsCatalog('fr');
    await import('@/lib/calls/peer-audio-meter');
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });

  const mounted = new Set<() => void>();
  const audioSaved: { descriptor?: PropertyDescriptor | undefined } = {};

  beforeEach(() => {
    levels.clear();
    metered.length = 0;
    closed.length = 0;
    audioSaved.descriptor = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
    Object.defineProperty(globalThis, 'AudioContext', { configurable: true, writable: true, value: FakeAudioContext });
  });

  afterEach(() => {
    [...mounted].forEach((done) => done());
    jest.useRealTimers();
    if (audioSaved.descriptor === undefined) Reflect.deleteProperty(globalThis, 'AudioContext');
    else Object.defineProperty(globalThis, 'AudioContext', audioSaved.descriptor);
  });

  afterAll(async () => {
    await act(async () => {});
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  const companion = (id: string, stream: MediaStream | null = null): EffectsCompanion => ({
    id,
    name: id,
    color: '#123456',
    stream,
    render: () => <video data-testid={`peer-${id}`} />,
  });

  const mount = (options: { readonly color?: boolean; readonly blur?: boolean; readonly effects?: VideoEffects; readonly companions?: readonly EffectsCompanion[] } = {}) => {
    videoEffectsStore.setState({ effects: options.effects ?? NO_EFFECTS });
    const applied: Array<Partial<VideoEffects>> = [];
    const exits: string[] = [];
    const saved: Array<readonly CaptureFile[]> = [];
    const grabbed: string[] = [];
    const released: string[] = [];
    const grab: FrameGrab = {
      still: async (video, style) => (grabbed.push(`${video.getAttribute('data-testid')}:${style}`), { blob: new Blob(['png']), fileName: `meeshy-appel-${style}.png` }),
      film: () => ({ track: { kind: 'video' } as MediaStreamTrack, release: () => void released.push('video') }),
    };
    const clipEnv = (): ClipEnv => ({
      isTypeSupported: (mime) => mime === 'video/webm',
      record: (_stream, _mime, push, end) => ({ stop: () => queueMicrotask(() => (push(new Blob(['clip'])), end())) }),
      mixAudio: () => ({ track: null, close: () => undefined }),
      createStream: (tracks) => ({ getTracks: () => tracks }) as unknown as MediaStream,
      now: () => new Date(2026, 8, 29, 18, 4, 9),
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const renderMode = (companions: readonly EffectsCompanion[]) => (
      <CallEffectsMode
        language="fr"
        colorAvailable={options.color ?? true}
        blurAvailable={options.blur ?? false}
        preview={
          <>
            <video data-testid="decoy" />
            <video data-testid="self-preview" />
          </>
        }
        selfVideo={() => host.querySelector<HTMLVideoElement>('[data-testid="self-preview"]')}
        companions={companions}
        onExit={() => void exits.push('exit')}
        grab={grab}
        clipEnv={clipEnv}
        save={async (files) => (saved.push(files), { saved: files.length, failed: 0, cancelled: 0 })}
        apply={(patch) => {
          applied.push(patch);
          videoEffectsStore.setState((state) => ({ effects: { ...state.effects, ...patch } }));
        }}
      />
    );
    act(() => root.render(renderMode(options.companions ?? [])));
    const renderCompanions = (companions: readonly EffectsCompanion[]) => act(() => root.render(renderMode(companions)));
    const find = (selector: string) => host.querySelector(selector);
    const all = (selector: string) => [...host.querySelectorAll(selector)];
    const press = (selector: string) => act(() => (find(selector) as HTMLElement | null)?.click());
    const settle = async (selector: string) => {
      await act(async () => (find(selector) as HTMLElement | null)?.click());
      await act(async () => {});
    };
    const done = () => {
      if (!mounted.delete(done)) return;
      act(() => root.unmount());
      host.remove();
    };
    mounted.add(done);
    return { host, find, all, press, settle, renderCompanions, applied, exits, saved, grabbed, released, done };
  };

  test('une région nommée, ma vidéo en plein écran derrière, un seul carrousel', () => {
    const view = mount();
    const region = view.find('[data-call-mode="effects"]');
    expect(region?.getAttribute('role')).toBe('region');
    expect(region?.getAttribute('aria-label')).toBe('Effets de ma caméra');
    expect(view.find('[data-call-mode-preview="effects"] [data-testid="self-preview"]')).not.toBeNull();
    expect(view.find('[data-call-mode-preview="effects"]')?.className).toContain('fixed inset-0');
    expect(view.all('[data-call-mode-carousel]')).toHaveLength(1);
    view.done();
  });

  test('« Visage » d’abord : les sept effets, « Aucun » coché ; « Couleur » montre les huit ambiances d’iOS', () => {
    const view = mount();
    const categories = view.all('[data-call-effects-category]');
    expect(categories.map((button) => button.textContent)).toEqual(['Visage', 'Couleur']);
    expect(categories.map((button) => button.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(view.all('[data-carousel-item]').map((item) => item.getAttribute('data-carousel-item'))).toEqual(['none', 'smoothing', 'toad', 'angel', 'demon', 'volcano', 'baby']);
    expect(view.all('[data-carousel-item]').map((item) => item.getAttribute('aria-label'))).toEqual(['Aucun', 'Lissage de peau', 'Crapaud', 'Ange', 'Démon', 'Éruption', 'Bébé']);
    expect(view.find('[aria-checked="true"]')?.getAttribute('data-carousel-item')).toBe('none');
    view.press('[data-call-effects-category="color"]');
    expect(view.all('[data-carousel-item]').map((item) => item.getAttribute('data-carousel-item'))).toEqual(['natural', 'golden', 'film', 'softNight', 'bright', 'velvet', 'sky', 'monochrome']);
    expect(view.all('[data-carousel-item]').map((item) => item.getAttribute('aria-label'))).toEqual(['Naturel', 'Doré', 'Pellicule', 'Nuit douce', 'Clair', 'Velours', 'Ciel', 'Noir et blanc']);
    view.done();
  });

  test('toucher un effet l’applique aussitôt et le coche', () => {
    const view = mount();
    view.press('[data-carousel-item="volcano"]');
    expect(view.applied).toEqual([{ faceEffect: 'volcano' }]);
    expect(view.find('[data-carousel-item="volcano"]')?.getAttribute('aria-checked')).toBe('true');
    expect(view.find('[data-call-mode-selected]')?.textContent).toBe('Éruption');
    view.done();
  });

  test('→ PARCOURT jusqu’au voisin sans l’appliquer (#18186 : seule l’activation choisit) ; au bout, rien ne boucle', () => {
    const view = mount({ effects: { ...NO_EFFECTS, faceEffect: 'baby' } });
    const last = view.find('[data-carousel-item="baby"]') as HTMLElement;
    act(() => last.focus());
    act(() => last.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    expect(document.activeElement).toBe(last);
    act(() => last.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(document.activeElement?.getAttribute('data-carousel-item')).toBe('volcano');
    expect(view.applied).toEqual([]);
    view.done();
  });

  const later = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

  test('la barre est UN verre : ‹ Retour à l’appel · Réglages (engrenage, légende) · (+) Ajouter un autre look — ni ✕ ni Valider (P8b.4, P8b.8)', () => {
    const view = mount({ blur: true });
    const bar = view.find('[data-call-mode-bar]');
    expect(bar?.querySelector('[data-call-mode-bar-skin]')?.className).toContain('glass-call');
    expect(bar?.querySelector('[data-call-mode-quit]')?.getAttribute('aria-label')).toBe('Retour à l’appel');
    const settings = bar?.querySelector('[data-call-effects-settings-toggle]');
    expect(settings?.textContent).toBe('Réglages');
    expect(settings?.getAttribute('aria-pressed')).toBe('false');
    expect(bar?.querySelector('[data-call-effects-add-look]')?.getAttribute('aria-label')).toBe('Ajouter un autre look');
    expect(view.find('[data-call-effects-validate]')).toBeNull();
    expect(view.find('[data-call-capture-shoot]')).toBeNull();
    const order = [...(bar?.querySelectorAll('[data-call-mode-quit], [data-call-effects-settings-toggle], [data-call-effects-add-look]') ?? [])].map((button) => button.getAttribute('data-call-mode-quit') ?? button.getAttribute('data-call-effects-add-look') ?? 'settings');
    expect(order).toEqual(['', 'settings', '']);
    view.done();
  });

  test('toutes les cibles de la barre font au moins 44 px (#8625)', () => {
    const view = mount({ blur: true });
    const small = view.all('[data-call-mode="effects"] button').filter((button) => !/min-h-11|size-12|size-\[72px\]|sr-only/.test(button.className) && (button as HTMLElement).style.height !== '64px');
    expect(small).toEqual([]);
    view.done();
  });

  test('« Réglages » : un verre SÉPARÉ, au-dessus de la barre, prend la place de la bande de looks ; la barre perd ses puces (P8b.2)', async () => {
    const view = mount({ blur: true });
    expect(view.find('[data-call-mode-bar] [data-call-effects-categories]')).not.toBeNull();
    expect(view.find('[data-call-effects-settings]')).toBeNull();
    view.press('[data-call-effects-settings-toggle]');
    const panel = view.find('[data-call-effects-settings]') as HTMLElement;
    const bar = view.find('[data-call-mode-bar]') as HTMLElement;
    expect(panel.className).toContain('glass-call');
    expect(bar.contains(panel)).toBe(false);
    expect(panel.compareDocumentPosition(bar) & 4).toBeTruthy();
    expect(view.find('[data-call-effects-settings-toggle]')?.getAttribute('aria-pressed')).toBe('true');
    await later(260);
    expect(view.find('[data-call-mode-carousel]')).toBeNull();
    expect(view.find('[data-call-effects-categories]')).toBeNull();
    expect(view.find('[data-call-effects-settings-toggle] > span')?.className).toContain('bg-on-media');
    view.press('[data-call-effects-settings-toggle]');
    expect(view.find('[data-call-mode-bar] [data-call-effects-categories]')).not.toBeNull();
    await later(260);
    expect(view.find('[data-call-effects-settings]')).toBeNull();
    expect(view.find('[data-call-mode-carousel]')).toBeNull();
    view.done();
  });

  test('le panneau : « Luminosité » au-dessus de son curseur, « Flou du fond » et son interrupteur en dessous (P8b.3)', () => {
    const view = mount({ blur: true });
    view.press('[data-call-effects-settings-toggle]');
    const panel = view.find('[data-call-effects-settings]') as HTMLElement;
    expect(panel.className).toContain('flex-col');
    expect(panel.className).not.toContain('flex-wrap');
    const slider = view.find('input[type="range"]') as HTMLInputElement;
    expect([slider.min, slider.max, slider.step]).toEqual(['-50', '50', '5']);
    expect(slider.closest('label')?.textContent).toBe('Luminosité');
    expect(view.find('[data-call-effects-blur]')?.textContent).toBe('Flou du fond');
    act(() => {
      slider.value = '20';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    view.press('[data-call-effects-blur]');
    expect(view.applied).toEqual([{ brightness: 0.2 }, { blur: true }]);
    view.done();
  });

  test('#17947 — le panneau reste ouvert tant qu’on règle : un réglage continu n’est pas un choix ; « Réglages » ou ‹ le referment sur le menu de base, un second ‹ rend l’appel (P8b, loi 14)', async () => {
    const view = mount({ blur: true });
    view.press('[data-call-effects-settings-toggle]');
    const slider = view.find('input[type="range"]') as HTMLInputElement;
    for (const value of ['-10', '-20', '15']) {
      act(() => {
        slider.value = value;
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => void slider.dispatchEvent(new Event('change', { bubbles: true })));
    }
    view.press('[data-call-effects-blur]');
    await later(260);
    expect(view.applied).toEqual([{ brightness: -0.1 }, { brightness: -0.2 }, { brightness: 0.15 }, { blur: true }]);
    expect(view.find('[data-call-effects-settings]')).not.toBeNull();
    expect(view.find('[data-call-effects-settings-toggle]')?.getAttribute('aria-pressed')).toBe('true');
    expect(view.find('[data-call-mode-carousel]')).toBeNull();
    view.press('[data-call-effects-settings-toggle]');
    await later(260);
    expect(view.find('[data-call-effects-settings]')).toBeNull();
    expect(view.find('[data-call-mode-carousel]')).toBeNull();
    view.press('[data-call-effects-settings-toggle]');
    view.press('[data-call-mode-quit]');
    expect(view.exits).toEqual([]);
    view.press('[data-call-mode-quit]');
    expect(view.exits).toEqual(['exit']);
    view.done();
  });

  test('sans traitement d’images, seul le flou reste — ni carrousel, ni Réglages, ni (+), ni puces', () => {
    const view = mount({ color: false, blur: true });
    expect(view.find('[data-call-mode-carousel]')).toBeNull();
    expect(view.find('[data-call-effects-settings-toggle]')).toBeNull();
    expect(view.find('[data-call-effects-add-look]')).toBeNull();
    expect(view.find('[data-call-effects-categories]')).toBeNull();
    expect(view.find('input[type="range"]')).toBeNull();
    expect(view.find('[data-call-effects-blur]')).not.toBeNull();
    expect(view.find('[data-call-mode-quit]')).not.toBeNull();
    view.done();
  });

  test('(+) ouvre les looks d’un AUTRE genre, par-dessus le précédent, et referme Réglages (P8b, loi 14)', () => {
    const view = mount({ blur: true });
    view.press('[data-carousel-item="angel"]');
    view.press('[data-call-effects-add-look]');
    expect(view.find('[data-call-effects-category="color"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(view.applied).toEqual([{ faceEffect: 'angel' }]);
    view.press('[data-call-effects-settings-toggle]');
    view.press('[data-call-effects-add-look]');
    expect(view.find('[data-call-effects-settings-toggle]')?.getAttribute('aria-pressed')).toBe('false');
    expect(view.find('[data-call-effects-category="face"]')?.getAttribute('aria-pressed')).toBe('true');
    view.done();
  });

  test('‹ garde le look et rend l’appel — rien n’est restauré ; Échap fait de même, sans réduire l’appel (P8b.5)', () => {
    const view = mount({ effects: { ...NO_EFFECTS, preset: 'cool' } });
    view.press('[data-carousel-item="toad"]');
    view.press('[data-call-mode-quit]');
    expect(view.applied).toEqual([{ faceEffect: 'toad' }]);
    expect(view.exits).toEqual(['exit']);
    const reached: string[] = [];
    const onWindow = () => void reached.push('window');
    window.addEventListener('keydown', onWindow);
    act(() => view.find('[data-call-mode="effects"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    window.removeEventListener('keydown', onWindow);
    expect(view.exits).toEqual(['exit', 'exit']);
    expect(view.applied).toEqual([{ faceEffect: 'toad' }]);
    expect(reached).toEqual([]);
    view.done();
  });

  describe('rien n’apparaît ni ne disparaît d’un coup (P8b.6)', () => {
    const played: Array<{ what: string; keyframes: Keyframe[]; duration: unknown }> = [];
    let rendreAnimate: () => void = () => undefined;
    let media: PropertyDescriptor | undefined;

    beforeAll(async () => {
      await loadModeMotion();
    });
    beforeEach(() => {
      media = Object.getOwnPropertyDescriptor(window, 'matchMedia');
      played.length = 0;
      rendreAnimate = stubPrototype(Element.prototype, 'animate', function (this: HTMLElement, keyframes: Keyframe[], options: { duration: number }) {
        played.push({ what: this.getAttribute('data-call-mode') === 'effects' ? 'layer' : this.getAttribute('data-call-effects-settings') !== null ? 'panel' : this.hasAttribute('data-call-effects-looks') ? 'looks' : this.hasAttribute('data-call-effects-categories-row') ? 'puces' : this.hasAttribute('data-call-mode-bar-skin') ? 'skin' : this.hasAttribute('data-call-mode-rider') ? 'rider' : 'other', keyframes, duration: options.duration });
        return { cancel: () => undefined, finished: Promise.resolve(), onfinish: null };
      });
    });
    afterEach(() => {
      rendreAnimate();
      if (media === undefined) Reflect.deleteProperty(window, 'matchMedia');
      else Object.defineProperty(window, 'matchMedia', media);
    });

    test('le panneau monte en fondu depuis la barre pendant que la bande et les puces repartent en fondu', () => {
      const view = mount({ blur: true });
      view.press('[data-call-effects-settings-toggle]');
      const up = [{ opacity: 0, transform: 'translateY(20px)' }, { opacity: 1, transform: 'translateY(0)' }];
      const down = [{ opacity: 1, transform: 'translateY(0)' }, { opacity: 0, transform: 'translateY(20px)' }];
      expect(played.filter((entry) => entry.what !== 'other' && entry.what !== 'layer')).toEqual([
        { what: 'puces', keyframes: down, duration: 200 },
        { what: 'looks', keyframes: down, duration: 200 },
        { what: 'panel', keyframes: up, duration: 200 },
      ]);
      view.done();
    });

    test('et le retouche rend les puces du menu de base par le chemin inverse (#18186 : la bande de looks attend qu’une puce la rouvre)', () => {
      const view = mount({ blur: true });
      view.press('[data-call-effects-settings-toggle]');
      played.length = 0;
      view.press('[data-call-effects-settings-toggle]');
      expect(played.filter((entry) => entry.what !== 'other' && entry.what !== 'layer').map((entry) => [entry.what, entry.keyframes[0]?.opacity])).toEqual([
        ['puces', 0],
        ['panel', 1],
      ]);
      view.done();
    });

    test('sous « Réduire les animations » : un fondu court, sans montée', () => {
      Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: true }) });
      const view = mount({ blur: true });
      view.press('[data-call-effects-settings-toggle]');
      const entries = played.filter((entry) => entry.what !== 'other' && entry.what !== 'layer');
      expect(entries.map((entry) => entry.duration)).toEqual([STOW_REDUCED_MS, STOW_REDUCED_MS, STOW_REDUCED_MS]);
      expect(entries.every((entry) => entry.keyframes.every((frame) => frame.transform === undefined))).toBe(true);
      view.done();
    });

    test('la barre se resserre PENDANT que ses puces repartent, et ce qui la surmonte suit son bord du haut : un morphisme, pas deux temps (P8b.6, loi 17)', () => {
      const pucesInFlow = (bar: HTMLElement): boolean => {
        const row = bar.querySelector<HTMLElement>('[data-call-effects-categories-row]');
        return row !== null && row.style.position !== 'absolute';
      };
      const rendre = patchPrototypes([
        [HTMLElement.prototype, 'offsetHeight', { get(this: HTMLElement) { return this.hasAttribute('data-call-mode-bar') ? 64 + (pucesInFlow(this) ? 56 : 0) : 20; } }],
        [HTMLElement.prototype, 'offsetWidth', { get() { return 400; } }],
        [Element.prototype, 'getBoundingClientRect', { value: () => ({ width: 400, height: 64 }) }],
      ]);
      const moved = (): Array<[string, unknown]> =>
        played
          .filter((entry) => ['puces', 'skin', 'rider'].includes(entry.what))
          .map((entry): [string, unknown] => [entry.what, entry.keyframes[0]?.transform])
          .sort(([a], [b]) => a.localeCompare(b));
      try {
        const view = mount({ blur: true });
        played.length = 0;
        view.press('[data-call-effects-settings-toggle]');
        expect(view.find('[data-call-effects-categories-row]')).not.toBeNull();
        expect(moved()).toEqual([
          ['puces', 'translateY(0)'],
          ['rider', 'translateY(-56px)'],
          ['skin', 'scale(1, 1.875)'],
        ]);
        played.length = 0;
        view.press('[data-call-effects-settings-toggle]');
        expect(moved()).toEqual([
          ['puces', 'translateY(20px)'],
          ['rider', 'translateY(56px)'],
          ['skin', `scale(1, ${64 / 120})`],
        ]);
        view.done();
      } finally {
        rendre();
      }
    });

    test('la première peinture ne joue que l’arrivée de la couche, en fondu (P8.14) : rien en elle ne bouge', () => {
      const view = mount({ blur: true });
      expect(played).toEqual([
        {
          what: 'layer',
          keyframes: [{ opacity: 0 }, { opacity: 1 }],
          duration: 200,
        },
      ]);
      view.done();
    });
  });

  test('deux tapes sur l’effet choisi capturent MON image, avec son effet (#8625)', async () => {
    const view = mount();
    await view.settle('[data-carousel-item="angel"]');
    expect(view.saved).toEqual([]);
    await view.settle('[data-call-effects-category="face"]');
    await view.settle('[data-carousel-item="angel"]');
    await view.settle('[data-carousel-item="angel"]');
    expect(view.grabbed).toEqual(['self-preview:angel']);
    expect(view.saved.map((files) => files.map((file) => file.fileName))).toEqual([['meeshy-appel-angel.png']]);
    expect(view.find('[data-call-capture-status]')?.textContent).toBe('Capture enregistrée');
    expect(view.exits).toEqual([]);
    view.done();
  });

  test('filmer mon image : stop, au centre, enregistre UNE vidéo et rend la piste (#8625)', async () => {
    const view = mount();
    await view.settle('[data-call-record-key]');
    expect(view.find('[data-call-recording] [data-call-record-stop]')).not.toBeNull();
    await view.settle('[data-call-record-stop]');
    await act(async () => {});
    expect(view.saved.map((files) => files.map((file) => [file.fileName, file.mimeType]))).toEqual([[['meeshy-appel-none-20260929-180409.webm', 'video/webm']]]);
    expect(view.released).toEqual(['video']);
    view.done();
  });
  test('pendant une vidéo, le stop passe AU-DESSUS de la barre et du carrousel, qui peuvent monter jusqu’au centre (#17903)', async () => {
    const view = mount();
    await view.settle('[data-call-record-key]');
    const layer = (element: Element | null | undefined): number => Number(/(?:^|\s)z-(\d+)(?:\s|$)/.exec(element?.className ?? '')?.[1] ?? 0);
    const stop = view.find('[data-call-recording]');
    expect(stop).not.toBeNull();
    expect(layer(stop)).toBeGreaterThan(layer(view.find('[data-call-mode-rider]')?.parentElement));
    await view.settle('[data-call-record-stop]');
    await act(async () => {});
    view.done();
  });

  test('les autres restent visibles : un bloc nommé, en haut, HORS de l’aperçu capturé, qu’on touche (#8737)', () => {
    const view = mount({ companions: [companion('amina')] });
    const block = view.find('[data-call-effects-companions]');
    expect(block?.getAttribute('role')).toBe('group');
    expect(block?.getAttribute('aria-label')).toBe('Participants à l’appel');
    expect(block?.closest('[data-call-mode-preview]')).toBeNull();
    expect(view.find('[data-call-mode-preview] [data-testid="peer-amina"]')).toBeNull();
    expect(view.find('[data-call-effects-companion="amina"] [data-testid="peer-amina"]')).not.toBeNull();
    expect(view.find('[data-testid="peer-amina"]')?.closest('[aria-hidden="true"]')).toBeNull();
    expect(block?.className).toContain('pointer-events-auto');
    expect((block?.closest('[data-call-effects-companions-band]') as HTMLElement | null)?.style.top).toContain('safe-area-inset-top');
    view.done();
  });

  test('seul dans l’appel, aucun bloc', () => {
    const view = mount();
    expect(view.find('[data-call-effects-companions]')).toBeNull();
    view.done();
  });

  /**
   * #8776 — LE LISERÉ « ORATEUR » SUIT LA VOIX REÇUE, PAS LES SOUS-TITRES : la mesure
   * (`usePeerSpeaking` / `hearing`, seuils et maintien déjà prouvés) vit au parent,
   * un sous-composant par compagnon, pour que l’orateur hors cadre soit connu avant
   * le layout. Sans sous-titre en entrée, le seul signal est le niveau du flux.
   */
  describe('le liseré orateur suit la voix reçue (#8776)', () => {
    const settle = () => act(async () => {});
    const tick = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
    type View = ReturnType<typeof mount>;
    const tile = (view: View, id: string) => view.find(`[data-call-effects-companion="${id}"]`) as HTMLElement | null;
    const speaking = (view: View, id: string): boolean => tile(view, id)?.hasAttribute('data-call-effects-companion-speaking') ?? false;
    const peers = (loud: readonly string[]): readonly EffectsCompanion[] =>
      ['a', 'b', 'c', 'd', 'e'].map((id) => {
        const stream = voiceStream();
        if (loud.includes(id)) levels.set(stream, SPEECH_ENTER * 2);
        return companion(id, stream);
      });

    test('un niveau au-dessus du seuil allume le liseré 4 px, sans aucun sous-titre', async () => {
      jest.useFakeTimers();
      const stream = voiceStream();
      levels.set(stream, SPEECH_ENTER * 2);
      const view = mount({ companions: [companion('amina', stream)] });
      await settle();
      expect(speaking(view, 'amina')).toBe(false);
      tick(400);
      await settle();
      expect(speaking(view, 'amina')).toBe(true);
      expect(tile(view, 'amina')?.style.borderWidth).toBe('4px');
      view.done();
    });

    test('sous le seuil d’entrée, personne n’est marqué', async () => {
      jest.useFakeTimers();
      const stream = voiceStream();
      levels.set(stream, SPEECH_ENTER - 0.01);
      const view = mount({ companions: [companion('amina', stream)] });
      await settle();
      tick(1000);
      await settle();
      expect(speaking(view, 'amina')).toBe(false);
      expect(tile(view, 'amina')?.style.borderWidth).toBe('2px');
      view.done();
    });

    test('entre le seuil de sortie et celui d’entrée l’état tient ; un silence tenu l’éteint après le maintien', async () => {
      jest.useFakeTimers();
      const stream = voiceStream();
      levels.set(stream, SPEECH_ENTER * 2);
      const view = mount({ companions: [companion('amina', stream)] });
      await settle();
      tick(400);
      await settle();
      expect(speaking(view, 'amina')).toBe(true);
      levels.set(stream, (SPEECH_ENTER + SPEECH_EXIT) / 2);
      tick(400);
      await settle();
      expect(speaking(view, 'amina')).toBe(true);
      levels.set(stream, 0);
      tick(400);
      await settle();
      expect(speaking(view, 'amina')).toBe(true);
      tick(1200);
      await settle();
      expect(speaking(view, 'amina')).toBe(false);
      view.done();
    });

    test('en groupe, l’orateur hors cadre mesuré prend la dernière place ; le reste en « +N » nommé', async () => {
      jest.useFakeTimers();
      const view = mount({ companions: peers(['e']) });
      await settle();
      tick(400);
      await settle();
      expect(view.all('[data-call-effects-companion]').map((entry) => entry.getAttribute('data-call-effects-companion'))).toEqual(['a', 'b', 'e']);
      const chip = view.find('[data-call-effects-companions-more]');
      expect(chip?.textContent).toBe('+2');
      expect(chip?.getAttribute('aria-label')).toBe('2 autres participants');
      expect(speaking(view, 'e')).toBe(true);
      expect(tile(view, 'e')?.style.borderWidth).toBe('4px');
      expect(tile(view, 'a')?.style.borderWidth).toBe('2px');
      view.done();
    });

    test('si un visible parle déjà, le bloc ne se réagence pas, même si un hors cadre parle', async () => {
      jest.useFakeTimers();
      const view = mount({ companions: peers(['a', 'e']) });
      await settle();
      tick(400);
      await settle();
      expect(view.all('[data-call-effects-companion]').map((entry) => entry.getAttribute('data-call-effects-companion'))).toEqual(['a', 'b', 'c']);
      expect(speaking(view, 'a')).toBe(true);
      view.done();
    });

    test('flux nul ou sans piste audio : éteint, et aucune mesure ne s’ouvre', async () => {
      jest.useFakeTimers();
      const view = mount({ companions: [companion('amina', null), companion('bintou', silentStream())] });
      await settle();
      tick(1000);
      await settle();
      expect(speaking(view, 'amina')).toBe(false);
      expect(speaking(view, 'bintou')).toBe(false);
      expect(metered).toEqual([]);
      view.done();
    });

    test('sans AudioContext, rien ne s’ouvre et le liseré reste éteint', async () => {
      jest.useFakeTimers();
      Reflect.deleteProperty(globalThis, 'AudioContext');
      const stream = voiceStream();
      levels.set(stream, SPEECH_ENTER * 2);
      const view = mount({ companions: [companion('amina', stream)] });
      await settle();
      tick(1000);
      await settle();
      expect(speaking(view, 'amina')).toBe(false);
      expect(metered).toEqual([]);
      view.done();
    });

    test('changer de flux coupe la mesure et remet « se tait »', async () => {
      jest.useFakeTimers();
      const loud = voiceStream();
      levels.set(loud, SPEECH_ENTER * 2);
      const view = mount({ companions: [companion('amina', loud)] });
      await settle();
      tick(400);
      await settle();
      expect(speaking(view, 'amina')).toBe(true);
      const quiet = voiceStream();
      levels.set(quiet, 0);
      view.renderCompanions([companion('amina', quiet)]);
      await settle();
      expect(speaking(view, 'amina')).toBe(false);
      tick(400);
      await settle();
      expect(speaking(view, 'amina')).toBe(false);
      expect(metered).toContain(quiet);
      view.done();
    });

    test('quitter le mode ferme la mesure', async () => {
      jest.useFakeTimers();
      const stream = voiceStream();
      levels.set(stream, SPEECH_ENTER * 2);
      const view = mount({ companions: [companion('amina', stream)] });
      await settle();
      tick(400);
      await settle();
      expect(speaking(view, 'amina')).toBe(true);
      expect(closed).toHaveLength(0);
      view.done();
      expect(closed).toHaveLength(1);
    });
  });

  test('glissé, le bloc suit le doigt puis rejoint le coin du haut le plus proche ; « Changer de côté » le fait au clavier (#8737)', () => {
    const view = mount({ companions: [companion('amina')] });
    const block = view.find('[data-call-effects-companions]') as HTMLElement;
    expect(block.getAttribute('data-call-effects-companions-corner')).toBe('top-trailing');
    const pointer = (type: string, clientX: number, clientY = 40) => act(() => void block.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, clientX, clientY, button: 0, pointerType: 'touch' })));
    expect(block.style.left).toBe('0px');
    const resting = block.style.transform;
    const x = Number(/^translate\((-?[\d.]+)px, 0px\)$/.exec(resting)?.[1]);
    expect(Number.isFinite(x)).toBe(true);
    expect(block.style.transition).toBe('transform var(--motion-morph-duration) var(--motion-morph)');
    pointer('pointerdown', 900);
    pointer('pointermove', 700, 60);
    expect(block.style.transform).toBe(`translate(${x - 200}px, 20px)`);
    expect(block.style.transition).toBe('');
    expect(block.className).not.toContain('transition-');
    pointer('pointerup', 700, 60);
    expect(block.getAttribute('data-call-effects-companions-corner')).toBe('top-trailing');
    expect(block.style.transform).toBe(resting);
    pointer('pointerdown', 900);
    pointer('pointermove', 100);
    pointer('pointerup', 100);
    expect(block.getAttribute('data-call-effects-companions-corner')).toBe('top-leading');
    expect(block.className).toContain('motion-reduce:transition-none');
    view.press('[data-call-effects-companions-move]');
    expect(block.getAttribute('data-call-effects-companions-corner')).toBe('top-trailing');
    expect(view.find('[data-call-effects-companions-move]')?.textContent).toBe('Changer de côté');
    view.done();
  });

  test('la capture reste MON image : ni une vignette d’un autre, ni une vidéo voisine de l’aperçu (#8737)', async () => {
    const view = mount({ companions: [companion('amina')] });
    await view.settle('[data-carousel-item="angel"]');
    await view.settle('[data-call-effects-category="face"]');
    await view.settle('[data-carousel-item="angel"]');
    await view.settle('[data-carousel-item="angel"]');
    expect(view.grabbed).toEqual(['self-preview:angel']);
    view.done();
  });
});

describe('companionsOf — les autres, composés dans le chunk du mode (#8737)', () => {
  const peer = (userId: string, overrides: Partial<CallMember> = {}): CallMember => ({ userId, name: userId.toUpperCase(), avatar: null, micMuted: false, cameraOn: false, screenSharing: false, weakNetwork: false, capturing: false, link: 'connected', ...overrides });
  const Face: CallOthers['Portrait'] = ({ name }) => <span data-face={name} />;
  const filming = { getVideoTracks: () => [{ readyState: 'live', enabled: true }] } as unknown as MediaStream;

  test('chacun dans l’ordre d’arrivée, à SA couleur ; sa vidéo quand elle se montre, son portrait sinon', () => {
    const companions = companionsOf({
      members: { 'u-a': peer('u-a', { cameraOn: true }), 'u-b': peer('u-b', { link: 'ringing' }) },
      remoteStreams: { 'u-a': filming },
      localStream: null,
      Portrait: Face,
      colorOf: (userId) => `color-${userId}`,
    });
    expect(companions.map((companion) => [companion.id, companion.name, companion.color])).toEqual([
      ['u-a', 'U-A', 'color-u-a'],
      ['u-b', 'U-B', 'color-u-b'],
    ]);
    expect(companions.map((companion) => companion.stream)).toEqual([filming, null]);
    const [video, portrait] = companions.map((companion) => companion.render(120) as { readonly type: unknown; readonly props: Readonly<Record<string, unknown>> });
    expect(video?.type).not.toBe(Face);
    expect(video?.props.label).toBe('U-A');
    expect(portrait?.type).toBe(Face);
    expect(portrait?.props).toMatchObject({ name: 'U-B', size: 60, pulse: true, presenceKey: 'u-b' });
  });

  test('caméra allumée sans image reçue : le portrait, jamais une vidéo noire, et aucun flux à mesurer', () => {
    const [only] = companionsOf({ members: { 'u-a': peer('u-a', { cameraOn: true }) }, remoteStreams: {}, localStream: null, Portrait: Face, colorOf: () => 'c' });
    expect((only?.render(80) as { readonly type: unknown } | undefined)?.type).toBe(Face);
    expect(only?.stream).toBeNull();
  });

  test('le flux distant est porté même quand la vidéo ne se montre pas : la mesure lit l’audio (#8776)', () => {
    const [only] = companionsOf({ members: { 'u-a': peer('u-a') }, remoteStreams: { 'u-a': filming }, localStream: null, Portrait: Face, colorOf: () => 'c' });
    expect(only?.stream).toBe(filming);
    expect((only?.render(80) as { readonly type: unknown } | undefined)?.type).toBe(Face);
  });
});
