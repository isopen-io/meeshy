import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { closeConversationPreview, openConversationPreview } from '@/lib/notifications/conversation-preview';
import { navigate } from '@/lib/router';
import {
  audioCarryStore,
  carryAudio,
  concealsMiniPlayer,
  dropCarriedAudio,
  frontConversationId,
  publishCarriedPlayback,
  type CarriedAudio,
} from '@/lib/view/audio-carry';
import type { MediaCarrier } from '@/lib/view/media';
import { pendingAudioFullscreen, requestAudioFullscreen } from '@/lib/view/audio-fullscreen-request';
import { createMediaCoordinator } from '@/lib/view/media-coordinator';
import { NO_MEDIA_OFFERS } from '@/lib/view/viewer-page-offers';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Attachments } from './attachment-blocks';
import MediaViewer from './media-viewer';
import MiniAudioPlayerHost, { MiniAudioPlayer } from './mini-audio-player';

/**
 * #9279 — LE MINI-LECTEUR REJOINT iOS (`MiniAudioPlayerBar`) : le toucher
 * ouvre la conversation du vocal, où il s’efface et où
 * la bulle reprend la main, sans jamais doubler le son.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;
type Calls = { play: number; pause: number };
let calls: Calls;
let restore: () => void;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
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
  restore();
  dropCarriedAudio();
  closeConversationPreview();
});

function stubMediaPrototype(): void {
  const proto = HTMLMediaElement.prototype;
  const original = { play: proto.play, pause: proto.pause };
  calls = { play: 0, pause: 0 };
  proto.play = function play(this: HTMLMediaElement) {
    calls.play += 1;
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
  proto.pause = function pause(this: HTMLMediaElement) {
    calls.pause += 1;
    this.dispatchEvent(new Event('pause'));
  };
  restore = () => {
    proto.play = original.play;
    proto.pause = original.pause;
  };
}

const voice: Attachment = {
  ...attachmentDefaults,
  id: 'a-voice',
  messageId: 'm-voice',
  fileName: 'note.wav',
  originalName: 'note.wav',
  mimeType: 'audio/wav',
  fileUrl: 'https://cdn.meeshy.me/original.wav',
  uploadedBy: 'u-kwame',
  createdAt: '2026-10-04T09:00:00.000Z',
  duration: 8_000,
} as Attachment;

const carrier: MediaCarrier = { caption: null, sender: { displayName: 'Kwame Mensah', avatarUrl: null }, sentAt: '2026-10-04T09:00:00.000Z' };

const carried = (partial: Partial<CarriedAudio> = {}): CarriedAudio => ({
  attachment: voice,
  trackUrl: 'https://cdn.meeshy.me/original.wav',
  trackLanguage: 'fr',
  positionMs: 3_500,
  rate: 1,
  title: 'Kwame Mensah',
  conversationId: 'c-medias',
  messageId: 'm-voice',
  ...partial,
});

function mount(node: Parameters<Root['render']>[0]): void {
  stubMediaPrototype();
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
}

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 100 && !check(); tries += 1) await settle();
};

const bar = (): HTMLElement | null => container.querySelector<HTMLElement>('[data-mini-audio-player]');
const viewerTrack = (): HTMLAudioElement | null => document.body.querySelector<HTMLAudioElement>('[data-media-viewer] [data-viewer-audio="a-voice"] audio');

describe('Le toucher ouvre la conversation du vocal, comme iOS (#9279)', () => {
  test('l’hôte ouvre la conversation du vocal ; la lecture continue, et le lecteur s’y efface', async () => {
    // `navigate(…, true)` — jamais `window.history.replaceState` à la main :
    // le routeur garde l'URL courante dans un cache de module
    // (`currentLocation`, `src/lib/router.tsx`), que seul `navigate()` tient
    // synchronisé avec le DOM. Un appel brut désynchronise ce cache d'une
    // exécution de test à l'autre dans le MÊME process `bun test` (#9306) :
    // le clic suivant appelle `navigate('/c/c-medias')`, dont le `notify()`
    // compare au cache PÉRIMÉ et, par coïncidence de chemin avec un fichier
    // de test antérieur, avale la notification sans jamais prévenir les
    // abonnés.
    act(() => navigate('/', true));
    mount(<MiniAudioPlayerHost />);
    act(() => carryAudio(carried()));
    await act(async () => {});

    const open = container.querySelector<HTMLButtonElement>('[data-mini-audio-open]');
    expect(open?.className).toContain('active:opacity-70');
    expect(open?.className).toContain('focus-visible:outline-2');
    expect(open?.getAttribute('aria-label')).toBe('Kwame Mensah — Ouvrir la conversation');
    /* Le coordinateur partagé a pu mettre en pause, au montage, un lecteur laissé par un fichier précédent : seul compte ce que l'ouverture ajoute. */
    const pausesBeforeOpen = calls.pause;
    act(() => open?.click());

    expect(`${window.location.pathname}${window.location.search}`).toBe('/c/c-medias?message=m-voice');
    expect(calls.pause).toBe(pausesBeforeOpen);
    expect(audioCarryStore.getState().carried?.attachment.id).toBe('a-voice');
    expect(bar()?.getAttribute('data-mini-audio-status')).toBe('playing');
  });

  test('sans message connu, la conversation s’ouvre à sa position normale (#9294)', async () => {
    act(() => navigate('/', true));
    mount(<MiniAudioPlayerHost />);
    act(() => carryAudio(carried({ messageId: null })));
    await act(async () => {});

    act(() => container.querySelector<HTMLButtonElement>('[data-mini-audio-open]')?.click());

    expect(`${window.location.pathname}${window.location.search}`).toBe('/c/c-medias');
  });

  test('hors conversation, le corps n’est pas un bouton : rien à ouvrir', async () => {
    mount(<MiniAudioPlayerHost />);
    act(() => carryAudio(carried({ conversationId: null })));
    await act(async () => {});

    expect(bar()).not.toBeNull();
    expect(container.querySelector('[data-mini-audio-open]')).toBeNull();
  });

  test('lecture/pause et fermer n’ouvrent rien', async () => {
    let opened = 0;
    mount(
      <MiniAudioPlayer
        carried={carried()}
        onClose={() => {}}
        onOpen={() => {
          opened += 1;
        }}
        coordinator={createMediaCoordinator()}
      />,
    );
    await act(async () => {});

    act(() => container.querySelector<HTMLButtonElement>('[data-mini-audio-toggle]')?.click());
    act(() => container.querySelector<HTMLButtonElement>('[data-mini-audio-close]')?.click());

    expect(opened).toBe(0);
  });

  test('une lecture vivante passe à la seconde près, même sous la première seconde', async () => {
    mount(<MiniAudioPlayer carried={carried({ positionMs: 600 })} onClose={() => {}} coordinator={createMediaCoordinator()} />);
    await act(async () => {});

    expect(container.querySelector<HTMLAudioElement>('audio')?.currentTime).toBe(0.6);
  });
});

describe('L’aplat indigo porte l’encre blanche d’iOS dans les deux schémas (#9294)', () => {
  test('texte et progression en `--ios-on-brand`, constant — jamais l’encre « sur marque » que le sombre assombrit', async () => {
    mount(<MiniAudioPlayer carried={carried()} onClose={() => {}} coordinator={createMediaCoordinator()} />);
    await act(async () => {});

    expect(bar()?.style.color).toBe('var(--ios-on-brand)');
    expect(bar()?.querySelector<HTMLElement>('[data-kit-play-ring]')?.style.getPropertyValue('--kit-play-ring-tint')).toBe('var(--ios-on-brand)');
  });
});

describe('Dans la conversation du vocal, le mini-lecteur s’efface (#9279)', () => {
  test('la loi : effacé dans SA conversation, visible ailleurs et hors conversation', () => {
    expect(concealsMiniPlayer({ carried: carried(), openConversationId: 'c-medias' })).toBe(true);
    expect(concealsMiniPlayer({ carried: carried(), openConversationId: 'c-kwame' })).toBe(false);
    expect(concealsMiniPlayer({ carried: carried(), openConversationId: null })).toBe(false);
    expect(concealsMiniPlayer({ carried: carried({ conversationId: null }), openConversationId: 'c-medias' })).toBe(false);
  });

  test('dans l’aperçu tiré de la bannière, la conversation du vocal l’efface aussi (#9294)', async () => {
    act(() => navigate('/', true));
    mount(<MiniAudioPlayerHost />);
    act(() => carryAudio(carried()));
    await act(async () => {});
    expect(container.querySelector('[data-mini-audio-concealed]')).toBeNull();

    act(() => openConversationPreview('c-medias'));
    expect(container.querySelector<HTMLElement>('[data-mini-audio-concealed]')?.hidden).toBe(true);
    expect(bar()?.getAttribute('data-mini-audio-status')).toBe('playing');

    act(() => openConversationPreview('c-kwame'));
    expect(container.querySelector('[data-mini-audio-concealed]')).toBeNull();

    act(() => closeConversationPreview());
    expect(container.querySelector('[data-mini-audio-concealed]')).toBeNull();
  });

  test('la conversation au premier plan est l’aperçu quand il est ouvert, le fil sinon (#9294)', () => {
    expect(frontConversationId({ previewConversationId: 'c-medias', routeConversationId: 'c-kwame' })).toBe('c-medias');
    expect(frontConversationId({ previewConversationId: null, routeConversationId: 'c-kwame' })).toBe('c-kwame');
    expect(frontConversationId({ previewConversationId: null, routeConversationId: null })).toBeNull();
  });

  test('effacé, il ne montre rien mais la lecture continue', async () => {
    mount(<MiniAudioPlayer carried={carried()} concealed onClose={() => {}} coordinator={createMediaCoordinator()} />);
    await act(async () => {});

    const holder = container.querySelector<HTMLElement>('[data-mini-audio-concealed]');
    expect(holder?.hidden).toBe(true);
    expect(calls.play).toBe(1);
    expect(calls.pause).toBe(0);
    expect(bar()?.getAttribute('data-mini-audio-status')).toBe('playing');
  });

  test('il publie sa lecture, que sa télécommande commande, et la retire en partant', async () => {
    mount(<MiniAudioPlayer carried={carried()} onClose={() => {}} coordinator={createMediaCoordinator()} />);
    await act(async () => {});

    const live = audioCarryStore.getState().live;
    expect(live?.attachmentId).toBe('a-voice');
    expect(live?.status).toBe('playing');
    act(() => live?.toggle());
    expect(calls.pause).toBe(1);
    expect(audioCarryStore.getState().live?.status).toBe('paused');

    act(() => root.render(null));
    expect(audioCarryStore.getState().live).toBeNull();
  });
});

describe('La bulle du vocal reprend la main (#9279)', () => {
  const bubbleToggle = (): HTMLButtonElement | null => container.querySelector<HTMLButtonElement>('[data-attachment="a-voice"] [data-voice-play]');

  test('la bulle reflète la lecture du mini-lecteur et la commande, sans ouvrir un second son', async () => {
    mount(<Attachments attachments={[voice]} languages={['fr']} fallbackLanguage="fr" mediaFrame="box" />);
    expect(bubbleToggle()?.getAttribute('aria-label')).toBe('Lire l’audio');

    let toggled = 0;
    act(() =>
      publishCarriedPlayback({
        attachmentId: 'a-voice',
        status: 'playing',
        progress: 0.5,
        position: 4,
        duration: 8,
        rate: 1,
        element: null,
        toggle: () => {
          toggled += 1;
        },
        seek: () => {},
        setRate: () => {},
      }),
    );

    expect(bubbleToggle()?.getAttribute('aria-label')).toBe('Mettre en pause');
    act(() => bubbleToggle()?.click());
    expect(toggled).toBe(1);
    expect(calls.play).toBe(0);

    act(() => dropCarriedAudio());
    expect(bubbleToggle()?.getAttribute('aria-label')).toBe('Lire l’audio');
  });

  test('une autre bulle garde sa propre lecture', async () => {
    mount(<Attachments attachments={[voice]} languages={['fr']} fallbackLanguage="fr" mediaFrame="box" />);
    act(() =>
      publishCarriedPlayback({
        attachmentId: 'a-other',
        status: 'playing',
        progress: 0.5,
        position: 4,
        duration: 8,
        rate: 1,
        element: null,
        toggle: () => {},
        seek: () => {},
        setRate: () => {},
      }),
    );

    expect(bubbleToggle()?.getAttribute('aria-label')).toBe('Lire l’audio');
  });
});

describe('La reprise emporte sa conversation (#9279)', () => {
  test('fermer la visionneuse pendant la lecture confie la conversation de la page', async () => {
    mount(
      <MediaViewer
        items={[voice]}
        startIndex={0}
        onClose={() => act(() => root.render(null))}
        languages={['fr']}
        fallbackLanguage="fr"
        carrier={carrier}
        actionsAt={() => ({ attachment: voice, messageId: 'm-voice', conversationId: 'c-medias', offers: NO_MEDIA_OFFERS })}
      />,
    );
    await until(() => viewerTrack() !== null);
    act(() => {
      viewerTrack()?.dispatchEvent(new Event('play'));
    });
    act(() => {
      document.body.querySelector('[data-media-viewer]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await until(() => audioCarryStore.getState().carried !== null);

    expect(audioCarryStore.getState().carried?.conversationId).toBe('c-medias');
    expect(audioCarryStore.getState().carried?.messageId).toBe('m-voice');
    expect(audioCarryStore.getState().carried?.title).toBe('Kwame Mensah');
  });
});

describe('Le mini-lecteur porte l’anneau, et son pourcentage rouvre le plein écran (#21529)', () => {
  test('le bouton lecture est dans l’anneau, l’avancement ne se dit qu’une fois, le temps écoulé seul', async () => {
    mount(<MiniAudioPlayer carried={carried()} onClose={() => {}} coordinator={createMediaCoordinator()} />);
    await act(async () => {});

    const ring = container.querySelector('[data-mini-audio-player] [data-kit-play-ring]');
    expect(ring?.querySelector('button[data-mini-audio-toggle]')).not.toBeNull();
    expect(ring?.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(container.querySelector('[data-mini-audio-rule]')).toBeNull();
    expect(container.querySelector('[data-mini-audio-time]')?.textContent).not.toContain('/');
    expect(container.querySelector('[data-mini-audio-close]')?.className).toContain('btn-press');
  });

  test('hors conversation, le pourcentage est un texte : rien à rouvrir', async () => {
    mount(<MiniAudioPlayerHost />);
    act(() => carryAudio(carried({ conversationId: null })));
    await act(async () => {});

    expect(container.querySelector('[data-mini-audio-player] [data-kit-play-ring-percent]')?.tagName).toBe('SPAN');
  });

  test('toucher le pourcentage ouvre la conversation sur le vocal et y demande son plein écran', async () => {
    act(() => navigate('/', true));
    mount(<MiniAudioPlayerHost />);
    act(() => carryAudio(carried()));
    await act(async () => {});

    const expand = container.querySelector<HTMLButtonElement>('button[data-mini-audio-expand]');
    expect(expand?.getAttribute('aria-label')).toContain('Ouvrir en plein écran');
    act(() => expand?.click());

    expect(`${window.location.pathname}${window.location.search}`).toBe('/c/c-medias?message=m-voice');
    expect(pendingAudioFullscreen()).toBe('a-voice');
    act(() => requestAudioFullscreen(null));
  });

  test('la bulle du vocal demandé ouvre son plein écran, une fois', async () => {
    act(() => requestAudioFullscreen('a-voice'));
    mount(<Attachments attachments={[voice]} languages={['fr']} fallbackLanguage="fr" mediaFrame="box" />);
    await until(() => document.body.querySelector('[data-media-viewer]') !== null);

    expect(document.body.querySelector('[data-media-viewer] [data-viewer-audio="a-voice"]')).not.toBeNull();
    expect(pendingAudioFullscreen()).toBeNull();
  });
});
