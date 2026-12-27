import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { patchPrototypes, type RendrePrototype } from '@/test-support/prototype-patch';
import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';
import { setVideoSoundMuted } from '@/lib/view/video-sound-preference';

import { Attachments } from './attachment-blocks';
import { VideoTile } from './video-tile';

/**
 * #8234 (jumelle web de #8231, directive porteur du 2026-09-27, amendée) —
 * « Au touché d'une vidéo reçue, ouvrir en plein écran DIRECTEMENT », et « il
 * faut permettre de jouer en inline mais avec peu de contrôleurs : son,
 * pause/play et plein écran ».
 *
 * Toucher la SURFACE (hors contrôles) ouvre le plein écran, avant ET pendant
 * la lecture ; le bouton ▶︎ lit dans le fil avec EXACTEMENT trois contrôles.
 * Un geste, un effet.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const calls = { play: 0, pause: 0 };
let rendreMedia: RendrePrototype = () => undefined;

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const proto = HTMLMediaElement.prototype;
  rendreMedia = patchPrototypes([
    [proto, 'play', {
      value: function play(this: HTMLMediaElement) {
        calls.play += 1;
        this.dispatchEvent(new Event('play'));
        return Promise.resolve();
      },
    }],
    [proto, 'pause', {
      value: function pause(this: HTMLMediaElement) {
        calls.pause += 1;
        this.dispatchEvent(new Event('pause'));
      },
    }],
    [proto, 'load', {
      value: function load(this: HTMLMediaElement) {
        this.dispatchEvent(new Event('emptied'));
      },
    }],
  ]);
});

afterAll(async () => {
  rendreMedia();
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setVideoSoundMuted(false);
});

const video = (id: string): Attachment => ({
  ...attachmentDefaults,
  id,
  messageId: 'm-video',
  fileName: 'clip.mp4',
  originalName: 'clip.mp4',
  mimeType: 'video/mp4',
  fileSize: 4096,
  fileUrl: `https://cdn.meeshy.me/${id}.mp4`,
  thumbnailUrl: `https://cdn.meeshy.me/${id}.jpg`,
  duration: 12_000,
  width: 1280,
  height: 720,
  uploadedBy: 'u-amina',
  createdAt: '2026-09-27T09:00:00.000Z',
});

const mountTile = (attachment: Attachment, onExpand: () => void = () => {}): HTMLElement => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<VideoTile attachment={attachment} solo onExpand={onExpand} />);
  });
  return container;
};

const click = async (element: Element | null) => {
  await act(async () => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
  });
};

const controlsOf = (host: HTMLElement): readonly string[] =>
  [...host.querySelectorAll('[data-video-control]')].map((control) => control.getAttribute('data-video-control') ?? '');

describe('VideoTile — toucher la surface ouvre le plein écran (#8234)', () => {
  test('la surface est un bouton libellé « Ouvrir en plein écran » : Entrée et Espace l’activent nativement', () => {
    const host = mountTile(video('a-1'));
    const surface = host.querySelector<HTMLElement>('[data-video-surface]');
    expect(surface?.tagName).toBe('BUTTON');
    expect(surface?.getAttribute('aria-label')).toBe('Ouvrir en plein écran');
  });

  test('AVANT la lecture : toucher la surface ouvre le plein écran, et ne lit rien dans le fil', async () => {
    let expanded = 0;
    const host = mountTile(video('a-2'), () => {
      expanded += 1;
    });
    const before = calls.play;
    await click(host.querySelector('[data-video-surface]'));
    expect(expanded).toBe(1);
    expect(calls.play).toBe(before);
  });

  test('PENDANT la lecture : toucher la surface ouvre le plein écran et met la lecture du fil en pause', async () => {
    let expanded = 0;
    const host = mountTile(video('a-3'), () => {
      expanded += 1;
    });
    await click(host.querySelector('[data-video-control="play-pause"]'));
    expect(host.querySelector('[data-attachment]')?.getAttribute('data-video-status')).toBe('playing');
    await click(host.querySelector('[data-video-surface]'));
    expect(expanded).toBe(1);
    expect(host.querySelector('[data-attachment]')?.getAttribute('data-video-status')).toBe('paused');
  });

  test('toucher ▶︎ lit dans le fil, sans ouvrir le plein écran', async () => {
    let expanded = 0;
    const host = mountTile(video('a-4'), () => {
      expanded += 1;
    });
    await click(host.querySelector('[data-video-control="play-pause"]'));
    expect(expanded).toBe(0);
    expect(host.querySelector('[data-attachment]')?.getAttribute('data-video-status')).toBe('playing');
  });
});

describe('VideoTile — la lecture dans le fil ne garde que trois contrôles (#8234)', () => {
  test('au repos, un seul contrôle : ▶︎', () => {
    const host = mountTile(video('a-5'));
    expect(controlsOf(host)).toEqual(['play-pause']);
    expect(host.querySelector('[data-video-control="play-pause"]')?.getAttribute('aria-label')).toBe('Lire la vidéo');
  });

  test('en lecture : EXACTEMENT son, pause/lecture et plein écran — ni barre, ni temps, ni vitesse, ni PiP', async () => {
    const host = mountTile(video('a-6'));
    await click(host.querySelector('[data-video-control="play-pause"]'));
    expect([...controlsOf(host)].sort()).toEqual(['expand', 'mute', 'play-pause']);
    expect(host.querySelector('[data-video-progress]')).toBeNull();
    expect(host.querySelector('[role="slider"]')).toBeNull();
    expect(host.textContent).not.toContain('0:12');
    const buttons = [...host.querySelectorAll('button')].filter((button) => !button.hasAttribute('data-video-surface'));
    expect(buttons.map((button) => button.getAttribute('data-video-control')).sort()).toEqual(['expand', 'mute', 'play-pause']);
  });

  test('chaque contrôle est libellé', async () => {
    const host = mountTile(video('a-7'));
    await click(host.querySelector('[data-video-control="play-pause"]'));
    expect(host.querySelector('[data-video-control="play-pause"]')?.getAttribute('aria-label')).toBe('Pause');
    expect(host.querySelector('[data-video-control="mute"]')?.getAttribute('aria-label')).toBe('Couper le son');
    expect(host.querySelector('[data-video-control="expand"]')?.getAttribute('aria-label')).toBe('Ouvrir en plein écran');
  });

  test('une fois la lecture partie, « Ouvrir en plein écran » n’est annoncé et tabulé qu’une fois (#21530)', async () => {
    const host = mountTile(video('a-21'));
    const named = (): readonly Element[] =>
      [...host.querySelectorAll('button')].filter((button) => button.getAttribute('aria-label') === 'Ouvrir en plein écran' && button.getAttribute('aria-hidden') !== 'true' && button.tabIndex !== -1);
    expect(named()).toHaveLength(1);
    await click(host.querySelector('[data-video-control="play-pause"]'));
    expect(named()).toHaveLength(1);
    expect(named()[0]!.getAttribute('data-video-control')).toBe('expand');
    const surface = host.querySelector<HTMLElement>('[data-video-surface]')!;
    expect(surface.getAttribute('aria-hidden')).toBe('true');
    expect(surface.tabIndex).toBe(-1);
  });

  test('une lecture qui attend ses données montre l’anneau du kit autour de ▶︎ (#21530)', async () => {
    const host = mountTile(video('a-22'));
    await click(host.querySelector('[data-video-control="play-pause"]'));
    const element = host.querySelector('video')!;
    Object.defineProperty(element, 'paused', { configurable: true, get: () => false });
    await act(async () => void element.dispatchEvent(new Event('waiting')));
    expect(host.querySelector('[data-video-buffering] [data-kit-progress-ring]')).not.toBeNull();
    await act(async () => void element.dispatchEvent(new Event('playing')));
    expect(host.querySelector('[data-video-buffering]')).toBeNull();
  });

  test('en RTL, la durée tient le coin de fin et les réactions le coin de début (#21530)', () => {
    const host = mountTile(video('a-23'));
    const duration = [...host.querySelectorAll('span')].find((span) => span.textContent === '0:12')!;
    expect(duration.className).toContain('end-1.5');
    expect(duration.className).not.toContain('right-');
  });

  test('le son se coupe et se rétablit, sans ouvrir ni arrêter la vidéo', async () => {
    let expanded = 0;
    const host = mountTile(video('a-8'), () => {
      expanded += 1;
    });
    await click(host.querySelector('[data-video-control="play-pause"]'));
    await click(host.querySelector('[data-video-control="mute"]'));
    expect(host.querySelector('video')?.muted).toBe(true);
    expect(host.querySelector('[data-video-control="mute"]')?.getAttribute('aria-label')).toBe('Réactiver le son');
    await click(host.querySelector('[data-video-control="mute"]'));
    expect(host.querySelector('video')?.muted).toBe(false);
    expect(expanded).toBe(0);
    expect(host.querySelector('[data-attachment]')?.getAttribute('data-video-status')).toBe('playing');
  });

  test('pause/lecture met en pause sans ouvrir le plein écran', async () => {
    let expanded = 0;
    const host = mountTile(video('a-9'), () => {
      expanded += 1;
    });
    await click(host.querySelector('[data-video-control="play-pause"]'));
    await click(host.querySelector('[data-video-control="play-pause"]'));
    expect(host.querySelector('[data-attachment]')?.getAttribute('data-video-status')).toBe('paused');
    expect(expanded).toBe(0);
    expect([...controlsOf(host)].sort()).toEqual(['expand', 'mute', 'play-pause']);
  });

  test('le bouton plein écran ouvre UNE fois', async () => {
    let expanded = 0;
    const host = mountTile(video('a-10'), () => {
      expanded += 1;
    });
    await click(host.querySelector('[data-video-control="play-pause"]'));
    await click(host.querySelector('[data-video-control="expand"]'));
    expect(expanded).toBe(1);
  });
});

describe('VideoTile — une lecture en échec ne garde qu’un geste (#21530)', () => {
  test('en erreur, plus de ▶︎ au centre : le bandeau est le seul « réessayer », et il relance', async () => {
    const host = mountTile(video('err'));
    const element = host.querySelector('video')!;
    let plays = 0;
    element.load = () => {};
    element.play = () => {
      plays += 1;
      return Promise.resolve();
    };
    await act(async () => {
      element.dispatchEvent(new Event('error'));
    });
    expect(host.querySelector('[data-attachment]')!.getAttribute('data-video-status')).toBe('error');
    expect(host.querySelector('[data-video-control="play-pause"]')).toBeNull();
    const retries = host.querySelectorAll('[data-video-error-band] button');
    expect(retries).toHaveLength(1);
    await click(retries[0]!);
    expect(plays).toBe(1);
  });
});

describe('VideoTile — agrandir à gauche, son à droite (#9575)', () => {
  test('en lecture, agrandir tient le bord de début et le son le bord de fin — plus de groupe centré', async () => {
    const host = mountTile(video('a-20'));
    await click(host.querySelector('[data-video-control="play-pause"]'));
    const expand = host.querySelector('[data-video-control="expand"]');
    const mute = host.querySelector('[data-video-control="mute"]');
    expect(expand?.getAttribute('data-video-edge')).toBe('start');
    expect(mute?.getAttribute('data-video-edge')).toBe('end');
    expect(expand?.parentElement?.className ?? '').not.toContain('justify-center');
    expect(mute?.parentElement?.className ?? '').not.toContain('justify-center');
  });

  test('agrandir précède le son dans l’ordre de lecture : le clavier et le lecteur d’écran suivent l’œil', async () => {
    const host = mountTile(video('a-21'));
    await click(host.querySelector('[data-video-control="play-pause"]'));
    const head = controlsOf(host).filter((control) => control !== 'play-pause');
    expect(head).toEqual(['expand', 'mute']);
  });
});

describe('VideoTile — la même vidéo ne joue qu’à un endroit (#9575)', () => {
  test('relancer la tuile pendant que la visionneuse lit la même pièce met la visionneuse en pause', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<Attachments attachments={[video('a-22')]} languages={['fr']} fallbackLanguage="fr" mediaFrame="box" />);
    });
    await click(container.querySelector('[data-video-surface]'));
    for (let attempt = 0; attempt < 50 && document.querySelector('[role="dialog"] video') === null; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    const viewerToggle = (): Element | null => document.querySelector('[role="dialog"] [data-viewer-center-toggle]');
    expect(viewerToggle()?.getAttribute('aria-label')).toBe('Pause');

    await click(container.querySelector('[data-video-control="play-pause"]'));

    expect(container.querySelector('[data-attachment]')?.getAttribute('data-video-status')).toBe('playing');
    expect(viewerToggle()?.getAttribute('aria-label')).toBe('Lire la vidéo');
  });
});

describe('VideoTile — le plein écran reprend à la même position (#8234)', () => {
  test('toucher la surface pendant la lecture ouvre la visionneuse sur l’image qu’on regardait', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<Attachments attachments={[video('a-11')]} languages={['fr']} fallbackLanguage="fr" mediaFrame="box" />);
    });
    await click(container.querySelector('[data-video-control="play-pause"]'));
    const inline = container.querySelector<HTMLVideoElement>('video')!;
    inline.currentTime = 4.2;
    await click(container.querySelector('[data-video-surface]'));
    for (let attempt = 0; attempt < 50 && document.querySelector('[role="dialog"] video') === null; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    const fullscreen = document.querySelector<HTMLVideoElement>('[role="dialog"] video');
    expect(fullscreen).not.toBeNull();
    expect(fullscreen?.currentTime).toBeCloseTo(4.2, 1);
  });
});

describe('VideoTile — le muet est celui de la session (#21530)', () => {
  test('couper le son de la tuile l’écrit dans la préférence partagée avec la visionneuse', async () => {
    const { videoSoundMuted } = await import('@/lib/view/video-sound-preference');
    const host = mountTile(video('partage'), () => {});
    await click(host.querySelector('[data-video-control="play-pause"]'));
    await click(host.querySelector('[data-video-control="mute"]'));
    expect(host.querySelector('video')?.muted).toBe(true);
    expect(videoSoundMuted()).toBe(true);
  });
});

describe('VideoTile — les contrôles de tête sont la face du kit (#21550)', () => {
  const headOf = async (id: string) => {
    const host = mountTile(video(id));
    await click(host.querySelector('[data-video-control="play-pause"]'));
    return {
      host,
      expand: host.querySelector<HTMLElement>('[data-video-control="expand"]')!,
      mute: host.querySelector<HTMLElement>('[data-video-control="mute"]')!,
    };
  };

  test('agrandir et son sont le bouton de verre du kit, 36 visibles et 44 sous le doigt', async () => {
    const { expand, mute } = await headOf('a-30');
    for (const control of [expand, mute]) {
      expect(control.classList.contains('kit-btn')).toBe(true);
      expect(control.getAttribute('data-kit-btn-glass')).toBe('neutral');
      expect(control.style.getPropertyValue('--kit-btn-d')).toBe('36px');
      expect(control.style.getPropertyValue('--kit-btn-slack')).toBe('4px');
      expect(control.className).not.toContain('tap-target-34');
    }
  });

  test('ils rebondissent à l’appui par le verre du kit, que le mouvement réduit fige', async () => {
    const { expand, mute } = await headOf('a-31');
    expect(expand.classList.contains('glass-touch')).toBe(true);
    expect(mute.classList.contains('glass-touch')).toBe(true);
  });

  test('ils apparaissent sur `--motion-rise` quand la lecture part, la fin de leur bord tenue', async () => {
    const { expand, mute } = await headOf('a-32');
    expect(expand.parentElement?.hasAttribute('data-video-head')).toBe(true);
    expect(expand.parentElement?.className).toContain('start-1.5');
    expect(mute.parentElement?.className).toContain('end-1.5');
    expect(expand.parentElement?.className).toContain('video-tile-head');
  });

  test('le ▶︎ central garde son disque d’accent et prend le rebond de l’appui', async () => {
    const host = mountTile(video('a-33'));
    const play = host.querySelector<HTMLElement>('[data-video-control="play-pause"]')!;
    expect(play.className).toContain('video-tile-play');
    expect(play.getAttribute('data-play-diameter')).toBe('64');
  });
});
