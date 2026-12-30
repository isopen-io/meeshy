import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { attachmentDefaults, message } from '@/lib/api/fixtures-base';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { messagesQueryKey } from '@/lib/api/messages';
import { applyMessageAttachmentUpdated } from '@/lib/api/realtime-apply';
import { applyTranscriptionReady } from '@/lib/api/realtime-transcription-ready';
import type { Attachment, Message } from '@/lib/api/types';
import { threadPages } from '@/test-support/thread-cache';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { audioCarryStore, dropCarriedAudio } from '@/lib/view/audio-carry';
import type { MediaCarrier } from '@/lib/view/media';
import { NO_MEDIA_OFFERS } from '@/lib/view/viewer-page-offers';
import { viewerLeaves } from '@/test-support/viewer-leave';
import { WithTranslation, translationHostOf, type TranslationGesture } from '@/test-support/message-translation';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import MediaViewer from './media-viewer';
import ThreadMediaViewer from './thread-media-viewer';
import { ViewerMessageTranslation } from './viewer-message-translation';

/**
 * #9256 — LE LECTEUR AUDIO PLEIN ÉCRAN REJOINT iOS (`AudioFullscreenView`) :
 * « Transcrire » quand la pièce n'a pas de transcription, la marque de traduction
 * du fil, et fermer pendant la lecture confie le vocal au mini-lecteur.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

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
  dropCarriedAudio();
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 100 && !check(); tries += 1) await settle();
};

const bare = (partial: Partial<Attachment> = {}): Attachment =>
  ({
    ...attachmentDefaults,
    id: 'a-bare',
    messageId: 'm-bare',
    fileName: 'note.wav',
    originalName: 'note.wav',
    mimeType: 'audio/wav',
    fileSize: 4096,
    fileUrl: 'https://cdn.meeshy.me/note-fr.wav',
    uploadedBy: 'u-kwame',
    createdAt: '2026-10-04T09:00:00.000Z',
    duration: 8_000,
    ...partial,
  }) as Attachment;

const transcription = { type: 'audio', transcribedText: 'On se retrouve demain à neuf heures.', language: 'fr', confidence: 0.9, source: 'whisper' } as const;
const english = { type: 'audio', transcription: 'See you tomorrow at nine.', url: 'https://cdn.meeshy.me/note-en.wav', createdAt: '2026-10-04T09:01:00.000Z' } as const;

const gateway = (answer: (request: HttpRequest) => ApiResult<unknown>) => {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async (request: HttpRequest) => {
      calls.push(request);
      return answer(request);
    },
  } as unknown as HttpTransport;
  const deps: ConversationsDeps = { source: 'gateway', transport };
  return { calls, deps };
};

const carrier: MediaCarrier = { caption: null, sender: { displayName: 'Kwame Mensah', avatarUrl: null }, sentAt: '2026-10-04T09:00:00.000Z' };

type HostHandle = { setItems: (items: readonly Attachment[]) => void; close: () => void };

/** L'hôte du fil : il tient la liste (que le temps réel enrichit) et ferme le lecteur comme `Attachments`. */
function mount({ items, deps, languages = ['fr'], transcribe }: { readonly items: readonly Attachment[]; readonly deps?: ConversationsDeps; readonly languages?: readonly string[]; readonly transcribe?: boolean }): HostHandle {
  const handle: HostHandle = { setItems: () => {}, close: () => {} };
  function Host() {
    const [current, setCurrent] = useState(items);
    const [open, setOpen] = useState(true);
    handle.setItems = setCurrent;
    handle.close = () => setOpen(false);
    return open ? (
      <MediaViewer
        items={current}
        startIndex={0}
        onClose={() => setOpen(false)}
        languages={languages}
        fallbackLanguage="fr"
        carrier={carrier}
        {...(transcribe === undefined ? {} : { actionsAt: (i: number) => ({ attachment: current[i] as Attachment, messageId: 'm1', conversationId: 'c1', offers: NO_MEDIA_OFFERS, transcribe }) })}
        {...(deps !== undefined ? { deps } : {})}
      />
    ) : null;
  }
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<Host />));
  return handle;
}

const page = (id = 'a-bare'): HTMLElement | null => document.body.querySelector<HTMLElement>(`[data-viewer-audio="${id}"]`);
const transcribeButton = (): HTMLButtonElement | null => page()?.querySelector<HTMLButtonElement>('[data-viewer-audio-transcribe]') ?? null;
const transcript = (): HTMLElement | null => page()?.querySelector<HTMLElement>('[data-viewer-audio-transcript]') ?? null;
const track = (id = 'a-bare'): HTMLAudioElement | null => page(id)?.querySelector<HTMLAudioElement>('audio[data-viewer-audio-track]') ?? null;

describe('Transcrire à la demande (#9256)', () => {
  test('« Transcrire » est absent quand le serveur ne lit pas le vocal (#10700)', async () => {
    mount({ items: [bare()], transcribe: false });
    await until(() => page() !== null);

    expect(page()?.querySelector('[data-viewer-audio-transcript-empty]')).not.toBeNull();
    expect(transcribeButton()).toBeNull();
  });

  test('une pièce sans transcription offre « Transcrire » sous « Aucune transcription »', async () => {
    mount({ items: [bare()] });
    await until(() => page() !== null);

    expect(page()?.querySelector('[data-viewer-audio-transcript-empty]')?.textContent).toContain('Aucune transcription');
    expect(transcribeButton()?.textContent).toContain('Transcrire');
  });

  test('une transcription déjà faite côté serveur s’affiche aussitôt, servie au Prisme', async () => {
    const { calls, deps } = gateway(() => ({ ok: true, data: { status: 'completed', transcription: { text: transcription.transcribedText, language: 'fr', confidence: 0.9, source: 'whisper' } } }));
    mount({ items: [bare()], deps });
    await until(() => transcribeButton() !== null);

    transcribeButton()?.focus();
    act(() => transcribeButton()?.click());
    await until(() => transcript() !== null);

    expect(calls.map((call) => call.path)).toContain('/api/v1/attachments/a-bare/transcribe');
    expect(transcript()?.textContent).toBe(transcription.transcribedText);
    expect(transcript()?.getAttribute('lang')).toBe('fr');
    expect(transcribeButton()).toBeNull();
    expect(document.activeElement?.hasAttribute('data-viewer-audio-play')).toBe(true);
  });

  test('un travail mis en file dit qu’il est en cours, et le résultat du temps réel le remplace', async () => {
    const { deps } = gateway(() => ({ ok: true, data: { status: 'processing', transcription: null } }));
    const host = mount({ items: [bare()], deps });
    await until(() => transcribeButton() !== null);

    act(() => transcribeButton()?.click());
    await until(() => transcribeButton()?.getAttribute('aria-busy') === 'true');
    expect(transcribeButton()?.textContent).toContain('Transcription en cours');
    expect(transcribeButton()?.disabled).toBe(true);

    act(() => host.setItems([bare({ transcription })]));
    await until(() => transcript() !== null);
    expect(transcript()?.textContent).toBe(transcription.transcribedText);
  });

  test('un refus le dit, et « Transcrire » reste disponible', async () => {
    const { deps } = gateway(() => ({ ok: false, status: 403, error: 'AUDIO_TRANSCRIPTION_NOT_ENABLED' }));
    mount({ items: [bare()], deps });
    await until(() => transcribeButton() !== null);

    act(() => transcribeButton()?.click());
    await until(() => page()?.querySelector('[data-viewer-audio-notice]') !== null);

    expect(page()?.querySelector('[data-viewer-audio-notice]')?.textContent).toBe('Transcription impossible');
    expect(transcribeButton()?.disabled).toBe(false);
  });
});

describe('La traduction d’un vocal suit le geste du fil (#26318)', () => {
  const mark = (): HTMLButtonElement | null => page()?.querySelector<HTMLButtonElement>('[data-viewer-audio-translation] button') ?? null;
  const wordsEn = { ...transcription, language: 'en', transcribedText: 'See you tomorrow at nine.' } as const;
  const french = { ...english, transcription: 'À demain neuf heures.', url: 'https://cdn.meeshy.me/note-fr2.wav' } as const;
  const voiced = message({ id: 'm-bare', senderId: 'u-kwame', createdAt: new Date('2026-10-04T09:00:00.000Z'), translations: [], originalLanguage: 'en', content: '', messageType: 'audio', attachments: [bare({ transcription: wordsEn, translations: { fr: french } })] });

  const mountInThread = ({ spoken = voiced, journal = [] as TranslationGesture[] } = {}) => {
    const handle: { choose: (code: string) => void } = { choose: () => {} };
    function Host() {
      const [chosen, setChosen] = useState<string | undefined>(undefined);
      handle.choose = setChosen;
      return (
        <WithTranslation host={translationHostOf(journal)}>
          <MediaViewer
            items={spoken.attachments ?? []}
            startIndex={0}
            onClose={() => {}}
            languages={[]}
            fallbackLanguage="en"
            carrier={carrier}
            displayLanguageAt={() => chosen}
            audioTranslationAt={() => <ViewerMessageTranslation message={spoken} languages={[]} />}
          />
        </WithTranslation>
      );
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<Host />));
    return handle;
  };

  test('la marque prend l’encre du fond noir, quel que soit le thème de l’app', async () => {
    mountInThread();
    await settle();
    expect(page()?.querySelector('[data-viewer-audio-translation] .kit-translation')?.classList.contains('translation-on-brand')).toBe(true);
  });

  test('la page montre l’original, et la marque du fil demande la langue de l’interface', async () => {
    const journal: TranslationGesture[] = [];
    mountInThread({ journal });
    await until(() => mark() !== null);

    expect(track()?.getAttribute('data-viewer-audio-track')).toBe('en');
    expect(transcript()?.textContent).toBe('See you tomorrow at nine.');
    act(() => mark()?.click());

    expect(journal).toEqual([['show', 'm-bare', 'fr', undefined]]);
  });

  test('la version choisie devient la piste ET le texte, dans la même langue', async () => {
    const thread = mountInThread();
    await until(() => track() !== null);

    act(() => thread.choose('fr'));
    await until(() => track()?.getAttribute('data-viewer-audio-track') === 'fr');

    expect(transcript()?.textContent).toBe('À demain neuf heures.');
    expect(transcript()?.getAttribute('lang')).toBe('fr');
  });

  test('un vocal à vue unique n’offre aucun geste de traduction', async () => {
    mountInThread({ spoken: { ...voiced, isViewOnce: true } });
    await until(() => track() !== null);

    expect(mark()).toBeNull();
  });
});

describe('Hors du fil, on choisit parmi les versions déjà là (#9256)', () => {
  test('changer de version PENDANT la lecture joue la nouvelle piste, jamais ne la met en pause', async () => {
    const proto = HTMLMediaElement.prototype;
    const original = { play: proto.play, pause: proto.pause };
    const played: string[] = [];
    proto.play = function play(this: HTMLMediaElement) {
      played.push(this.getAttribute('data-viewer-audio-track') ?? '');
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    };
    proto.pause = function pause(this: HTMLMediaElement) {
      this.dispatchEvent(new Event('pause'));
    };
    try {
      mount({ items: [bare({ transcription, translations: { en: english } })], languages: ['fr'] });
      await until(() => page()?.getAttribute('data-viewer-audio-status') === 'playing');

      act(() => page()?.querySelector<HTMLButtonElement>('[data-viewer-audio-language="en"]')?.click());
      await until(() => played.includes('en'));

      expect(played).toContain('en');
      expect(page()?.getAttribute('data-viewer-audio-status')).toBe('playing');
    } finally {
      proto.play = original.play;
      proto.pause = original.pause;
    }
  });
});

describe('Fermer pendant la lecture confie le vocal au mini-lecteur (#9256)', () => {
  const voiced = (): Attachment => bare({ transcription, translations: { en: english } });

  test('le vocal qui jouait part au mini-lecteur : même piste, même seconde, même vitesse, et son auteur', async () => {
    mount({ items: [voiced()], languages: ['en', 'fr'] });
    await until(() => track() !== null);
    const element = track();
    if (element !== null) {
      element.currentTime = 4.2;
      element.playbackRate = 1.5;
    }
    act(() => {
      element?.dispatchEvent(new Event('play'));
    });

    act(() => {
      document.body.querySelector('[data-media-viewer]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await until(() => audioCarryStore.getState().carried !== null);

    const carried = audioCarryStore.getState().carried;
    expect(carried?.attachment.id).toBe('a-bare');
    expect(carried?.trackLanguage).toBe('en');
    expect(carried?.trackUrl).toBe('https://cdn.meeshy.me/note-en.wav');
    expect(carried?.positionMs).toBe(4_200);
    expect(carried?.rate).toBe(1.5);
    expect(carried?.title).toBe('Kwame Mensah');
  });

  test('un vocal quitté pour une autre page n’est jamais repris à la fermeture', async () => {
    const picture = bare({ id: 'a-picture', mimeType: 'image/png', fileUrl: 'https://cdn.meeshy.me/p.png' });
    mount({ items: [voiced(), picture] });
    await until(() => track() !== null);
    act(() => {
      track()?.dispatchEvent(new Event('play'));
    });

    const dialog = (): HTMLElement | null => document.body.querySelector<HTMLElement>('[data-media-viewer]');
    act(() => {
      dialog()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await until(() => dialog()?.getAttribute('data-viewer-attachment') === 'a-picture');
    act(() => {
      dialog()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await viewerLeaves();
    await settle();

    expect(dialog()).toBeNull();
    expect(audioCarryStore.getState().carried).toBeNull();
  });

  test('un vocal en pause se ferme avec le lecteur : rien n’est confié', async () => {
    mount({ items: [voiced()] });
    await until(() => track() !== null);
    act(() => {
      track()?.dispatchEvent(new Event('play'));
    });
    act(() => {
      track()?.dispatchEvent(new Event('pause'));
    });

    act(() => {
      document.body.querySelector('[data-media-viewer]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await viewerLeaves();
    await settle();

    expect(page()).toBeNull();
    expect(audioCarryStore.getState().carried).toBeNull();
  });
});

/**
 * #9280 — LA PAGE BALAYÉE. La visionneuse conversation-entière sert ses
 * pages depuis l'index des médias ; une page à distance > 1 est démontée
 * (`media-viewer.tsx:740`), et `useAudioOnDemand` est local à un montage.
 * La demande part sur la page active, le résultat arrive pendant le
 * démontage : au retour, il doit être là, sans nouvelle demande.
 */
describe('#9280 — une page balayée relit le résultat arrivé pendant son démontage', () => {
  const voiceAt = (n: number, partial: Partial<Attachment> = {}): Attachment =>
    bare({
      id: `a${n}`,
      messageId: `m${n}`,
      fileName: `voice${n}.wav`,
      originalName: `voice${n}.wav`,
      fileUrl: `https://cdn.meeshy.me/voice${n}.wav`,
      ...partial,
    });

  const spokenAt = (n: number, attachment: Attachment): Message =>
    message({
      id: `m${n}`,
      conversationId: 'c1',
      senderId: 'u-kwame',
      createdAt: new Date(`2026-10-04T09:${String(n * 10).padStart(2, '0')}:00.000Z`),
      translations: [],
      originalLanguage: 'en',
      content: '',
      messageType: 'audio',
      attachments: [attachment],
    });

  const dialog = (): HTMLElement | null => document.body.querySelector<HTMLElement>('[data-media-viewer]');
  const press = (key: 'ArrowLeft' | 'ArrowRight'): void => {
    act(() => {
      dialog()?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
  };
  const atPage = async (id: string): Promise<void> => {
    await until(() => dialog()?.getAttribute('data-viewer-attachment') === id);
  };

  const mountSwiped = (messages: readonly Message[]) => {
    const { calls, deps } = gateway((request) => {
      if (request.path.includes('view=media')) return { ok: true, data: [...messages], cursorPagination: { hasMore: false, nextCursor: null, limit: 30 } };
      if (request.path.includes('/transcribe')) return { ok: true, data: { status: 'processing', transcription: null } };
      return { ok: false, status: 404, error: 'inconnu' };
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(messagesQueryKey('c1'), threadPages(messages));
    const opened = messages[2]!;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <ThreadMediaViewer
            kind="audio"
            opened={opened}
            openedVisual={opened.attachments as readonly Attachment[]}
            startIndex={0}
            viewerId="u-viewer"
            onReplyToMedia={() => {}}
            onClose={() => {}}
            languages={['fr']}
            fallbackLanguage="en"
            deps={deps}
          />
        </QueryClientProvider>,
      );
    });
    return { client, calls };
  };

  test('la transcription demandée sur une page balayée est là au retour, sans nouvelle demande', async () => {
    const messages = [1, 2, 3, 4].map((n) => spokenAt(n, voiceAt(n)));
    const { client, calls } = mountSwiped(messages);
    await atPage('a3');
    await until(() => page('a1') !== null);

    press('ArrowLeft');
    await atPage('a1');
    await until(() => page('a1')?.querySelector<HTMLButtonElement>('[data-viewer-audio-transcribe]') !== null);
    act(() => page('a1')?.querySelector<HTMLButtonElement>('[data-viewer-audio-transcribe]')?.click());
    await until(() => page('a1')?.querySelector<HTMLButtonElement>('[data-viewer-audio-transcribe]')?.getAttribute('aria-busy') === 'true');

    /* À distance > 1 de a1, la page est démontée : le résultat arrive sans elle. */
    press('ArrowRight');
    await atPage('a3');
    press('ArrowRight');
    await atPage('a4');
    expect(page('a1')).toBeNull();

    act(() => {
      applyTranscriptionReady(client, {
        conversationId: 'c1',
        messageId: 'm1',
        attachmentId: 'a1',
        transcription: { id: 't1', text: 'On se retrouve demain à neuf heures.', language: 'fr', confidence: 0.9 },
      });
    });

    press('ArrowLeft');
    await atPage('a3');
    press('ArrowLeft');
    await atPage('a1');
    await until(() => page('a1')?.querySelector<HTMLElement>('[data-viewer-audio-transcript]')?.textContent === 'On se retrouve demain à neuf heures.');
    expect(page('a1')?.querySelector<HTMLElement>('[data-viewer-audio-transcript]')?.textContent).toBe('On se retrouve demain à neuf heures.');
    expect(calls.filter((call) => call.path.includes('/transcribe'))).toHaveLength(1);
  });

  test('la traduction arrivée pendant le démontage rend sa puce et sa piste au retour', async () => {
    const englishVoice = voiceAt(1, { transcription: { type: 'audio', transcribedText: 'See you tomorrow at nine.', language: 'en', confidence: 0.9, source: 'whisper' } });
    const messages = [spokenAt(1, englishVoice), ...[2, 3, 4].map((n) => spokenAt(n, voiceAt(n)))];
    const { client } = mountSwiped(messages);
    await atPage('a3');
    await until(() => page('a1') !== null);

    press('ArrowLeft');
    await atPage('a1');
    expect(page('a1')?.querySelector<HTMLAudioElement>('audio[data-viewer-audio-track]')?.getAttribute('data-viewer-audio-track')).toBe('en');

    press('ArrowRight');
    await atPage('a3');
    press('ArrowRight');
    await atPage('a4');
    expect(page('a1')).toBeNull();

    act(() => {
      applyMessageAttachmentUpdated(client, {
        conversationId: 'c1',
        messageId: 'm1',
        attachment: {
          id: 'a1',
          messageId: 'm1',
          mimeType: 'audio/wav',
          fileUrl: 'https://cdn.meeshy.me/voice1.wav',
          transcription: { type: 'audio', transcribedText: 'See you tomorrow at nine.', language: 'en' },
          translations: { fr: { type: 'audio', transcription: 'À demain neuf heures.', url: 'https://cdn.meeshy.me/voice1-fr.wav' } },
        },
      });
    });

    press('ArrowLeft');
    await atPage('a3');
    press('ArrowLeft');
    await atPage('a1');
    await until(() => page('a1')?.querySelector<HTMLButtonElement>('[data-viewer-audio-language="fr"]') !== null);
    expect(page('a1')?.querySelector<HTMLAudioElement>('audio[data-viewer-audio-track]')?.getAttribute('data-viewer-audio-track')).toBe('fr');
    expect(page('a1')?.querySelector<HTMLElement>('[data-viewer-audio-transcript]')?.textContent).toBe('À demain neuf heures.');
  });
});
