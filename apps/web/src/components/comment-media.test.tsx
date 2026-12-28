import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { FeedMedia } from '@/lib/api/feed-pages';
import { mediaCoordinator } from '@/lib/view/media-coordinator';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { PublicationImageRequest } from '@/lib/export/publication-image-store';

import { CommentMedia } from './comment-media';
import CommentMediaViewer from './comment-media-viewer';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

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

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

const piece = (id: string, mimeType: string): FeedMedia => ({ id, mimeType, fileUrl: `https://cdn.meeshy.me/${id}` });

const mount = (media: readonly FeedMedia[]): HTMLDivElement => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<CommentMedia media={media} commentId="c-1" authorUsername="alice" />);
  });
  return container;
};

const playingElsewhere = (): { readonly pauses: () => number } => {
  let pauses = 0;
  mediaCoordinator.claim(`ailleurs:${Math.random()}`, () => {
    pauses += 1;
  });
  return { pauses: () => pauses };
};

const withPlayback = async (run: () => Promise<void>): Promise<void> => {
  const play = HTMLMediaElement.prototype.play;
  const pause = HTMLMediaElement.prototype.pause;
  HTMLMediaElement.prototype.play = function stubbedPlay(this: HTMLMediaElement) {
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function stubbedPause(this: HTMLMediaElement) {
    this.dispatchEvent(new Event('pause'));
  };
  try {
    await run();
  } finally {
    HTMLMediaElement.prototype.play = play;
    HTMLMediaElement.prototype.pause = pause;
  }
};

const pressPlay = async (host: HTMLElement): Promise<void> => {
  await act(async () => {
    host.querySelector<HTMLElement>('[data-video-control="play-pause"]')!.click();
    await Promise.resolve();
  });
};

describe('CommentMedia — un média de commentaire ne joue pas par-dessus un autre (#9575)', () => {
  test('lancer la vidéo d’un commentaire met en pause ce qui jouait ailleurs', async () => {
    await withPlayback(async () => {
      const host = mount([piece('clip.mp4', 'video/mp4')]);
      const elsewhere = playingElsewhere();
      await pressPlay(host);
      expect(elsewhere.pauses()).toBe(1);
    });
  });

  test('lancer le son d’un commentaire met en pause ce qui jouait ailleurs', () => {
    const host = mount([piece('note.webm', 'audio/webm')]);
    const elsewhere = playingElsewhere();

    host.querySelector('audio')!.dispatchEvent(new Event('play'));

    expect(elsewhere.pauses()).toBe(1);
  });

  test('un autre média qui démarre met en pause la vidéo du commentaire', async () => {
    await withPlayback(async () => {
      const host = mount([piece('clip.mp4', 'video/mp4')]);
      await pressPlay(host);
      expect(host.querySelector('[data-attachment]')!.getAttribute('data-video-status')).toBe('playing');
      await act(async () => {
        playingElsewhere();
      });
      expect(host.querySelector('[data-attachment]')!.getAttribute('data-video-status')).toBe('paused');
    });
  });
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

const viewerLayer = (): Element | null => document.querySelector('[data-media-viewer]');

describe('CommentMedia — une photo ou une vidéo s’ouvre en plein écran (#13881, miroir CommentMediaView iOS)', () => {
  test('toucher la photo ouvre la visionneuse SUR elle ; un son n’a pas de plein écran', async () => {
    const host = mount([piece('a.png', 'image/png'), piece('b.png', 'image/png'), piece('son.m4a', 'audio/mp4')]);
    const opens = Array.from(host.querySelectorAll('[data-comment-media-open]')).map((el) => el.getAttribute('data-comment-media-open'));
    expect(opens).toEqual(['a.png', 'b.png']);
    const second = host.querySelector<HTMLButtonElement>('[data-comment-media-open="b.png"]')!;
    expect(second.getAttribute('aria-label')).toBe('Ouvrir en plein écran');
    expect(second.querySelector('img')).not.toBeNull();
    act(() => {
      second.click();
    });
    await settle();
    expect(viewerLayer()?.getAttribute('data-viewer-attachment')).toBe('b.png');
  });

  test('hors d’une conversation, la tuile reçoit l’accent de la marque : son disque de lecture se peint (#21530)', () => {
    const host = mount([piece('v1', 'video/mp4')]);
    const play = host.querySelector<HTMLElement>('[data-video-control="play-pause"]')!;
    const scoped = play.closest<HTMLElement>('[data-comment-video]')!;
    expect(scoped.style.getPropertyValue('--accent')).toBe('var(--color-ios-brand)');
  });

  test('la vidéo est la tuile du fil : aucun lecteur natif, un seul contrôle mène au plein écran (#21530)', async () => {
    const host = mount([piece('clip.mp4', 'video/mp4')]);
    expect(host.querySelector('video')).not.toBeNull();
    expect(host.querySelector('video[controls]')).toBeNull();
    expect(host.querySelector('[data-video-control="play-pause"]')).not.toBeNull();
    const openers = Array.from(host.querySelectorAll('button')).filter((button) => button.getAttribute('aria-label') === 'Ouvrir en plein écran');
    expect(openers).toHaveLength(1);
    act(() => {
      openers[0]!.click();
    });
    await settle();
    expect(viewerLayer()?.getAttribute('data-viewer-attachment')).toBe('clip.mp4');
  });

  test('ouverte pendant la lecture, la visionneuse reprend à la position de la tuile (#21530)', async () => {
    const play = HTMLMediaElement.prototype.play;
    const pause = HTMLMediaElement.prototype.pause;
    HTMLMediaElement.prototype.play = function stubbedPlay(this: HTMLMediaElement) {
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function stubbedPause(this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'));
    };
    try {
      const host = mount([piece('clip.mp4', 'video/mp4')]);
      await act(async () => {
        host.querySelector<HTMLElement>('[data-video-control="play-pause"]')!.click();
        await Promise.resolve();
      });
      host.querySelector('video')!.currentTime = 4.2;
      act(() => {
        host.querySelector<HTMLElement>('[data-video-surface]')!.click();
      });
      for (let attempt = 0; attempt < 50 && document.querySelector('[role="dialog"] video') === null; attempt += 1) await settle();
      expect(document.querySelector<HTMLVideoElement>('[role="dialog"] video')?.currentTime).toBeCloseTo(4.2, 1);
    } finally {
      HTMLMediaElement.prototype.play = play;
      HTMLMediaElement.prototype.pause = pause;
    }
  });
});

describe('CommentMediaViewer — « Imager » compose la pièce et referme la couche (#13881)', () => {
  test('le rail offre Partager et Imager, une fois chacun, sans menu « … » ; Imager ouvre l’ATELIER DE CARTE avec CETTE pièce et ferme la visionneuse (#16393, #21530)', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const opened: PublicationImageRequest[] = [];
    let closed = 0;
    act(() => {
      root.render(
        <CommentMediaViewer
          media={[piece('a.png', 'image/png'), piece('clip.mp4', 'video/mp4')]}
          startIndex={1}
          commentId="c-9"
          authorUsername="alice"
          onClose={() => {
            closed += 1;
          }}
          open={(request) => {
            opened.push(request);
          }}
        />,
      );
    });
    await settle();
    expect(document.querySelector('[data-media-viewer] [data-viewer-top-bar] [data-viewer-menu-button]')).toBeNull();
    const keys = Array.from(document.querySelectorAll('[data-media-viewer] [data-viewer-rail] [data-viewer-action]')).map((el) => el.getAttribute('data-viewer-action'));
    expect(keys).toEqual(['share', 'imager']);
    act(() => {
      document.querySelector<HTMLElement>('[data-media-viewer] [data-viewer-action="imager"]')!.click();
    });
    for (let attempt = 0; attempt < 50 && opened.length === 0; attempt += 1) await settle();
    expect(closed).toBe(1);
    expect(opened.map((request) => request.key)).toEqual(['comment:c-9:clip.mp4']);
    expect(opened[0]?.scene).toBeNull();
    expect(opened[0]?.subject.reply).toMatchObject({ author: 'alice', handle: 'alice', text: '' });
    expect(opened[0]?.subject.media.map((item) => [item.id, item.card.kind])).toEqual([['clip.mp4', 'video']]);
  });
});
