import { act } from 'react';
import { QueryClientProvider, skipToken, useQuery } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import * as userPreferencesEndpoints from '@meeshy/shared/api/endpoints/user-preferences';

import { apiDeps } from '@/lib/api/deps';
import { conversationQueryKey } from '@/lib/api/conversations';
import type { FeedPost } from '@/lib/api/feed-pages';
import { message, minutesAgo, translation } from '@/lib/api/fixtures-base';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/me-keys';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import type { Conversation } from '@/lib/api/types';
import { conversationStore } from '@/lib/conversation-store';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { loadTranslationSheetCatalog } from '@/lib/i18n-translation-sheet-catalog';
import { clearTranslationChoices } from '@/lib/translation/choices';
import { closeTranslationSheet, openTranslationSheet } from '@/lib/translation/sheet-opener';
import { clearFeedbackPill, feedbackPillStore } from '@/lib/view/feedback-pill';
import { useContentChoices, useDisplayLanguages } from '@/lib/view/use-display-languages';
import { useThreadDisplayLanguages } from '@/lib/view/use-conversation-display-languages';
import { useThreadTranslation } from '@/lib/view/use-thread-translation';
import { createActMounter } from '@/test-support/act-mount';
import type { RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';
import { stubOnline } from '@/test-support/navigator-online';
import { isolateSessionStore } from '@/test-support/session-isolation';

import { FeedPostCard } from './feed-post-card';
import { MessageTranslationSheet } from './message-translation-sheet';

/**
 * LA FEUILLE RÈGLE LA TRADUCTION AUTOMATIQUE SANS QUITTER LE FIL (#26428) — sous un message, le réglage de SA
 * conversation ; sous une publication, celui du compte. L'effet se voit tout de suite derrière la feuille, et un
 * refus de la passerelle le défait en le disant.
 */
isolateInterfaceLanguage();
isolateSessionStore();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const deps = apiDeps as { source: typeof apiDeps.source; transport: HttpTransport };
const real = { ...apiDeps };

const REFUSED: ApiResult<unknown> = { ok: false, status: 403, error: 'refusé' };
type Gateway = { readonly sent: HttpRequest[]; answer: (request: HttpRequest) => Promise<ApiResult<unknown>> };
/** La passerelle rend la catégorie COMPLÈTE après une écriture. */
const accepted = async ({ body }: HttpRequest): Promise<ApiResult<unknown>> => {
  const { application } = (body ?? {}) as { readonly application?: object };
  return { ok: true, data: application === undefined ? body : { application: { theme: 'auto', ...application } } };
};
const gateway: Gateway = { sent: [], answer: accepted };
const settingsSent = () => gateway.sent.filter(({ body }) => JSON.stringify(body ?? null).includes('translationDisplay')).map(({ method, path, body }) => [method, path, body]);

const CONVERSATION_PATH = userPreferencesEndpoints.conversationsByConversationId('c-a');
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
const accountDisplayIs = (translationDisplay?: string) => appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, translationDisplay === undefined ? {} : { translationDisplay });

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const send = async (request: HttpRequest) => {
    gateway.sent.push(request);
    return gateway.answer(request);
  };
  deps.source = 'gateway';
  deps.transport = Object.assign(send, { request: send }) as unknown as HttpTransport;
  await loadTranslationSheetCatalog('fr');
  await import('./content-translation-sheet');
});
let restoreNetwork: RendreGlobal = () => {};
beforeEach(() => {
  document.documentElement.lang = 'fr';
  sessionStore.setState({ session: { status: 'authenticated', user: { id: 'u-me', username: 'moi', systemLanguage: 'fr' }, token: 't' } as never });
  accountDisplayIs();
});
afterEach(async () => {
  await mounter.unmountAll();
  restoreNetwork();
  restoreNetwork = () => {};
  closeTranslationSheet();
  clearTranslationChoices();
  clearFeedbackPill();
  conversationStore.getState().clearOverride('c-a', ['translationDisplay']);
  appQueryClient.removeQueries({ queryKey: APP_PREFERENCES_QUERY_KEY });
  appQueryClient.removeQueries({ queryKey: conversationQueryKey('c-a') });
  gateway.sent.splice(0);
  gateway.answer = accepted;
});
afterAll(async () => {
  Object.assign(deps, real);
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const switchOf = () => document.querySelector<HTMLButtonElement>('[data-translation-setting]');
const isOn = () => switchOf()?.getAttribute('aria-checked') === 'true';
const press = () => act(async () => switchOf()?.click());

const letter = message({ id: 'm-1', conversationId: 'c-a', senderId: 'u-ana', content: 'Hello', originalLanguage: 'en', translations: [translation('m-1', 'fr', 'Bonjour')], createdAt: minutesAgo(1) });
const conversationOf = (over: Record<string, unknown> = {}): Conversation => ({ id: 'c-a', type: 'group', encryptionMode: null, userPreferences: [], ...over }) as unknown as Conversation;

function Thread({ hasAccount }: { readonly hasAccount: boolean }) {
  const { data: conversation } = useQuery<Conversation>({ queryKey: conversationQueryKey('c-a'), queryFn: skipToken });
  const languages = useThreadDisplayLanguages(conversation);
  const { host } = useThreadTranslation({ conversationId: 'c-a', conversation, messages: [letter], viewerId: 'u-me', hasAccount, probe: async () => 'unavailable' });
  return (
    <>
      <p data-behind>{languages.includes('fr') ? 'Bonjour' : 'Hello'}</p>
      <MessageTranslationSheet message={letter} conversationId="c-a" host={host} encryptionMode={conversation?.encryptionMode ?? null} onTranscribe={() => {}} />
    </>
  );
}
const openOnMessage = async (over: Record<string, unknown> = {}, hasAccount = true) => {
  appQueryClient.setQueryData(conversationQueryKey('c-a'), conversationOf(over));
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <Thread hasAccount={hasAccount} />
    </QueryClientProvider>,
  );
  await settle();
  return { behind: () => host.querySelector('[data-behind]')?.textContent };
};
const conversationSets = (translationDisplay: string) => ({ userPreferences: [{ translationDisplay }] });

describe('sous un message : le réglage de sa conversation', () => {
  test('l’allumer traduit aussitôt le fil derrière la feuille, et part à la passerelle', async () => {
    const { behind } = await openOnMessage();
    expect([isOn(), behind()]).toEqual([false, 'Hello']);
    await press();
    expect([isOn(), behind()]).toEqual([true, 'Bonjour']);
    await settle();
    expect(settingsSent()).toEqual([['PUT', CONVERSATION_PATH, { translationDisplay: 'translated' }]]);
  });

  test('l’éteindre rend l’original ; quand le compte le donne déjà, la conversation reprend le réglage général', async () => {
    const { behind } = await openOnMessage(conversationSets('translated'));
    expect([isOn(), behind()]).toEqual([true, 'Bonjour']);
    await press();
    expect([isOn(), behind()]).toEqual([false, 'Hello']);
    await settle();
    expect(settingsSent()).toEqual([['PUT', CONVERSATION_PATH, { translationDisplay: 'inherit' }]]);
  });

  test('sous un compte qui traduit, l’éteindre écrit une exception pour cette conversation', async () => {
    accountDisplayIs('translated');
    const { behind } = await openOnMessage();
    expect(isOn()).toBe(true);
    await press();
    expect([isOn(), behind()]).toEqual([false, 'Hello']);
    await settle();
    expect(settingsSent()).toEqual([['PUT', CONVERSATION_PATH, { translationDisplay: 'original' }]]);
  });

  test('refusé par la passerelle : tout revient, et la personne le sait', async () => {
    gateway.answer = async () => REFUSED;
    const { behind } = await openOnMessage();
    await press();
    await settle();
    expect([isOn(), behind()]).toEqual([false, 'Hello']);
    expect(feedbackPillStore.getState().current).toMatchObject({ kind: 'error', message: 'Le réglage n’a pas pu être enregistré.' });
  });

  test('sans réseau, le choix reste sur l’appareil et n’est pas dit refusé', async () => {
    gateway.answer = async () => ({ ok: false, status: 0, error: 'réseau absent' });
    const { behind } = await openOnMessage();
    await press();
    await settle();
    expect([isOn(), behind()]).toEqual([true, 'Bonjour']);
    expect(feedbackPillStore.getState().current).toBeNull();
  });

  test('aucune rangée pour une session anonyme, ni tant que le réglage du compte n’est pas lu', async () => {
    await openOnMessage({}, false);
    expect(switchOf()).toBeNull();
    await mounter.unmountAll();
    appQueryClient.removeQueries({ queryKey: APP_PREFERENCES_QUERY_KEY });
    await openOnMessage();
    expect(switchOf()).toBeNull();
    await act(async () => void accountDisplayIs());
    await settle();
    expect(switchOf()).not.toBeNull();
  });
});

const post = { id: 'p-1', type: 'POST', createdAt: '2026-12-24T09:00:00.000Z', author: { id: 'u-ana', displayName: 'Ana', username: 'ana' }, content: 'See you tomorrow', originalLanguage: 'en', translations: { fr: { text: 'À demain' } } } as unknown as FeedPost;
function Card() {
  return <FeedPostCard model={resolveFeedCardModel(post, { preferredLanguages: useDisplayLanguages(), chosen: useContentChoices(), now: new Date('2026-12-24T10:00:00.000Z') })} />;
}
const openOnPost = async () => {
  const host = await mounter.mount(<Card />);
  await act(async () => openTranslationSheet('p-1'));
  await mounter.settleUntil(() => document.querySelector('[data-translation-sheet]') !== null, 'la feuille ouverte');
  return { behind: () => (host.textContent?.includes('À demain') === true ? 'À demain' : 'See you tomorrow') };
};

describe('sous une publication : le réglage du compte', () => {
  test('l’allumer traduit aussitôt la publication, avec la langue de l’interface', async () => {
    const { behind } = await openOnPost();
    expect([isOn(), behind()]).toEqual([false, 'See you tomorrow']);
    await press();
    await settle();
    expect([isOn(), behind()]).toEqual([true, 'À demain']);
    expect(settingsSent()).toEqual([['PATCH', meEndpoints.preferences, { application: { translationDisplay: 'translated', translationLanguage: 'fr' } }]]);
  });

  test('l’éteindre choisit l’original', async () => {
    accountDisplayIs('translated');
    const { behind } = await openOnPost();
    expect([isOn(), behind()]).toEqual([true, 'À demain']);
    await press();
    await settle();
    expect([isOn(), behind()]).toEqual([false, 'See you tomorrow']);
    expect(settingsSent()).toEqual([['PATCH', meEndpoints.preferences, { application: { translationDisplay: 'original', translationLanguage: 'fr' } }]]);
  });

  test('refusé par la passerelle : tout revient, et la personne le sait', async () => {
    gateway.answer = async () => REFUSED;
    const { behind } = await openOnPost();
    await press();
    await settle();
    expect([isOn(), behind()]).toEqual([false, 'See you tomorrow']);
    expect(feedbackPillStore.getState().current).toMatchObject({ kind: 'error', message: 'Le réglage n’a pas pu être enregistré.' });
  });

  test('hors ligne, rien ne partirait : l’interrupteur se montre sans répondre, comme dans les réglages', async () => {
    restoreNetwork = stubOnline(false);
    await openOnPost();
    expect(switchOf()?.disabled).toBe(true);
  });

  test('aucune rangée pour une session anonyme', async () => {
    sessionStore.setState({ session: { status: 'anonymous' } });
    accountDisplayIs();
    await openOnPost();
    expect(switchOf()).toBeNull();
  });
});
