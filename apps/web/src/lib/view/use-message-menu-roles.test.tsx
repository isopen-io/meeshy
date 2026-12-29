import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { ActionConversation } from '@meeshy/shared/utils/message-action-policy';

import { apiDeps } from '@/lib/api/deps';
import { message, minutesAgo } from '@/lib/api/fixtures-base';
import { sessionStore } from '@/lib/api/session';
import type { Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { closeTranslationSheet, translationSheetOpener } from '@/lib/translation/sheet-opener';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { menuViewer } from '@/test-support/menu-viewer';
import { isolateSessionStore } from '@/test-support/session-isolation';

import type { MenuViewer } from './message-actions';
import { mayHaveOtherLanguages } from './message-translation';
import { useMessageMenu } from './use-message-menu';
import { leaveReadsOffline } from '@/test-support/real-gateway-guard';

/**
 * #11210 — LE LECTEUR EST EXPLICITE. Le hook reçoit qui lit (son compte, son
 * rôle de plateforme, son rôle dans la conversation, sa permission d'écrire)
 * et le régime de la conversation ; il n'en déduit plus rien — le compte ne se
 * lit plus dans « peut mettre en favori », la modération ne lui arrive plus en
 * booléen calculé par l'écran.
 */

isolateSessionStore();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadMessagePiecesCatalog('fr')]);
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const row = (overrides: Partial<Message> & { readonly id: string }): Message =>
  message({
    conversationId: 'c-a',
    senderId: 'u-other',
    content: `texte ${overrides.id}`,
    originalLanguage: 'fr',
    translations: [],
    createdAt: minutesAgo(5),
    ...overrides,
  });

const THEIRS = row({ id: 'm-theirs' });
const MINE = row({ id: 'm-mine', senderId: 'u-viewer' });
const FAILED = row({ id: 'cid_failed', senderId: 'u-viewer' });
const SENDING = { ...row({ id: 'cid_sending', senderId: 'u-viewer' }), clientMessageId: 'cid_sending' };
const LINK = row({ id: 'm-link', content: 'Le programme : https://meeshy.me/programme.' });
const PLACE = row({
  id: 'm-place',
  content: '',
  messageType: 'location',
  metadata: { location: { latitude: 48.8566, longitude: 2.3522, name: 'Hôtel de Ville', address: 'Place de l’Hôtel de Ville, Paris' } },
});
const FOREIGN = row({ id: 'm-foreign', content: 'See you tomorrow', originalLanguage: 'en' });
const UNSERVED = row({ id: 'm-unserved', content: 'Mbe yə ju', originalLanguage: 'byv' });
const SEALED = row({ id: 'm-sealed', content: '[Encrypted]', isEncrypted: true, encryptionMode: 'e2ee' });
const MESSAGES = [THEIRS, MINE, FAILED, LINK, PLACE, FOREIGN, UNSERVED, SENDING, SEALED];

type MenuApi = ReturnType<typeof useMessageMenu>;

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

function mount(
  options: {
    readonly viewer?: Partial<MenuViewer>;
    readonly conversation?: Partial<ActionConversation>;
    readonly canTranslate?: (message: Message) => boolean;
  } = {},
) {
  const retried: string[] = [];
  const replied: string[] = [];
  const announced: string[] = [];
  const queryClient = new QueryClient();
  let latest!: MenuApi;
  function Harness() {
    latest = useMessageMenu({
      conversationId: 'c-a',
      messages: MESSAGES,
      readerLanguages: ['fr'],
      readerLocale: 'fr-FR',
      viewer: menuViewer(options.viewer),
      conversation: { type: 'group', encryptionMode: null, isActive: true, ...options.conversation },
      reply: { setReplyTarget: (id) => replied.push(id), setReplyToMedia: () => {}, beginEdit: () => {} },
      send: { retry: (id) => retried.push(id), failed: (id) => id === 'cid_failed' },
      announce: (text) => announced.push(text),
      deviceCapability: 'available',
      queryClient,
      transport: { request: async () => ({ ok: true, data: null as never }) },
      ...(options.canTranslate === undefined ? {} : { canTranslate: options.canTranslate }),
    });
    return (
      <>
        {MESSAGES.map((m) => (
          <div key={m.id} data-row={m.id} tabIndex={0} {...latest.longPress} />
        ))}
      </>
    );
  }
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    ),
  );
  const open = (id: string) =>
    act(() => {
      container.querySelector(`[data-row="${id}"]`)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
  return { api: () => latest, open, retried, replied, announced };
}

const ids = (api: MenuApi): readonly string[] => api.menuData?.items.map((item) => item.id) ?? [];

describe('useMessageMenu — le lecteur est explicite', () => {
  test('le compte vient du lecteur : un inscrit épingle et modifie, sans que l’écran dise « favori »', () => {
    const { api } = mount();
    expect(api().pinOf('m-theirs')?.action).toBe('pin');
    expect(api().editOf('m-mine')).not.toBeNull();
  });

  test('un lecteur sans compte n’épingle, ne modifie ni ne supprime rien', () => {
    const { api } = mount({ viewer: { hasAccount: false, isAnonymous: true, platformRole: null } });
    expect(api().pinOf('m-theirs')).toBeNull();
    expect(api().editOf('m-mine')).toBeNull();
    expect(api().deleteOf('m-mine')).toBeNull();
  });

  test('un USER ne retire pas le message d’un autre ; un MODERATOR de plateforme, si', () => {
    const user = mount();
    user.open('m-theirs');
    expect(ids(user.api())).not.toContain('remove');
    act(() => root.unmount());
    const moderator = mount({ viewer: { platformRole: 'MODERATOR' } });
    moderator.open('m-theirs');
    expect(ids(moderator.api())).toContain('remove');
  });

  test('« Retirer » ouvre la demande de motif — rien d’autre ne s’offre dans ce geste', () => {
    const { api, open } = mount({ viewer: { conversationRole: 'admin' } });
    open('m-theirs');
    act(() => api().onMenuAction('m-theirs', 'remove'));
    expect(api().deleteRequest).toEqual({ messageIds: ['m-theirs'], offer: { forEveryone: false, forMe: false, remove: true } });
  });

  test('en bout en bout, mon message ne se modifie pas : il partirait en clair', () => {
    const { api } = mount({ conversation: { encryptionMode: 'e2ee' } });
    expect(api().editOf('m-mine')).toBeNull();
  });

  test('un envoi en échec offre « Réessayer » en tête, et le geste relance cet envoi', () => {
    const { api, open, retried } = mount();
    open('cid_failed');
    expect(ids(api())[0]).toBe('retry');
    act(() => api().onMenuAction('cid_failed', 'retry'));
    expect(retried).toEqual(['cid_failed']);
  });
});

describe('useMessageMenu — les gestes du TYPE', () => {
  let restore = () => {};
  afterEach(() => restore());

  const stubWindow = () => {
    const opened: string[] = [];
    const written: string[] = [];
    const openDescriptor = Object.getOwnPropertyDescriptor(window, 'open');
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(window, 'open', {
      configurable: true,
      value: (url: string) => {
        opened.push(url);
        return null;
      },
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: (text: string) => {
          written.push(text);
          return Promise.resolve();
        },
      },
    });
    restore = () => {
      if (openDescriptor === undefined) delete (window as { open?: unknown }).open;
      else Object.defineProperty(window, 'open', openDescriptor);
      if (clipboard === undefined) delete (navigator as { clipboard?: unknown }).clipboard;
      else Object.defineProperty(navigator, 'clipboard', clipboard);
    };
    return { opened, written };
  };

  test('un lien s’ouvre hors de Meeshy, et se copie avec son annonce', async () => {
    const { opened, written } = stubWindow();
    const { api, open, announced } = mount();
    open('m-link');
    expect(ids(api()).slice(0, 3)).toEqual(['reply', 'openLink', 'copyLink']);
    act(() => api().onMenuAction('m-link', 'openLink'));
    expect(opened).toEqual(['https://meeshy.me/programme']);
    await act(async () => api().onMenuAction('m-link', 'copyLink'));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(written).toEqual(['https://meeshy.me/programme']);
    expect(announced).toEqual(['Lien copié']);
  });

  test('un lieu s’ouvre dans une carte, et son adresse se copie', async () => {
    const { opened, written } = stubWindow();
    const { api, announced } = mount();
    act(() => api().onMenuAction('m-place', 'openInMaps'));
    expect(opened[0]?.startsWith('https://maps.apple.com/?ll=48.85660,2.35220')).toBe(true);
    await act(async () => api().onMenuAction('m-place', 'copyAddress'));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(written).toEqual(['Place de l’Hôtel de Ville, Paris']);
    expect(announced).toEqual(['Adresse copiée']);
  });
});

describe('useMessageMenu — « Traduire » ouvre la feuille de traduction (#26314)', () => {
  afterEach(closeTranslationSheet);

  test('offert quand le fil sait demander la traduction, il ouvre la feuille de CE message', () => {
    const { api, open } = mount({ canTranslate: (candidate) => candidate.id === 'm-foreign' });
    open('m-foreign');
    expect(ids(api())).toContain('translate');
    act(() => api().onMenuAction('m-foreign', 'translate'));
    expect(translationSheetOpener.getState().target?.contentId).toBe('m-foreign');
  });

  test('absent quand rien n’est prêt et que rien ne peut se demander', () => {
    const { api, open } = mount();
    open('m-theirs');
    expect(ids(api())).not.toContain('translate');
  });

  describe('la page du fil ne porte que mes langues (#26651) : ce qui lui manque ne se compte pas', () => {
    leaveReadsOffline('/me/kernel', '/me/starred-messages');
    const deps = apiDeps as { source: typeof apiDeps.source };
    const { source } = apiDeps;
    beforeEach(() => {
      deps.source = 'gateway';
      sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u-viewer', username: 'moi', systemLanguage: 'fr' }, token: 't' } as never });
    });
    afterEach(() => {
      deps.source = source;
    });
    const offers = (id: string): boolean => {
      const { api, open } = mount({ canTranslate: () => false });
      open(id);
      return ids(api()).includes('translate');
    };

    test('un message que personne ne retraduira garde « Traduire » : la feuille lira ses autres langues', () => {
      expect(offers('m-theirs')).toBe(true);
    });

    test('écrit dans une langue que Meeshy ne traduit pas, il n’a aucune autre version : rien ne s’offre', () => {
      expect(offers('m-unserved')).toBe(false);
    });

    test('une langue écrite avec sa région, ou que le message ne dit pas, se traduit : « Traduire » reste', () => {
      for (const originalLanguage of ['en-US', 'EN', 'auto', '']) expect([originalLanguage, mayHaveOtherLanguages('c-a', { ...THEIRS, originalLanguage })]).toEqual([originalLanguage, true]);
    });

    test('ni un envoi que la passerelle n’a pas, ni un message sans texte, ni un message scellé', () => {
      expect(offers('cid_sending')).toBe(false);
      act(() => root.unmount());
      expect(offers('m-place')).toBe(false);
      act(() => root.unmount());
      expect(offers('m-sealed')).toBe(false);
    });

    test('un invité a tout reçu avec le fil, comme un fil de démonstration : le compte dit vrai', () => {
      deps.source = 'fixtures';
      expect(offers('m-theirs')).toBe(false);
      act(() => root.unmount());
      deps.source = 'gateway';
      sessionStore.setState({ session: { status: 'anonymous' } });
      expect(offers('m-theirs')).toBe(false);
    });
  });
});

describe('useMessageMenu — audit #11372', () => {
  test('#11375 — un MODERATOR de plateforme modifie le message d’un autre comme le sien ; un utilisateur ordinaire, le sien seul', () => {
    const { api } = mount({ viewer: { platformRole: 'MODERATOR' } });
    expect(api().editOf('m-theirs')).not.toBeNull();
    expect(api().editOf('m-mine')).not.toBeNull();
  });

  test('M1 — en bout en bout, ni le menu, ni le glissé, ni le geste ne répondent', () => {
    const { api, open, replied } = mount({ conversation: { encryptionMode: 'e2ee' } });
    open('m-theirs');
    expect(ids(api())).not.toContain('reply');
    expect(api().swipeActionsOf(THEIRS)?.canReply).toBe(false);
    expect(api().replyableOf('m-theirs')).toBe(false);
    act(() => api().onMenuAction('m-theirs', 'reply'));
    expect(replied).toEqual([]);
  });

  test('R1 — en bout en bout, un envoi en échec ne se réessaie ni par le menu, ni en ligne, ni par le geste', () => {
    const { api, open, retried } = mount({ conversation: { encryptionMode: 'e2ee' } });
    open('cid_failed');
    expect(ids(api())).not.toContain('retry');
    expect(api().retryableOf('cid_failed')).toBe(false);
    act(() => api().onMenuAction('cid_failed', 'retry'));
    expect(retried).toEqual([]);
  });

  test('R1 — en clair, l’envoi en échec se réessaie en ligne ; un message envoyé, non', () => {
    const { api } = mount();
    expect(api().retryableOf('cid_failed')).toBe(true);
    expect(api().retryableOf('m-mine')).toBe(false);
  });

  test('M1 — en clair, la réponse s’arme', () => {
    const { api, replied } = mount();
    expect(api().replyableOf('m-theirs')).toBe(true);
    act(() => api().onMenuAction('m-theirs', 'reply'));
    expect(replied).toEqual(['m-theirs']);
  });

  test('M4 — réagir se lit sur `canReact` : un lecteur qui n’est plus membre ne réagit pas', () => {
    expect(mount().api().reactableOf(THEIRS)).toBe(true);
    act(() => root.unmount());
    expect(mount({ viewer: { isActiveMember: false } }).api().reactableOf(THEIRS)).toBe(false);
  });

  test('M4 — le contexte remis à « Plus… » et aux exports porte les verdicts du lecteur', () => {
    const { api } = mount({ viewer: { platformRole: 'MODERATOR' } });
    expect(api().menuContextOf(THEIRS).actions?.verdicts.remove).not.toBeNull();
  });
});
