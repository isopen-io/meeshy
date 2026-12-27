import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { dropCarriedAudio } from '@/lib/view/audio-carry';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { setVideoSoundMuted, videoSoundMuted } from '@/lib/view/video-sound-preference';
import type { MediaCarrier } from '@/lib/view/media';

import MediaViewer from './media-viewer';

const photo = (id: string): Attachment =>
  ({
    id,
    messageId: `m-${id}`,
    fileName: `${id}.jpg`,
    originalName: `${id}.jpg`,
    mimeType: 'image/jpeg',
    fileSize: 4096,
    fileUrl: `/uploads/${id}.jpg`,
    width: 800,
    height: 600,
    uploadedBy: 'u',
    isAnonymous: false,
    isViewOnce: false,
    isBlurred: false,
    createdAt: '2026-09-20T10:00:00.000Z',
  }) as unknown as Attachment;

const clip = (id: string): Attachment =>
  ({ ...photo(id), fileName: `${id}.mp4`, mimeType: 'video/mp4', fileUrl: `/uploads/${id}.mp4`, width: 1920, height: 1080, duration: 42_000 }) as unknown as Attachment;

const carrier: MediaCarrier = {
  sender: { displayName: 'Nour Haddad', avatarUrl: null },
  sentAt: '2026-09-20T10:13:00.000Z',
  caption: { text: 'Le port', language: 'fr', translated: false },
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;
let restorePlayback: () => void = () => {};
const cues: HapticCue[] = [];

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  dropCarriedAudio();
  restorePlayback();
  installHapticsDriver(null);
  cues.length = 0;
  document.dir = '';
  setVideoSoundMuted(false);
});

async function mount(items: readonly Attachment[], onClose: () => void = () => {}): Promise<HTMLElement> {
  const play = HTMLMediaElement.prototype.play;
  const pause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.play = function stubbedPlay(this: HTMLMediaElement) {
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function stubbedPause(this: HTMLMediaElement) {
    this.dispatchEvent(new Event('pause'));
  };
  restorePlayback = () => {
    HTMLMediaElement.prototype.play = play;
    HTMLMediaElement.prototype.pause = pause;
  };
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<MediaViewer items={items} startIndex={0} onClose={onClose} languages={['fr']} fallbackLanguage="fr" carrier={carrier} />);
  });
  await act(async () => {
    await import('./viewer-video-page');
    await import('./media-transport');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return document.body.querySelector<HTMLElement>('[data-media-viewer]')!;
}

const wait = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const frameOf = (dialog: HTMLElement): HTMLElement => dialog.querySelector<HTMLElement>('.media-viewer-track-frame')!;
const videoOf = (dialog: HTMLElement): HTMLVideoElement => dialog.querySelector<HTMLVideoElement>('[data-viewer-page]:not([inert]) video')!;
const centerOf = (dialog: HTMLElement): HTMLElement => dialog.querySelector<HTMLElement>('[data-viewer-center-toggle]')!;
const topBar = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[data-viewer-top-bar]')!;
const pointer = (type: string, x = 100, y = 100) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch', isPrimary: true });
const fire = (el: Element, event: Event) => act(() => void el.dispatchEvent(event));
const click = (el: Element) => fire(el, new MouseEvent('click', { bubbles: true }));
const playing = (dialog: HTMLElement): boolean => centerOf(dialog).getAttribute('aria-label') === 'Pause';

describe('La page vidéo — appui long', () => {
  test("l'appui long met la vidéo en pause et le dit par la pastille, seule au centre", async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    expect(playing(dialog)).toBe(true);
    fire(frameOf(dialog), pointer('pointerdown'));
    await wait(560);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('hidden');
    expect(playing(dialog)).toBe(false);
    const badge = dialog.querySelector<HTMLElement>('[data-viewer-paused-badge]');
    expect(badge).not.toBeNull();
    expect(badge!.className).not.toContain('bg-scrim');
    expect(centerOf(dialog).getAttribute('data-effaced')).toBe('true');
  });

  test('le tap qui ramène le plateau ne relance pas la lecture tout seul', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    const frame = frameOf(dialog);
    fire(frame, pointer('pointerdown'));
    await wait(560);
    fire(frame, pointer('pointerup'));
    fire(frame, pointer('pointerdown'));
    fire(frame, pointer('pointerup'));
    click(frame);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('shown');
    expect(playing(dialog)).toBe(false);
    expect(centerOf(dialog).getAttribute('data-effaced')).toBe('false');
  });
});

describe('La page vidéo — appui long en plein cadre', () => {
  const hold = async (frame: HTMLElement): Promise<void> => {
    fire(frame, pointer('pointerdown'));
    await wait(560);
    fire(frame, pointer('pointerup'));
  };

  test('un second appui long relance la lecture sans quitter le plein cadre, un troisième la remet en pause', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    const frame = frameOf(dialog);
    await hold(frame);
    expect(playing(dialog)).toBe(false);
    await hold(frame);
    expect(playing(dialog)).toBe(true);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('hidden');
    expect(dialog.querySelector('[data-viewer-paused-badge]')).toBeNull();
    await hold(frame);
    expect(playing(dialog)).toBe(false);
    expect(dialog.querySelector('[data-viewer-paused-badge]')).not.toBeNull();
  });
});

describe('La page vidéo — tampon', () => {
  test("une lecture qui attend ses données montre l'anneau du kit et garde le bouton central", async () => {
    const dialog = await mount([clip('v')]);
    Object.defineProperty(videoOf(dialog), 'paused', { configurable: true, get: () => false });
    fire(videoOf(dialog), new Event('waiting'));
    expect(dialog.querySelector('[data-buffering] [data-kit-progress-ring]')).not.toBeNull();
    await wait(1100);
    expect(centerOf(dialog).getAttribute('data-effaced')).toBe('false');
    fire(videoOf(dialog), new Event('playing'));
    expect(dialog.querySelector('[data-buffering]')).toBeNull();
  });

  test('en pause, `waiting` ne montre aucun anneau', async () => {
    const dialog = await mount([clip('v')]);
    click(centerOf(dialog));
    Object.defineProperty(videoOf(dialog), 'paused', { configurable: true, get: () => true });
    fire(videoOf(dialog), new Event('waiting'));
    expect(dialog.querySelector('[data-buffering]')).toBeNull();
  });
});

describe('La page vidéo — bouton central', () => {
  test('sa face est le verre du kit, et le toucher vibre légèrement', async () => {
    const dialog = await mount([clip('v')]);
    expect(centerOf(dialog).querySelector('.kit-btn')).not.toBeNull();
    cues.length = 0;
    click(centerOf(dialog));
    expect(cues).toEqual(['light']);
    expect(playing(dialog)).toBe(false);
  });
});

describe('La page vidéo — double tap latéral', () => {
  const stageOf = (dialog: HTMLElement): HTMLElement => {
    const page = videoOf(dialog).parentElement!;
    page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 600, width: 300, height: 600, x: 0, y: 0, toJSON: () => ({}) });
    return page;
  };
  const withDuration = (dialog: HTMLElement, at: number): HTMLVideoElement => {
    const video = videoOf(dialog);
    let time = at;
    Object.defineProperty(video, 'duration', { configurable: true, get: () => 60 });
    Object.defineProperty(video, 'currentTime', { configurable: true, get: () => time, set: (next: number) => void (time = next) });
    fire(video, new Event('loadedmetadata'));
    fire(video, new Event('timeupdate'));
    return video;
  };
  const tapAt = (el: Element, x: number) => fire(el, new MouseEvent('click', { bubbles: true, clientX: x, clientY: 300 }));

  test('deux taps au tiers droit avancent de 10 s sans faire clignoter le plateau, avec un retour', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    const video = withDuration(dialog, 20);
    const stage = stageOf(dialog);
    cues.length = 0;
    tapAt(stage, 280);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('shown');
    tapAt(stage, 280);
    fire(stage, new MouseEvent('dblclick', { bubbles: true, clientX: 280, clientY: 300 }));
    expect(video.currentTime).toBe(30);
    expect(cues).toEqual(['light']);
    expect(dialog.querySelector('[data-viewer-seek-pulse="forward"]')).not.toBeNull();
    await wait(320);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('shown');
  });

  test('un troisième tap dans la foulée saute encore, sans basculer le plateau', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    const video = withDuration(dialog, 20);
    const stage = stageOf(dialog);
    tapAt(stage, 280);
    tapAt(stage, 280);
    tapAt(stage, 280);
    expect(video.currentTime).toBe(40);
    await wait(320);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('shown');
  });

  test('à la butée, le saut vibre encore', async () => {
    const dialog = await mount([clip('v')]);
    const video = withDuration(dialog, 0);
    const stage = stageOf(dialog);
    cues.length = 0;
    tapAt(stage, 10);
    tapAt(stage, 10);
    expect(video.currentTime).toBe(0);
    expect(cues).toEqual(['light']);
  });

  test('un tap latéral simple bascule le plateau après la fenêtre du double tap ; au centre, aussitôt', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    withDuration(dialog, 20);
    const stage = stageOf(dialog);
    tapAt(stage, 280);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('shown');
    await wait(320);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('hidden');
    tapAt(stage, 150);
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('shown');
  });
});

describe('La page vidéo — son et vitesse dans la colonne', () => {
  const controls = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[data-viewer-video-controls]')!;
  const more = (dialog: HTMLElement) => controls(dialog).querySelector<HTMLElement>('[data-viewer-action="more"]')!;

  test("couper le son teinte le glyphe à l'accent, rebondit et vibre", async () => {
    const dialog = await mount([clip('v')]);
    const mute = controls(dialog).querySelector<HTMLElement>('[data-viewer-action="mute"]')!;
    cues.length = 0;
    click(mute);
    const after = controls(dialog).querySelector<HTMLElement>('[data-viewer-action="mute"]')!;
    expect(after.getAttribute('aria-pressed')).toBe('true');
    expect(after.querySelector('[data-viewer-pop]')).not.toBeNull();
    expect(after.querySelector<HTMLElement>('[data-viewer-disc]')!.style.getPropertyValue('--kit-btn-ink')).toContain('--accent');
    expect(cues).toEqual(['light']);
  });

  test('la vitesse choisie reste dite sur le disque « ⋯ », et le menu coche le choix', async () => {
    const dialog = await mount([clip('v')]);
    click(more(dialog));
    const radios = Array.from(controls(dialog).querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false', 'false']);
    expect(controls(dialog).querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Vitesse');
    click(radios[2]!);
    await wait(250);
    expect(controls(dialog).querySelector('[role="menu"]')).toBeNull();
    expect(more(dialog).querySelector('[data-viewer-badge]')!.textContent).toBe('1,5×');
  });

  test('hors plateau court, les vitesses restent en colonne', async () => {
    const dialog = await mount([clip('v')]);
    click(more(dialog));
    expect(controls(dialog).querySelector('[role="group"]')!.hasAttribute('data-viewer-menu-row')).toBe(false);
  });

  test('le disque « ⋯ » rebondit quand la vitesse choisie change, jamais à la première peinture', async () => {
    const dialog = await mount([clip('v')]);
    expect(more(dialog).querySelector('.viewer-disc')!.classList.contains('viewer-disc-pop')).toBe(false);
    click(more(dialog));
    click(Array.from(controls(dialog).querySelectorAll<HTMLElement>('[role="menuitemradio"]'))[4]!);
    expect(more(dialog).querySelector('[data-viewer-badge]')!.textContent).toBe('2×');
    expect(more(dialog).querySelector('.viewer-disc')!.classList.contains('viewer-disc-pop')).toBe(true);
  });

  test('un toucher hors du menu le referme et laisse le plateau en place ; Échap aussi, sans fermer la visionneuse', async () => {
    let closed = 0;
    const dialog = await mount([clip('v'), photo('p')], () => void (closed += 1));
    click(more(dialog));
    expect(more(dialog).getAttribute('aria-expanded')).toBe('true');
    const frame = frameOf(dialog);
    fire(frame, pointer('pointerdown'));
    fire(frame, pointer('pointerup'));
    click(frame);
    expect(more(dialog).getAttribute('aria-expanded')).toBe('false');
    expect(topBar(dialog).getAttribute('data-chrome-yields')).toBe('shown');
    click(more(dialog));
    fire(more(dialog), new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(more(dialog).getAttribute('aria-expanded')).toBe('false');
    expect(closed).toBe(0);
  });
});

describe('La visionneuse — la page suit le doigt', () => {
  const at = (type: string, x: number, y: number, t: number): PointerEvent => {
    const event = pointer(type, x, y);
    Object.defineProperty(event, 'timeStamp', { value: t });
    return event;
  };
  const pages = (dialog: HTMLElement): HTMLElement[] => Array.from(frameOf(dialog).querySelectorAll<HTMLElement>('[data-viewer-page]'));
  const drag = (dialog: HTMLElement, dx: number): void => {
    const frame = frameOf(dialog);
    fire(frame, at('pointerdown', 200, 300, 0));
    fire(frame, at('pointermove', 200 + dx / 2, 300, 200));
    fire(frame, at('pointermove', 200 + dx, 300, 400));
  };

  test('pendant le glissé horizontal, les pages suivent le doigt sans transition ; sous le seuil, elles reviennent', async () => {
    const dialog = await mount([photo('a'), photo('b'), photo('c')]);
    drag(dialog, -40);
    expect(frameOf(dialog).hasAttribute('data-dragging')).toBe(true);
    expect(pages(dialog).map((page) => page.style.translate)).toEqual(['-40px 0', '-40px 0']);
    fire(frameOf(dialog), at('pointerup', 160, 300, 900));
    expect(frameOf(dialog).hasAttribute('data-dragging')).toBe(false);
    expect(pages(dialog).every((page) => page.style.translate === '')).toBe(true);
    expect(dialog.getAttribute('data-viewer-index')).toBe('0');
  });

  test('au-delà du seuil, la page tourne ; au premier média, le doigt rencontre une résistance', async () => {
    const dialog = await mount([photo('a'), photo('b'), photo('c')]);
    drag(dialog, 100);
    expect(pages(dialog)[0]!.style.translate).toBe('30px 0');
    fire(frameOf(dialog), at('pointerup', 300, 300, 900));
    expect(dialog.getAttribute('data-viewer-index')).toBe('0');
    drag(dialog, -120);
    fire(frameOf(dialog), at('pointerup', 80, 300, 900));
    expect(dialog.getAttribute('data-viewer-index')).toBe('1');
  });

  test('en RTL, la page suivante est posée du côté où le doigt la tire', async () => {
    document.dir = 'rtl';
    const dialog = await mount([photo('a'), photo('b')]);
    expect(pages(dialog).map((page) => page.style.transform)).toEqual(['translateX(0%)', 'translateX(-100%)']);
    drag(dialog, 120);
    fire(frameOf(dialog), at('pointerup', 320, 300, 900));
    expect(dialog.getAttribute('data-viewer-index')).toBe('1');
  });

  test('relâchée sous le seuil de fermeture, la scène remonte par le ressort du kit', async () => {
    const dialog = await mount([photo('a'), photo('b')]);
    const frame = frameOf(dialog);
    fire(frame, at('pointerdown', 200, 300, 0));
    fire(frame, at('pointermove', 200, 360, 200));
    expect(frame.style.transform).toBe('translateY(60px)');
    fire(frame, at('pointerup', 200, 360, 400));
    expect(frame.style.transform).toBe('');
    expect(frame.style.transition).toContain('--motion-morph');
    fire(pages(dialog)[0]!, new Event('transitionend', { bubbles: true }));
    expect(frame.style.transition).toContain('--motion-morph');
    fire(frame, new Event('transitionend'));
    expect(frame.style.transition).toBe('');
  });
});


describe('La page vidéo — clavier', () => {
  const key = (name: string) => new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });

  test("à l'ouverture sur une vidéo, Espace met en pause sans fermer la visionneuse", async () => {
    let closed = 0;
    const dialog = await mount([clip('v'), photo('p')], () => void (closed += 1));
    expect(document.activeElement).toBe(dialog);
    const focused = document.activeElement as HTMLElement;
    fire(focused, key(' '));
    if (focused instanceof HTMLButtonElement) click(focused);
    expect(closed).toBe(0);
    expect(playing(dialog)).toBe(false);
  });

  test('Tab mène à la croix, où Espace garde son activation native', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    const close = dialog.querySelector<HTMLElement>('[data-viewer-top-bar] button')!;
    fire(dialog, key('Tab'));
    expect(document.activeElement).toBe(close);
    const space = key(' ');
    fire(close, space);
    expect(space.defaultPrevented).toBe(false);
    expect(playing(dialog)).toBe(true);
  });

  test('depuis la couche, Maj+Tab mène au dernier contrôle', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    const reachable = Array.from(dialog.querySelectorAll<HTMLElement>('button, [href], [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute('disabled') && el.closest('[inert]') === null);
    fire(dialog, new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(reachable[reachable.length - 1]!);
  });

  test("à l'ouverture sur une image, le foyer est sur la croix", async () => {
    const dialog = await mount([photo('p'), clip('v')]);
    expect((document.activeElement as HTMLElement).closest('[data-viewer-top-bar]')).toBe(topBar(dialog));
  });

  test('sur une seule vidéo, les flèches sautent de 10 s avec la pulsation du double tap', async () => {
    const dialog = await mount([clip('v')]);
    const video = videoOf(dialog);
    Object.defineProperty(video, 'duration', { configurable: true, value: 42 });
    fire(video, new Event('loadedmetadata'));
    cues.length = 0;
    fire(dialog, key('ArrowRight'));
    expect(video.currentTime).toBe(10);
    expect(dialog.querySelector('[data-viewer-seek-pulse="forward"]')).not.toBeNull();
    expect(cues).toEqual(['light']);
    document.dir = 'rtl';
    fire(dialog, key('ArrowRight'));
    expect(video.currentTime).toBe(20);
    fire(dialog, key('ArrowLeft'));
    expect(video.currentTime).toBe(10);
    expect(dialog.querySelector('[data-viewer-seek-pulse="backward"]')).not.toBeNull();
  });

  test('à plusieurs pièces, les flèches paginent', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    fire(dialog, key('ArrowRight'));
    expect(dialog.getAttribute('data-viewer-index')).toBe('1');
  });

  test('à plusieurs pièces, Maj+flèche, J et L parcourent la piste sans paginer', async () => {
    const dialog = await mount([clip('v'), photo('p')]);
    const video = videoOf(dialog);
    Object.defineProperty(video, 'duration', { configurable: true, value: 42 });
    fire(video, new Event('loadedmetadata'));
    fire(dialog, new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true }));
    expect(video.currentTime).toBe(10);
    expect(dialog.querySelector('[data-viewer-seek-pulse="forward"]')).not.toBeNull();
    fire(dialog, key('l'));
    expect(video.currentTime).toBe(20);
    fire(dialog, key('j'));
    expect(video.currentTime).toBe(10);
    fire(dialog, new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true, cancelable: true }));
    expect(video.currentTime).toBe(0);
    expect(dialog.getAttribute('data-viewer-index')).toBe('0');
  });

  test('sur une image, Maj+flèche pagine et L ne fait rien', async () => {
    const dialog = await mount([photo('p'), clip('v')]);
    fire(dialog, key('l'));
    expect(dialog.getAttribute('data-viewer-index')).toBe('0');
    fire(dialog, new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true }));
    expect(dialog.getAttribute('data-viewer-index')).toBe('1');
  });
});

describe('La page vidéo — matière et chiffres', () => {
  test("le bouton central est le verre du kit teinté par l'accent", async () => {
    const dialog = await mount([clip('v')]);
    expect(centerOf(dialog).querySelector('.kit-btn')!.getAttribute('data-glass-tint')).toBe('accent');
  });

  test('en lecture, la durée est un décompte marqué « − » ; en pause, la durée totale ne le porte pas', async () => {
    const dialog = await mount([clip('v')]);
    const video = videoOf(dialog);
    Object.defineProperty(video, 'duration', { configurable: true, value: 42 });
    fire(video, new Event('loadedmetadata'));
    const remaining = dialog.querySelector<HTMLElement>('[data-viewer-duration="remaining"]')!;
    expect(remaining.querySelector('[aria-hidden="true"]')!.textContent).toBe('−');
    expect(remaining.textContent).toBe('Temps restant −0:42');
    click(centerOf(dialog));
    const total = dialog.querySelector<HTMLElement>('[data-viewer-duration="total"]')!;
    expect(total.textContent).not.toContain('−');
  });

  test("le badge de vitesse prend la couleur d'état de la colonne, dans la police d'interface", async () => {
    const dialog = await mount([clip('v')]);
    const more = () => dialog.querySelector<HTMLElement>('[data-viewer-video-controls] [data-viewer-action="more"]')!;
    click(more());
    click(dialog.querySelectorAll<HTMLElement>('[role="menuitemradio"]')[3]!);
    const badge = more().querySelector<HTMLElement>('[data-viewer-badge]')!;
    expect(badge.textContent).toBe('1,75×');
    expect(badge.getAttribute('style')).toContain('--accent');
    expect(badge.getAttribute('style')).not.toContain('indigo');
    expect(badge.className).toContain('tabular-nums');
    expect(badge.className).not.toContain('font-mono');
    expect(badge.className).not.toContain('-start-3');
  });
});

describe('La page vidéo — le muet suit le lecteur', () => {
  const muteOf = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>('[data-viewer-video-controls] [data-viewer-action="mute"]')!;

  test('coupé sur une vidéo, le son reste coupé sur la suivante', async () => {
    const dialog = await mount([clip('a'), clip('b')]);
    click(muteOf(dialog));
    expect(videoOf(dialog).muted).toBe(true);
    fire(dialog, new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    await wait(0);
    expect(dialog.getAttribute('data-viewer-index')).toBe('1');
    expect(videoOf(dialog).muted).toBe(true);
    expect(muteOf(dialog).getAttribute('aria-pressed')).toBe('true');
  });

  test('coupé avant l’ouverture (la tuile du fil), la page de visionneuse est muette', async () => {
    setVideoSoundMuted(true);
    const dialog = await mount([clip('v')]);
    expect(videoOf(dialog).muted).toBe(true);
    expect(muteOf(dialog).getAttribute('aria-pressed')).toBe('true');
    click(muteOf(dialog));
    expect(videoSoundMuted()).toBe(false);
  });
});

describe('La page vidéo — la position se lit sur la barre seule, comme iOS (#21630)', () => {
  const tracked = (dialog: HTMLElement, seconds: { readonly at: number; readonly of: number }) => {
    const element = videoOf(dialog);
    Object.defineProperty(element, 'duration', { configurable: true, get: () => seconds.of });
    Object.defineProperty(element, 'currentTime', { configurable: true, get: () => seconds.at, set: () => {} });
    fire(element, new Event('durationchange'));
    fire(element, new Event('loadedmetadata'));
    fire(element, new Event('timeupdate'));
  };

  test('en lecture, seule la barre nommée porte la position ; aucun anneau ne la redit', async () => {
    const dialog = await mount([clip('v')]);
    tracked(dialog, { at: 20, of: 42 });
    const sayers = [...dialog.querySelectorAll('[aria-valuenow]')];
    expect(sayers).toHaveLength(1);
    expect(sayers[0]!.getAttribute('role')).toBe('slider');
    expect(sayers[0]!.getAttribute('aria-valuenow')).toBe('20');
    expect(sayers[0]!.getAttribute('aria-valuemax')).toBe('42');
    expect(sayers[0]!.getAttribute('aria-label') ?? '').not.toBe('');
    expect(dialog.querySelectorAll('[data-kit-progress-ring]')).toHaveLength(0);
  });

  test('pendant le tampon, l’anneau du kit tourne sans valeur : il ne dit pas la position', async () => {
    const dialog = await mount([clip('v')]);
    tracked(dialog, { at: 20, of: 42 });
    Object.defineProperty(videoOf(dialog), 'paused', { configurable: true, get: () => false });
    fire(videoOf(dialog), new Event('waiting'));
    const ring = dialog.querySelector('[data-buffering] [data-kit-progress-ring]');
    expect(ring).not.toBeNull();
    expect(ring!.hasAttribute('aria-valuenow')).toBe(false);
    expect(ring!.closest('[aria-valuenow]')).toBeNull();
  });
});
