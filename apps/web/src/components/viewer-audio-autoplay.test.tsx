import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { HttpTransport } from '@/lib/api/http';
import type { Attachment, Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { deviceAudioAutoplay } from '@/lib/view/audio-autoplay';
import { dropCarriedAudio } from '@/lib/view/audio-carry';
import { audioAutoplayScope } from '@/lib/view/use-audio-autoplay';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import MediaViewer from './media-viewer';
import ThreadMediaViewer from './thread-media-viewer';

/** #26782 — « LECTURE AUTOMATIQUE » : éteinte par défaut ; allumée, un vocal terminé passe au suivant et le lit. */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;
let played: string[] = [];
let nativePlay: HTMLMediaElement['play'];

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  nativePlay = HTMLMediaElement.prototype.play;
});
beforeEach(() => {
  played = [];
  HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    played.push(this.getAttribute('data-np-attachment') ?? '');
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  };
});
afterAll(async () => {
  await act(async () => {});
  HTMLMediaElement.prototype.play = nativePlay;
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  dropCarriedAudio();
  deviceAudioAutoplay().set(audioAutoplayScope(), false);
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 100 && !check(); tries += 1) await settle();
};

const voice = (id: string, partial: Partial<Attachment> = {}): Attachment =>
  ({
    ...attachmentDefaults,
    id,
    messageId: `m-${id}`,
    fileName: `${id}.m4a`,
    originalName: `${id}.m4a`,
    mimeType: 'audio/mp4',
    fileSize: 4096,
    fileUrl: `https://cdn.meeshy.me/${id}.m4a`,
    uploadedBy: 'u-amina',
    createdAt: '2026-12-27T09:00:00.000Z',
    duration: 12_000,
    ...partial,
  }) as Attachment;

function mount(node: ReactNode): void {
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(node));
}

const current = (): string | null | undefined => document.body.querySelector('[data-media-viewer]')?.getAttribute('data-viewer-attachment');
const page = (id: string): HTMLElement | null => document.body.querySelector<HTMLElement>(`[data-viewer-audio="${id}"]`);
const autoplay = (id: string): HTMLButtonElement | null | undefined => page(id)?.querySelector<HTMLButtonElement>('[role="switch"][data-viewer-audio-autoplay]');

async function open(items: readonly Attachment[], startsAloneAt?: (index: number) => boolean, startIndex = 0): Promise<void> {
  mount(
    <MediaViewer
      items={items}
      startIndex={startIndex}
      onClose={() => {}}
      languages={['fr']}
      fallbackLanguage="en"
      {...(startsAloneAt === undefined ? {} : { startsAloneAt })}
    />,
  );
  await until(() => page(items[startIndex]?.id ?? '') !== null && played.length > 0);
}

const finish = async (id: string): Promise<void> => {
  act(() => {
    page(id)?.querySelector('audio')?.dispatchEvent(new Event('ended'));
  });
  await settle();
};
const forward = async (): Promise<void> => {
  act(() => {
    document.body.querySelector('[data-media-viewer]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  await settle();
};

describe('MediaViewer — « Lecture automatique » du plein écran audio (#26782)', () => {
  test('l’interrupteur est nommé, à 44 px, éteint par défaut', async () => {
    await open([voice('a'), voice('b')]);
    expect(autoplay('a')?.textContent).toBe('Lecture automatique');
    expect(autoplay('a')?.getAttribute('aria-checked')).toBe('false');
    expect(autoplay('a')?.className).toContain('min-h-11');
  });

  test('un vocal seul n’en a pas : il n’aurait aucun effet', async () => {
    await open([voice('a')]);
    expect(autoplay('a')).toBeNull();
  });

  test('éteint : le vocal terminé s’arrête, la page reste', async () => {
    await open([voice('a'), voice('b')]);
    await finish('a');
    expect(current()).toBe('a');
    expect(played).toEqual(['a']);
  });

  test('allumé : le vocal terminé passe au suivant et le lit ; le dernier s’arrête', async () => {
    await open([voice('a'), voice('b')]);
    act(() => autoplay('a')?.click());
    expect(autoplay('a')?.getAttribute('aria-checked')).toBe('true');
    await finish('a');
    expect(current()).toBe('b');
    expect(played).toEqual(['a', 'b']);
    expect(autoplay('b')?.getAttribute('aria-checked')).toBe('true');
    await finish('b');
    expect(current()).toBe('b');
    expect(played).toEqual(['a', 'b']);
  });

  test('le choix se retient d’une ouverture à l’autre', async () => {
    await open([voice('a'), voice('b')]);
    act(() => autoplay('a')?.click());
    act(() => root.unmount());
    container.remove();
    await open([voice('a'), voice('b')]);
    expect(autoplay('a')?.getAttribute('aria-checked')).toBe('true');
  });

  test('un éphémère n’est jamais lancé seul : la suite le saute', async () => {
    deviceAudioAutoplay().set(audioAutoplayScope(), true);
    await open([voice('a'), voice('ephemere'), voice('b')], (index) => index !== 1);
    await finish('a');
    expect(current()).toBe('b');
    expect(played).toEqual(['a', 'b']);
  });

  test('une vue unique n’est jamais lancée seule, sans que l’hôte ait à le dire', async () => {
    deviceAudioAutoplay().set(audioAutoplayScope(), true);
    await open([voice('a'), voice('unique', { isViewOnce: true })]);
    await finish('a');
    expect(current()).toBe('a');
    expect(played).toEqual(['a']);
  });

  test('atteint d’un balayage, un éphémère attend « Lire » ; touché dans le fil, il joue', async () => {
    await open([voice('a'), voice('ephemere'), voice('b')], (index) => index !== 1);
    await forward();
    expect(current()).toBe('ephemere');
    expect(played).toEqual(['a']);
    await forward();
    expect(played).toEqual(['a', 'b']);
    act(() => root.unmount());
    container.remove();
    played = [];
    await open([voice('a'), voice('ephemere')], (index) => index !== 1, 1);
    expect(played).toEqual(['ephemere']);
  });

  test('Espace sur l’interrupteur l’actionne sans mettre le vocal en pause', async () => {
    await open([voice('a'), voice('b')]);
    let paused = 0;
    const audio = page('a')?.querySelector('audio');
    if (audio === null || audio === undefined) throw new Error('élément audio absent');
    audio.pause = () => {
      paused += 1;
    };
    act(() => {
      autoplay('a')?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(paused).toBe(0);
  });
});

describe('Dans le fil, le message décide de ce qui se lance seul (#26782)', () => {
  const inThread = async (message: Partial<Message>): Promise<void> => {
    const items = [voice('a'), voice('b')];
    const opened = {
      id: 'm-1',
      conversationId: 'c1',
      senderId: 'u-nour',
      content: '',
      originalLanguage: 'fr',
      messageType: 'audio',
      createdAt: new Date('2026-12-27T09:00:00.000Z'),
      translations: [],
      attachments: items,
      ...message,
    } as unknown as Message;
    const transport = (async () => ({ ok: false, status: 0, error: '' })) as unknown as HttpTransport;
    transport.request = (async () => ({ ok: false, status: 404, error: 'hors ligne' })) as HttpTransport['request'];
    const deps: ConversationsDeps = { source: 'gateway', transport };
    mount(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ThreadMediaViewer
          kind="audio"
          opened={opened}
          openedVisual={items}
          startIndex={0}
          viewerId="u-me"
          languages={['fr']}
          fallbackLanguage="fr"
          deps={deps}
          onClose={() => {}}
          onReplyToMedia={() => {}}
        />
      </QueryClientProvider>,
    );
    await until(() => page('a') !== null && played.length > 0);
    act(() => autoplay('a')?.click());
    await finish('a');
  };

  test('deux vocaux ordinaires s’enchaînent', async () => {
    await inThread({});
    expect(played).toEqual(['a', 'b']);
  });

  test('ceux d’un message éphémère, jamais', async () => {
    await inThread({ expiresAt: new Date('2027-01-03T09:00:00.000Z') } as Partial<Message>);
    expect(current()).toBe('a');
    expect(played).toEqual(['a']);
  });
});
