import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { act } from 'react';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { DeviceTranslationCapability } from '@meeshy/shared/utils/message-action-policy';

import { message, minutesAgo, translation } from '@/lib/api/fixtures-base';
import { apiDeps } from '@/lib/api/deps';
import type { HttpRequest } from '@/lib/api/http';
import { sessionStore } from '@/lib/api/session';
import { askedThreadLanguageStore, currentThreadLanguages } from '@/lib/api/thread-languages';
import type { Conversation, Message } from '@/lib/api/types';
import { clearTranslationChoices, translationChoiceStore } from '@/lib/translation/choices';
import { REQUEST_STORAGE_PREFIX, translationRequestStore } from '@/lib/translation/request-store';
import { standingLanguageOf } from '@/lib/translation/standing-language';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';
import { stubOnline } from '@/test-support/navigator-online';

import { readMessage } from './message-translation';
import { useThreadTranslation } from './use-thread-translation';

isolateInterfaceLanguage();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  document.documentElement.lang = 'fr';
  clearTranslationChoices();
});
const mounter = createActMounter();
afterEach(() => mounter.unmountAll());
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const row = (id: string, over: Partial<Message> = {}): Message =>
  message({ id, conversationId: 'c-a', senderId: 'u-other', content: `Hello ${id}`, originalLanguage: 'en', translations: [translation(id, 'fr', `Bonjour ${id}`)], createdAt: minutesAgo(1), ...over });
const conversationOf = (encryptionMode: string | null): Conversation => ({ id: 'c-a', type: 'group', encryptionMode }) as unknown as Conversation;

type Api = ReturnType<typeof useThreadTranslation>;
async function mount(params: { readonly messages?: readonly Message[]; readonly conversation?: Conversation | undefined; readonly hasAccount?: boolean; readonly device?: DeviceTranslationCapability } = {}): Promise<() => Api> {
  let latest!: Api;
  const probe = async () => params.device ?? 'unavailable';
  const conversation = 'conversation' in params ? params.conversation : conversationOf(null);
  function Harness() {
    latest = useThreadTranslation({ conversationId: 'c-a', conversation, messages: params.messages ?? [], viewerId: 'u-me', hasAccount: params.hasAccount ?? true, probe });
    return null;
  }
  await mounter.mount(
    <QueryClientProvider client={new QueryClient()}>
      <Harness />
    </QueryClientProvider>,
  );
  return () => latest;
}

type SupportLoader = (importer?: () => Promise<{ readonly opusMtSupports: (source: string, target: string) => boolean }>) => Promise<void>;

async function resetSupport(): Promise<void> {
  const mod = (await import('./device-translation-request')) as unknown as { readonly resetDeviceTranslationSupportForTests?: unknown };
  expect(typeof mod.resetDeviceTranslationSupportForTests).toBe('function');
  (mod.resetDeviceTranslationSupportForTests as () => void)();
}

async function loadSupport(): Promise<void> {
  const mod = (await import('./device-translation-request')) as unknown as { readonly loadDeviceTranslationSupport?: unknown };
  expect(typeof mod.loadDeviceTranslationSupport).toBe('function');
  await (mod.loadDeviceTranslationSupport as SupportLoader)();
}

const untranslated = row('m-1', { translations: [] });

let restoreNetwork: RendreGlobal = () => {};
const setOnline = (isOnline: boolean): void => {
  restoreNetwork();
  restoreNetwork = stubOnline(isOnline);
  window.dispatchEvent(new Event(isOnline ? 'online' : 'offline'));
};

describe('le fil dit le réseau à ses rangées (#26426)', () => {
  afterEach(() => restoreNetwork());

  test('hors ligne, une demande gardée se dira en attente ; le réseau revenu, le fil le sait sans autre geste', async () => {
    const api = await mount();
    expect(api().host.isOnline).toBe(true);
    await act(async () => setOnline(false));
    expect(api().host.isOnline).toBe(false);
    await act(async () => setOnline(true));
    expect(api().host.isOnline).toBe(true);
  });
});

describe('ce qu’un fil a le droit de demander (#26314)', () => {
  test('un message que le serveur lit se demande, si la personne a un compte', async () => {
    expect((await mount())().host.canRequest(untranslated)).toBe(true);
    expect((await mount({ hasAccount: false }))().host.canRequest(untranslated)).toBe(false);
  });

  test('un message protégé, supprimé ou sans langue connue ne se demande pas', async () => {
    const { canRequest } = (await mount())().host;
    expect(canRequest(row('m-1', { translations: [], isBlurred: true }))).toBe(false);
    expect(canRequest(row('m-1', { translations: [], isViewOnce: true }))).toBe(false);
    expect(canRequest(row('m-1', { translations: [], effectFlags: MESSAGE_EFFECT_FLAGS.BLURRED }))).toBe(false);
    expect(canRequest(row('m-1', { translations: [], originalLanguage: 'und' }))).toBe(false);
    expect(canRequest(row('m-1', { translations: [], content: '' }))).toBe(false);
  });

  test('un message qui va disparaître, ou dont une pièce est protégée, ne se demande pas tant qu’il est encore lisible', async () => {
    const { canRequest } = (await mount())().host;
    const inAMinute = new Date(Date.now() + 60_000);
    expect(canRequest(row('m-1', { translations: [], ephemeralDuration: 60, expiresAt: inAMinute }))).toBe(false);
    expect(canRequest(row('m-1', { translations: [], effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ }))).toBe(false);
    const piece = { id: 'a-1', mimeType: 'audio/mp4', fileUrl: '/a-1' };
    expect(canRequest(row('m-1', { translations: [], attachments: [{ ...piece, isViewOnce: true }] } as never))).toBe(false);
    expect(canRequest(row('m-1', { translations: [], attachments: [{ ...piece, isBlurred: true }] } as never))).toBe(false);
  });

  test('chiffré de bout en bout : seul l’appareil peut traduire, et seulement ce qu’il sait traduire', async () => {
    /* Le prédicat Opus-MT se charge au repos (#24667) : chargé ici, la loi est celle d’avant. */
    await loadSupport();
    const { canRequest } = (await mount({ conversation: conversationOf('e2ee'), device: 'available' }))().host;
    expect(canRequest(untranslated)).toBe(true);
    expect(canRequest(row('m-1', { translations: [], senderId: 'u-me' }))).toBe(false);
    expect((await mount({ conversation: conversationOf('e2ee') }))().host.canRequest(untranslated)).toBe(false);
  });

  test('tant que la conversation n’est pas lue, rien ne se demande : son régime est inconnu', async () => {
    expect((await mount({ conversation: undefined }))().host.canRequest(untranslated)).toBe(false);
  });

  test('un invité garde l’action sur ce qui est déjà traduit', async () => {
    /* En espagnol : la langue du navigateur des témoins (`en-US`) compte parmi celles que cette personne sait lire. */
    const { translationOf } = (await mount({ hasAccount: false }))();
    const offers = (message: Message): boolean => translationOf(message).action !== 'none';
    expect([offers(row('m-1', { originalLanguage: 'es' })), offers(row('m-1', { originalLanguage: 'es', translations: [] }))]).toEqual([true, false]);
  });
});

describe('le prédicat Opus-MT du fil se charge au repos (#24667)', () => {
  let scheduled: Array<() => void> = [];
  let rendreIdle: readonly RendreGlobal[] = [];

  beforeEach(async () => {
    await resetSupport();
    scheduled = [];
    rendreIdle = [
      stubGlobal(globalThis, 'requestIdleCallback', (run: () => void): number => {
        scheduled.push(run);
        return scheduled.length;
      }),
      stubGlobal(globalThis, 'cancelIdleCallback', () => undefined),
    ];
  });

  afterEach(() => {
    [...rendreIdle].reverse().forEach((rendre) => rendre());
    rendreIdle = [];
  });

  test('avant le repos, l’appareil ne se dit pas capable de traduire ; après, la loi Opus-MT', async () => {
    const api = await mount({ conversation: conversationOf('e2ee'), device: 'available' });
    expect(scheduled.length).toBeGreaterThan(0);
    expect(api().host.canRequest(untranslated)).toBe(false);
    expect(api().host.canRequest(row('m-1', { translations: [], originalLanguage: 'de' }))).toBe(false);
    await act(async () => {
      scheduled.forEach((run) => run());
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(api().host.canRequest(untranslated)).toBe(true);
    expect(api().host.canRequest(row('m-1', { translations: [], originalLanguage: 'de' }))).toBe(true);
    expect(api().host.canRequest(row('m-1', { translations: [], originalLanguage: 'sw' }))).toBe(false);
  });

  test('la marque déjà calculée se relit une fois le prédicat chargé, sans autre geste', async () => {
    const api = await mount({ conversation: conversationOf('e2ee'), device: 'available', messages: [untranslated] });
    expect(api().translationOf(untranslated).action).toBe('none');
    await act(async () => {
      scheduled.forEach((run) => run());
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(api().translationOf(untranslated).action).toBe('translate');
  });
});

test('choisir au pied d’une suite montre toute la suite dans cette langue', async () => {
  /* En espagnol : un message que cette personne sait déjà lire ne suit pas le geste (#26433). */
  const messages = ['m-0', 'm-1', 'm-2'].map((id) => row(id, { originalLanguage: 'es' }));
  const api = await mount({ messages });
  act(() => api().host.show(messages[1] as Message, 'fr', ['m-0', 'm-1']));
  expect([...translationChoiceStore.getState().byContent]).toEqual([['m-0', 'fr'], ['m-1', 'fr']]);
});

test('un vocal dont le lecteur offre déjà la langue laisse la marque de la suite au texte, et suit quand même son geste (#26779)', async () => {
  const text = row('m-0', { originalLanguage: 'es' });
  const voice = row('m-1', {
    content: '',
    originalLanguage: 'es',
    translations: [],
    attachments: [{ id: 'a-1', mimeType: 'audio/mp4', fileUrl: '/a-1', transcription: { type: 'audio', transcribedText: 'Hola', language: 'es' }, translations: { fr: { type: 'audio', transcription: 'Bonjour', url: '/fr' } } }],
  } as never);
  const api = await mount({ messages: [text, voice] });
  const marks = () => [text, voice].map((message) => api().translationOf(message).action);
  expect(marks()).toEqual(['translate', 'none']);
  act(() => api().host.show(text, 'fr', ['m-0', 'm-1']));
  expect([...translationChoiceStore.getState().byContent]).toEqual([['m-0', 'fr'], ['m-1', 'fr']]);
  expect(marks()).toEqual(['show-original', 'none']);
});

describe('demander ce qui manque', () => {
  const real = sessionStore.getState().session;
  let restoreTransport: RendreGlobal = () => {};
  afterEach(() => {
    restoreTransport();
    sessionStore.setState({ session: real });
    Object.keys(localStorage).filter((key) => key.startsWith(REQUEST_STORAGE_PREFIX)).forEach((key) => localStorage.removeItem(key));
  });

  test('le geste part à la passerelle et la rangée le sait en cours, sans autre geste', async () => {
    const sent: HttpRequest[] = [];
    const request = (input: HttpRequest) => {
      sent.push(input);
      return new Promise<never>(() => {});
    };
    sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u-me', username: 'moi', systemLanguage: 'fr' }, token: 't' } as never });
    const { translationRequests } = await import('@/lib/translation/live');
    expect(translationRequests).toBeDefined();
    restoreTransport = stubGlobal(apiDeps.transport, 'request', request);
    const api = await mount({ messages: [untranslated] });
    await act(async () => {
      api().host.show(untranslated, 'fr');
      for (let turn = 0; turn < 200 && !sent.some(({ method }) => method === 'POST'); turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    });
    expect(sent.filter(({ method }) => method === 'POST').map(({ body }) => body)).toMatchObject([{ targetLanguage: 'fr' }]);
    expect(Object.values(translationRequestStore.store.getState().entries).map(({ request: { state, target } }) => [target.id, state])).toEqual([['m-1', 'pending']]);
  });

  test('un vocal parlé dans une autre langue que son message : la choisir rend la voix de l’auteur, sans rien demander (#26780)', async () => {
    /* Le message part dans la langue d'interface de l'auteur ; la transcription, elle, entend de l'anglais. */
    const voice = row('m-2', {
      content: '',
      originalLanguage: 'es',
      translations: [],
      attachments: [{ id: 'a-1', mimeType: 'audio/mp4', fileUrl: '/a-1', transcription: { type: 'audio', transcribedText: 'Hello', language: 'en' }, translations: { fr: { type: 'audio', transcription: 'Bonjour', url: '/fr' } } }],
    } as never);
    const sent: HttpRequest[] = [];
    sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u-me', username: 'moi', systemLanguage: 'fr' }, token: 't' } as never });
    await import('@/lib/translation/live');
    restoreTransport = stubGlobal(apiDeps.transport, 'request', (input: HttpRequest) => {
      sent.push(input);
      return new Promise<never>(() => {});
    });
    const api = await mount({ messages: [voice] });
    await act(async () => {
      api().host.show(voice, 'en');
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    expect(standingLanguageOf(readMessage(voice))).toBe('en');
    expect(sent.filter(({ method }) => method === 'POST')).toEqual([]);
  });

  test('une langue que le serveur a déjà se lit, elle ne se redemande pas (#26684)', async () => {
    const sent: HttpRequest[] = [];
    const known = { ...untranslated, availableLanguages: ['fr'] } as Message;
    sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u-me', username: 'moi', systemLanguage: 'fr' }, token: 't' } as never });
    restoreTransport = stubGlobal(apiDeps.transport, 'request', async (input: HttpRequest) => {
      sent.push(input);
      return { ok: true, data: [row('m-1', { availableLanguages: ['fr'] })] } as never;
    });
    const api = await mount({ messages: [known] });
    await act(async () => {
      api().host.show(known, 'fr');
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(sent.map(({ method, path }) => [method, path.split('/messages')[1]])).toEqual([['GET', '?around=m-1&limit=1&languages=fr']]);
  });
});

describe('ce qu’on choisit de lire reste demandé au fil (#26651)', () => {
  const real = sessionStore.getState().session;
  const signIn = (): void => sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u-me', username: 'moi', systemLanguage: 'fr' }, token: 't' } as never });
  /* Une langue que ni ce compte ni ce poste ne lisent. */
  const swedish = row('m-1', { translations: [translation('m-1', 'fr', 'Bonjour m-1'), translation('m-1', 'sv', 'Hej m-1')] });
  afterEach(() => {
    askedThreadLanguageStore.setState(askedThreadLanguageStore.getInitialState());
    sessionStore.setState({ session: real });
  });

  test('une langue hors des siennes, choisie dans la feuille : les fenêtres du fil la demandent, après les siennes', async () => {
    signIn();
    const mine = currentThreadLanguages('c-a') ?? [];
    expect(mine[0]).toBe('fr');
    expect(mine).not.toContain('sv');
    const api = await mount({ messages: [swedish] });
    act(() => api().host.show(swedish, 'sv'));
    expect(translationChoiceStore.getState().byContent.get('m-1')).toBe('sv');
    expect(currentThreadLanguages('c-a')).toEqual([...mine, 'sv']);
  });

  test('« Voir l’original » et une conversation chiffrée de bout en bout ne demandent rien de plus', async () => {
    signIn();
    const mine = currentThreadLanguages('c-a');
    const open = await mount({ messages: [swedish] });
    act(() => open().host.show(swedish, 'en'));
    const sealed = await mount({ messages: [swedish], conversation: conversationOf('e2ee') });
    act(() => sealed().host.show(swedish, 'sv'));
    expect(currentThreadLanguages('c-a')).toEqual(mine);
  });
});
