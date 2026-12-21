import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { setAttachmentReactionEmitter, type AttachmentReactionRequest } from '@/lib/api/attachment-reaction-emit';
import { mediaHubPath, mediaHubQueryKey } from '@/lib/api/conversation-media-hub';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { closeSendSheet, sendSheetStore } from '@/lib/send/send-sheet-store';
import { takeStudioSeed } from '@/lib/stories/studio-seed';
import { href } from '@/routes/route-table';
import type { ConversationsDeps } from '@/lib/api/conversations';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import type { MessagesPage } from '@/lib/api/messages-pages';
import type { Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import type { MediaHubKind } from '@/lib/view/media-hub';
import { ThreadMediaContext, type ThreadMediaContextValue } from '@/lib/view/thread-media-context';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationMediaHub, SEARCH_DEBOUNCE_MS } from './conversation-media-hub';
import { ConversationMediaSection } from './conversation-media-section';
import { isolateSessionStore } from '@/test-support/session-isolation';

isolateSessionStore();

/**
 * **L'ÉCRAN « MÉDIAS, LIENS ET DOCUMENTS » (#8103)** — ce que l'utilisateur
 * voit et touche : les segments, la grille, les états dessinés (chargement,
 * vide, erreur, hors ligne), le cache d'abord, la recherche posée, et la
 * visionneuse qui feuillette toute la conversation (#6303).
 */

const wireMessage = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  conversationId: 'c1',
  senderId: 'u-nour',
  sender: { id: 'p-nour', type: 'user', displayName: 'Nour Haddad' },
  content: '',
  originalLanguage: 'fr',
  messageType: 'text',
  createdAt: '2026-09-20T10:00:00.000Z',
  updatedAt: '2026-09-20T10:00:00.000Z',
  translations: [],
  attachments: [],
  ...overrides,
});

const photoMessage = (id: string) =>
  wireMessage(id, {
    attachments: [
      {
        id: `a-${id}`,
        messageId: id,
        fileName: `${id}.jpg`,
        originalName: `${id}.jpg`,
        mimeType: 'image/jpeg',
        fileSize: 2048,
        fileUrl: `/uploads/${id}.jpg`,
        thumbnailUrl: `/uploads/${id}-thumb.jpg`,
        width: 640,
        height: 480,
        isViewOnce: false,
        isBlurred: false,
        createdAt: '2026-09-20T10:00:00.000Z',
      },
    ],
  });

const page = (messages: readonly unknown[], hasMore = false): ApiResult<unknown> =>
  ({ ok: true, data: messages, cursorPagination: { hasMore, nextCursor: hasMore ? 'curseur' : null, limit: 30 } }) as ApiResult<unknown>;

const pathOf = (kind: MediaHubKind, term: string | null = null, before?: string) =>
  `GET ${mediaHubPath({ conversationId: 'c1', kind, term, before })}`;

const transportOf = (replies: Readonly<Record<string, ApiResult<unknown> | 'pending'>>) => {
  const calls: HttpRequest[] = [];
  const transport = (async () => ({ ok: false, status: 0, error: '' })) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    calls.push(req);
    const reply = replies[`${req.method} ${req.path}`];
    if (reply === 'pending') return new Promise(() => {});
    return reply ?? { ok: false, status: 404, error: `non prévu : ${req.method} ${req.path}` };
  }) as HttpTransport['request'];
  const deps: ConversationsDeps = { source: 'gateway', transport };
  return { deps, calls: () => calls };
};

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
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
});

const settle = (ms = 10) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

/** Attend qu'un état dessiné paraisse — sous charge, un seul tour de boucle ne suffit pas à la réponse. */
const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 100 && !check(); tries += 1) await settle(20);
};

const mountHub = (options: {
  readonly replies: Readonly<Record<string, ApiResult<unknown> | 'pending'>>;
  readonly client?: QueryClient;
  readonly onJump?: (messageId: string) => void;
  readonly canJumpTo?: (messageId: string) => boolean;
  readonly imagerOf?: ThreadMediaContextValue['imagerOf'];
}) => {
  const { deps, calls } = transportOf(options.replies);
  const client = options.client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <ThreadMediaContext.Provider value={options.imagerOf === undefined ? null : { viewerId: 'u-moi', onReplyToMedia: () => {}, imagerOf: options.imagerOf }}>
          <ConversationMediaHub
            conversationId="c1"
            viewerId="u-moi"
            accent="#6366f1"
            deps={deps}
            onClose={() => {}}
            {...(options.onJump === undefined ? {} : { onJumpToMessage: options.onJump })}
            {...(options.canJumpTo === undefined ? {} : { canJumpTo: options.canJumpTo })}
          />
        </ThreadMediaContext.Provider>
      </QueryClientProvider>,
    );
  });
  return { calls, client };
};

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

const click = (element: HTMLElement | null) => {
  if (element === null) throw new Error('élément introuvable');
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

const typer = createActMounter().type;
const type = (value: string) => typer(document, 'input[type="search"]', value);

describe('les segments', () => {
  test('sept onglets, Médias sélectionné d’abord, un seul arrêt de tabulation', async () => {
    mountHub({ replies: { [pathOf('visual')]: 'pending' } });
    const tabs = $$('[role="tab"]');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Médias', 'Audio', 'Documents', 'Liens', 'Contacts', 'Conversations', 'Lieux']);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
  });

  test('les flèches changent de segment et la requête suit le genre', async () => {
    const { calls } = mountHub({ replies: { [pathOf('visual')]: page([]), [pathOf('audio')]: 'pending' } });
    act(() => {
      $('[role="tablist"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await until(() => calls().some((call) => call.path.includes('kinds=audio')));
    expect($('[data-media-hub-segment="audio"]')?.getAttribute('aria-selected')).toBe('true');
    expect(calls().map((call) => call.path)).toContain(mediaHubPath({ conversationId: 'c1', kind: 'audio', term: null, before: undefined }));
  });
});

describe('le retour d’un segment', () => {
  test('toucher un autre segment joue l’haptique légère, retoucher le segment choisi ne joue rien', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    mountHub({ replies: { [pathOf('visual')]: 'pending', [pathOf('audio')]: 'pending' } });
    click($('[data-media-hub-segment="visual"]'));
    expect(cues).toEqual([]);
    click($('[data-media-hub-segment="audio"]'));
    installHapticsDriver(null);
    expect(cues).toEqual(['light']);
  });

  test('le segment choisi écrit avec l’encre de l’accent et s’enfonce à l’appui', () => {
    mountHub({ replies: { [pathOf('visual')]: 'pending' } });
    const chosen = $('[data-media-hub-segment="visual"]');
    expect(chosen?.getAttribute('style') ?? '').toContain('var(--accent-ink');
    expect(chosen?.className).toContain('active:scale-[0.97]');
  });
});

describe('les états dessinés', () => {
  test('segment jamais chargé : un squelette, annoncé', () => {
    mountHub({ replies: { [pathOf('visual')]: 'pending' } });
    expect($('[data-media-hub-loading]')).not.toBeNull();
    expect($('[data-media-hub-loading] .offscreen')?.textContent).toBe('Chargement…');
  });

  test('vide : une phrase qui nomme le segment', async () => {
    mountHub({ replies: { [pathOf('visual')]: page([]) } });
    await until(() => $('[data-media-hub-empty]') !== null);
    expect($('[data-media-hub-empty]')?.textContent).toBe('Rien à afficher dans « Médias » pour l’instant.');
  });

  test('erreur : un message et « Réessayer », qui relance', async () => {
    const { calls } = mountHub({ replies: {} });
    await until(() => $('[data-media-hub-error]') !== null);
    expect($('[data-media-hub-error]')?.getAttribute('role')).toBe('alert');
    const before = calls().length;
    click($('[data-media-hub-error] button'));
    await until(() => calls().length > before);
    expect(calls().length).toBe(before + 1);
  });

  test('hors ligne sans cache : on le dit, sans squelette', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    mountHub({ replies: { [pathOf('visual')]: 'pending' } });
    expect($('[data-media-hub-offline-empty]')?.textContent).toBe('Hors ligne — cette liste n’a pas encore été chargée.');
    expect($('[data-media-hub-loading]')).toBeNull();
  });
});

describe('cache d’abord', () => {
  test('un segment déjà en cache se peint tout de suite, sans squelette, même si la revalidation traîne', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const cached: MessagesPage = { messages: [photoMessage('m1')] as unknown as readonly Message[], hasOlder: false, nextCursor: null };
    client.setQueryData(mediaHubQueryKey('c1', 'visual', null), { pages: [cached], pageParams: [undefined] }, { updatedAt: 0 });
    mountHub({ client, replies: { [pathOf('visual')]: 'pending' } });
    expect($('[data-media-hub-loading]')).toBeNull();
    expect($$('[data-media-hub-tile]')).toHaveLength(1);
  });
});

describe('la grille et la visionneuse conversation-entière (#6303)', () => {
  test('les vignettes ne chargent que la VIGNETTE servie, paresseusement', async () => {
    mountHub({ replies: { [pathOf('visual')]: page([photoMessage('m2'), photoMessage('m1')]) } });
    await until(() => $$('[data-media-hub-tile]').length === 2);
    const images = $$('[data-media-hub-tile] img');
    expect(images.map((image) => image.getAttribute('src'))).toEqual(['/uploads/m2-thumb.jpg', '/uploads/m1-thumb.jpg'].map((src) => images.find((i) => i.getAttribute('src')?.endsWith(src))?.getAttribute('src') ?? src));
    expect(images.every((image) => image.getAttribute('loading') === 'lazy')).toBe(true);
    expect($('[data-media-hub-tile]')?.getAttribute('aria-label')).toContain('Nour Haddad');
  });

  test('une vignette introuvable dessine l’absence, jamais une image brisée (#8141)', async () => {
    mountHub({ replies: { [pathOf('visual')]: page([photoMessage('m1')]) } });
    await until(() => $$('[data-media-hub-tile] img').length === 1);
    act(() => {
      $('[data-media-hub-tile] img')?.dispatchEvent(new Event('error'));
    });
    expect($$('[data-media-hub-tile] img')).toHaveLength(0);
    expect($('[data-media-hub-tile] [data-media-unavailable]')).not.toBeNull();
  });

  test('toucher la deuxième vignette ouvre la visionneuse sur ELLE, parmi tous les médias de la conversation', async () => {
    mountHub({ replies: { [pathOf('visual')]: page([photoMessage('m3'), photoMessage('m2'), photoMessage('m1')]) } });
    await until(() => $$('[data-media-hub-tile]').length === 3);
    click($$('[data-media-hub-tile]')[1] ?? null);
    for (let tries = 0; tries < 50 && $('[data-media-viewer]') === null; tries += 1) await settle(20);
    const viewer = $('[data-media-viewer]');
    expect(viewer?.getAttribute('data-viewer-index')).toBe('1');
    expect(viewer?.getAttribute('aria-label')).toBe('Média 2 sur 3');
    expect(viewer?.querySelector('[data-viewer-top-bar]')?.textContent).toContain('Nour Haddad');
  });
});

describe('la grille dit la durée d’une vidéo et répond au doigt, comme iOS', () => {
  const videoMessage = (id: string, duration?: number) =>
    wireMessage(id, {
      attachments: [
        {
          id: `a-${id}`,
          messageId: id,
          fileName: `${id}.mp4`,
          originalName: `${id}.mp4`,
          mimeType: 'video/mp4',
          fileSize: 4096,
          fileUrl: `/uploads/${id}.mp4`,
          thumbnailUrl: `/uploads/${id}-thumb.jpg`,
          ...(duration === undefined ? {} : { duration }),
          isViewOnce: false,
          isBlurred: false,
          createdAt: '2026-09-20T10:00:00.000Z',
        },
      ],
    });

  test('la capsule ▶ porte la durée en chiffres tabulaires, ancrée au bord de début (RTL compris) ; sans durée, ▶ seul', async () => {
    mountHub({ replies: { [pathOf('visual')]: page([videoMessage('m2', 72_000), videoMessage('m1')]) } });
    await until(() => $$('[data-media-hub-tile]').length === 2);
    const badges = $$('[data-media-hub-video-badge]');
    expect(badges).toHaveLength(2);
    expect(badges[0]?.className).toContain('start-1');
    expect(badges[0]?.className).not.toContain('left-1');
    expect(badges[0]?.textContent).toBe('1:12');
    expect(badges[0]?.className).toContain('tabular-nums');
    expect(badges[1]?.textContent).toBe('');
  });

  test('toucher une tuile vibre léger, et la tuile s’enfonce à l’appui', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    mountHub({ replies: { [pathOf('visual')]: page([photoMessage('m1')]) } });
    await until(() => $$('[data-media-hub-tile]').length === 1);
    expect($('[data-media-hub-tile]')?.classList.contains('btn-press')).toBe(true);
    click($('[data-media-hub-tile]'));
    installHapticsDriver(null);
    expect(cues).toContain('light');
  });
});

/**
 * #8180 — OUVERTE DEPUIS L'ÉCRAN DES MÉDIAS, la visionneuse offre ce qu'elle
 * sait FAIRE sans le fil : Enregistrer, Réagir, Créer avec ce média. Pas
 * « Répondre » : l'écran ne tient pas le composeur (iOS `MediaHubGalleryCover`
 * non plus). La réaction se relit dans l'index d'où la visionneuse est ouverte.
 */
describe('les actions de la visionneuse ouverte depuis l’écran (#8180)', () => {
  const openFirst = async (messages: readonly unknown[]) => {
    const client = appQueryClient;
    mountHub({ replies: { [pathOf('visual')]: page(messages) }, client });
    await until(() => $$('[data-media-hub-tile]').length === messages.length);
    click($$('[data-media-hub-tile]')[0] ?? null);
    await until(() => $('[data-media-viewer]') !== null);
    return client;
  };
  const hubPieceOf = (client: QueryClient, messageId: string) =>
    client
      .getQueryData<{ pages: MessagesPage[] }>(mediaHubQueryKey('c1', 'visual', null))
      ?.pages.flatMap((p) => p.messages)
      .find((m: Message) => m.id === messageId)?.attachments?.[0];

  afterEach(() => {
    appQueryClient.clear();
    setAttachmentReactionEmitter(null);
    act(() => closeSendSheet());
  });

  test('Partager vise la PIÈCE regardée par ses identifiants, dans SA conversation (#8884)', async () => {
    await openFirst([photoMessage('m2'), photoMessage('m1')]);
    await until(() => $('[data-viewer-action="share"]') !== null);
    click($('[data-viewer-action="share"]'));
    expect(sendSheetStore.getState().request?.intent).toBe('forward');
    expect(sendSheetStore.getState().request?.payload).toMatchObject({
      kind: 'attachment',
      conversationId: 'c1',
      messageId: 'm2',
      attachmentId: 'a-m2',
      exit: { id: 'm2', pieces: [{ id: 'a-m2' }] },
    });
  });

  test('Enregistrer, Réagir et Créer avec ce média sont offerts ; Répondre ne l’est pas', async () => {
    await openFirst([photoMessage('m2'), photoMessage('m1')]);
    await until(() => $('[data-viewer-action="compose"]') !== null);
    expect($('[data-viewer-top-bar] [data-viewer-menu-button]')).toBeNull();
    expect($('[data-viewer-action="save"]')).not.toBeNull();
    expect($('[data-viewer-action="react"]')).not.toBeNull();
    expect($('[data-viewer-action="compose"]')).not.toBeNull();
    expect($('[data-viewer-action="reply"]')).toBeNull();
    expect($('[data-viewer-action="reply"]')).toBeNull();
  });

  test('Réagir vise la PIÈCE regardée et se relit aussitôt dans l’index de l’écran', async () => {
    const sent: AttachmentReactionRequest[] = [];
    setAttachmentReactionEmitter((request) => {
      sent.push(request);
      return Promise.resolve('ok');
    });
    const client = await openFirst([photoMessage('m2'), photoMessage('m1')]);
    await until(() => $('[data-viewer-action="react"]') !== null);
    click($('[data-viewer-action="react"]'));
    const emoji = $('[data-viewer-reactions] button');
    await act(async () => {
      emoji?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ action: 'add', attachmentId: 'a-m2', messageId: 'm2' });
    expect(hubPieceOf(client, 'm2')?.currentUserReactions).toEqual([sent[0]!.emoji]);
    expect(hubPieceOf(client, 'm1')?.currentUserReactions).toBeUndefined();
  });

  test('Créer avec ce média dépose la pièce dans le studio et y mène', async () => {
    const realFetch = globalThis.fetch;
    const asked: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return new Response(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }) as typeof fetch;
    act(() => {
      sessionStore.getState().establish({
        user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
        token: 'jeton-de-test',
        sessionToken: 'session-de-test',
        expiresIn: 3600,
      });
    });
    try {
      await openFirst([photoMessage('m2'), photoMessage('m1')]);
      await until(() => $('[data-viewer-action="compose"]') !== null);
      click($('[data-viewer-action="compose"]'));
      await until(() => $('[data-media-viewer]') === null);
      expect(asked.some((url) => url.endsWith('/uploads/m2.jpg'))).toBe(true);
      expect(takeStudioSeed()?.files[0]?.name).toBe('m2.jpg');
      expect(window.location.pathname).toBe(href('storyCompose'));
    } finally {
      globalThis.fetch = realFetch;
      act(() => {
        sessionStore.getState().clearSession();
      });
      window.history.replaceState(null, '', '/');
    }
  });

  test('une pièce floutée, même ouverte en clair, n’offre aucune action', async () => {
    const [piece] = photoMessage('m1').attachments as readonly Record<string, unknown>[];
    await openFirst([wireMessage('m1', { attachments: [{ ...piece, isBlurred: true }] })]);
    await settle(60);
    expect($('[data-viewer-action]')).toBeNull();
    expect($('[data-viewer-menu-button]')).toBeNull();
  });
});

/**
 * #16333 — LA BAGUETTE DU RAIL IMAGE LE MESSAGE REGARDÉ, depuis l'écran des
 * médias comme depuis le fil : l'hôte prête `imagerOf` (le fil, par
 * `ThreadMediaContext`). Sans fil, ou pour une pièce protégée, pas de baguette.
 */
describe('la baguette Imager de la visionneuse ouverte depuis l’écran (#16333)', () => {
  const openFirst = async (messages: readonly unknown[], imagerOf?: ThreadMediaContextValue['imagerOf']) => {
    mountHub({ replies: { [pathOf('visual')]: page(messages) }, ...(imagerOf === undefined ? {} : { imagerOf }) });
    await until(() => $$('[data-media-hub-tile]').length === messages.length);
    click($$('[data-media-hub-tile]')[0] ?? null);
    await until(() => $('[data-media-viewer]') !== null);
  };
  afterEach(() => appQueryClient.clear());

  test('la baguette image le message porteur et referme la visionneuse', async () => {
    const imaged: string[] = [];
    await openFirst([photoMessage('m2'), photoMessage('m1')], (message) => () => imaged.push(message.id));
    await until(() => $('[data-viewer-action="imager"]') !== null);
    click($('[data-viewer-action="imager"]'));
    expect(imaged).toEqual(['m2']);
    await until(() => $('[data-media-viewer]') === null);
    expect($('[data-media-viewer]')).toBeNull();
  });

  test('hors du fil, aucune baguette', async () => {
    await openFirst([photoMessage('m2'), photoMessage('m1')]);
    await until(() => $('[data-viewer-action="compose"]') !== null);
    expect($('[data-viewer-action="imager"]')).toBeNull();
  });

  test('un message que le fil ne sait pas imager n’a pas de baguette', async () => {
    await openFirst([photoMessage('m2'), photoMessage('m1')], () => null);
    await until(() => $('[data-viewer-action="compose"]') !== null);
    expect($('[data-viewer-action="imager"]')).toBeNull();
  });

  test('une pièce floutée n’a pas de baguette, même si le fil saurait imager son message', async () => {
    const [piece] = photoMessage('m1').attachments as readonly Record<string, unknown>[];
    await openFirst([wireMessage('m1', { attachments: [{ ...piece, isBlurred: true }] })], () => () => {});
    await settle(60);
    expect($('[data-viewer-action="imager"]')).toBeNull();
    expect($('[data-viewer-menu-item="imager"]')).toBeNull();
  });
});

describe('la recherche', () => {
  test('la requête part une fois la frappe posée, avec le terme ; un seul caractère ne cherche rien', async () => {
    const { calls } = mountHub({ replies: { [pathOf('visual')]: page([]), [pathOf('visual', 'plage')]: page([]) } });
    await until(() => $('[data-media-hub-empty]') !== null);
    type('p');
    await settle(SEARCH_DEBOUNCE_MS + 20);
    expect(calls().filter((call) => call.path.includes('q='))).toHaveLength(0);
    type('pla');
    type('plage');
    await until(() => calls().some((call) => call.path.includes('q=')) && $('[data-media-hub-empty]')?.textContent?.includes('plage') === true);
    expect(calls().filter((call) => call.path.includes('q=')).map((call) => call.path)).toEqual([
      mediaHubPath({ conversationId: 'c1', kind: 'visual', term: 'plage', before: undefined }),
    ]);
    expect($('[data-media-hub-empty]')?.textContent).toBe('Aucun résultat pour « plage ».');
  });
});

describe('les rangées', () => {
  test('un lien s’ouvre ailleurs ; « Aller au message » n’est posé que pour un message du fil chargé', async () => {
    const jumped: string[] = [];
    mountHub({
      onJump: (id) => jumped.push(id),
      canJumpTo: (id) => id === 'm-recent',
      replies: {
        [pathOf('visual')]: page([]),
        [pathOf('link')]: page([
          wireMessage('m-recent', { content: 'Lis https://example.org/article' }),
          wireMessage('m-ancien', { content: 'Et https://exemple.fr' }),
        ]),
      },
    });
    await until(() => $('[data-media-hub-empty]') !== null);
    click($('[data-media-hub-segment="link"]'));
    await until(() => $('[data-media-hub-jump="m-recent"]') !== null);
    const link = $('[data-media-hub-link="https://example.org/article"]');
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    expect($('[data-media-hub-jump="m-ancien"]')).toBeNull();
    click($('[data-media-hub-jump="m-recent"]'));
    expect(jumped).toEqual(['m-recent']);
  });
});

describe('ConversationMediaSection — l’aperçu de la feuille de détails (#7834)', () => {
  test('les dernières vignettes, lues sur la MÊME clé de cache que l’écran, et l’entrée vers l’écran complet', async () => {
    const { deps } = transportOf({ [pathOf('visual')]: page([photoMessage('m5'), photoMessage('m4'), photoMessage('m3'), photoMessage('m2'), photoMessage('m1')]) });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <ConversationMediaSection conversationId="c1" viewerId="u-moi" accent="#6366f1" deps={deps} />
        </QueryClientProvider>,
      );
    });
    await until(() => $$('[data-conversation-details-media-strip] [data-media-hub-tile]').length === 4);
    expect($$('[data-conversation-details-media-strip] [data-media-hub-tile]')).toHaveLength(4);
    expect(client.getQueryData(mediaHubQueryKey('c1', 'visual', null))).toBeDefined();
    const open = $('[data-conversation-details-media-open]');
    expect(open?.textContent).toBe('Tout voir');
    const chevron = open?.querySelector('svg:last-child');
    expect(chevron?.getAttribute('class') ?? '').toContain('rtl:rotate-90');
    expect(chevron?.getAttribute('style') ?? '').not.toContain('rotate');
    const name = (open?.getAttribute('aria-labelledby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(name).toBe('Tout voir MÉDIAS, LIENS ET DOCUMENTS');
  });
});

describe('ConversationMediaSection — ses états dessinés (#7834)', () => {
  const mountSection = (replies: Readonly<Record<string, ApiResult<unknown> | 'pending'>>) => {
    const { deps, calls } = transportOf(replies);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={client}>
          <ConversationMediaSection conversationId="c1" viewerId="u-moi" accent="#6366f1" deps={deps} />
        </QueryClientProvider>,
      );
    });
    return { calls };
  };

  test('aucun média : une phrase le dit, l’entrée vers l’écran complet reste', async () => {
    mountSection({ [pathOf('visual')]: page([]) });
    await until(() => $('[data-conversation-details-media-empty]') !== null);
    expect($('[data-conversation-details-media-empty]')?.textContent).toBe('Rien à afficher dans « Médias » pour l’instant.');
    expect($('[data-conversation-details-media-open]')).not.toBeNull();
  });

  test('refus et cache vide : l’erreur se dit, « Réessayer » relance, à 44 px', async () => {
    const { calls } = mountSection({ [pathOf('visual')]: { ok: false, status: 500, error: 'boom' } });
    await until(() => $('[data-conversation-details-media-error]') !== null);
    const retry = $('[data-conversation-details-media-error] button');
    expect(retry?.style.minHeight).toBe('44px');
    const before = calls().length;
    click(retry);
    await settle();
    expect(calls().length).toBe(before + 1);
  });

  test('hors ligne sans cache : on le dit, sans squelette', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    mountSection({ [pathOf('visual')]: 'pending' });
    await until(() => $('[data-conversation-details-media-offline-empty]') !== null);
    expect($('[data-conversation-details-media-loading]')).toBeNull();
  });
});
