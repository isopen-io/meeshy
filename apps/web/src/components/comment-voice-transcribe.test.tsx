import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { FeedMedia } from '@/lib/api/feed-pages';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { mediaCoordinator } from '@/lib/view/media-coordinator';

import { CommentMedia } from './comment-media';

/**
 * #24200 — le vocal d'un commentaire sans transcription offre « Transcrire »
 * (la zone du vocal d'un message), et il joue PAR-DESSUS la vidéo du post ou
 * du réel, qui reprend quand il se tait.
 */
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

const vocal = (extra: Partial<FeedMedia> = {}): FeedMedia => ({ id: 'v-1', mimeType: 'audio/mp4', fileUrl: 'https://cdn.meeshy.me/v-1.m4a', duration: 4_000, ...extra });

type Transcribe = () => Promise<boolean>;

const render = (media: FeedMedia, onTranscribeVoice?: Transcribe): void => {
  act(() => {
    root.render(<CommentMedia media={[media]} commentId="c-1" {...(onTranscribeVoice === undefined ? {} : { onTranscribeVoice })} />);
  });
};

const mount = (media: FeedMedia, onTranscribeVoice?: Transcribe): HTMLDivElement => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  render(media, onTranscribeVoice);
  return container;
};

const zone = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[data-voice-transcribe]');

describe('« Transcrire » sous le vocal d’un commentaire (#24200)', () => {
  test('un vocal sans transcription offre « Transcrire », et le toucher demande la transcription', async () => {
    let asked = 0;
    const host = mount(vocal(), async () => {
      asked += 1;
      return true;
    });
    expect(zone(host)?.textContent).toBe('Transcrire');

    await act(async () => {
      zone(host)!.click();
      await Promise.resolve();
    });

    expect(asked).toBe(1);
    expect(zone(host)?.textContent).toBe('Transcription en cours…');
    expect(zone(host)?.disabled).toBe(true);
  });

  test('la transcription arrivée par le temps réel remplace la zone', async () => {
    const host = mount(vocal(), async () => true);
    await act(async () => {
      zone(host)!.click();
      await Promise.resolve();
    });

    render(vocal({ transcription: { text: 'Salut tout le monde', language: 'fr', segments: [] } as unknown as FeedMedia['transcription'] }));

    expect(zone(host)).toBeNull();
    expect(host.querySelector('[data-comment-transcript]')?.textContent).toContain('Salut tout le monde');
  });

  test('un refus le dit, et « Transcrire » se refait', async () => {
    const host = mount(vocal(), async () => false);
    await act(async () => {
      zone(host)!.click();
      await Promise.resolve();
    });

    expect(zone(host)?.textContent).toBe('Transcrire');
    expect(zone(host)?.disabled).toBe(false);
    expect(host.querySelector('[data-voice-transcribe-notice]')?.textContent).toBe('Transcription impossible');
  });

  test('sans hôte pour transcrire (visiteur), aucune zone', () => {
    const host = mount(vocal());
    expect(zone(host)).toBeNull();
  });

  test('un vocal déjà transcrit n’offre rien', () => {
    const host = mount(vocal({ transcription: { text: 'Bonjour', language: 'fr', segments: [] } as unknown as FeedMedia['transcription'] }), async () => true);
    expect(zone(host)).toBeNull();
  });
});

describe('le vocal joue par-dessus la vidéo qu’il recouvre (#24200)', () => {
  test('la vidéo du post se met en pause, puis reprend quand le vocal se termine', () => {
    let paused = 0;
    let resumed = 0;
    mediaCoordinator.claim(`video-du-post:${Math.random()}`, () => void (paused += 1), () => void (resumed += 1));
    const host = mount(vocal());
    const audio = host.querySelector('audio')!;

    audio.dispatchEvent(new Event('play'));
    expect({ paused, resumed }).toEqual({ paused: 1, resumed: 0 });

    audio.dispatchEvent(new Event('ended'));
    expect({ paused, resumed }).toEqual({ paused: 1, resumed: 1 });
  });
});
