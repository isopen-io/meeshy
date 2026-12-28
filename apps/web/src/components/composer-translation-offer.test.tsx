import { act, useState } from 'react';
import { QueryClientProvider, skipToken, useQuery } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { DeviceTranslationCapability } from '@meeshy/shared/utils/message-action-policy';

import { conversationQueryKey } from '@/lib/api/conversations';
import { message, translation } from '@/lib/api/fixtures-base';
import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/me-keys';
import { apiDeps } from '@/lib/api/deps';
import type { HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import type { Conversation, Message } from '@/lib/api/types';
import { conversationStore } from '@/lib/conversation-store';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { loadPollCatalog } from '@/lib/i18n-poll-catalog';
import { loadTranslationSheetCatalog } from '@/lib/i18n-translation-sheet-catalog';
import { pollComposeSourceStore } from '@/lib/polls/poll-compose-source';
import { clearTranslationChoices } from '@/lib/translation/choices';
import { conversationOfferStorageKey } from '@/lib/translation/conversation-offer-memory';
import type { ComposerFoldMemory } from '@/lib/view/composer-fold-memory';
import type { MessageEditState } from '@/lib/view/use-message-edit';
import { useThreadDisplayLanguages } from '@/lib/view/use-conversation-display-languages';
import { useThreadTranslation } from '@/lib/view/use-thread-translation';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal, type RendreGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';

import { Composer } from './composer';
import { MessageEditDock } from './message-edit-composer';
import { ThreadComposerFold } from './thread-composer-fold';

/**
 * « TOUJOURS TRADUIRE CETTE CONVERSATION · ACTIVER » (#26427) — la bande au-dessus du champ, vue par la personne :
 * au deuxième geste de traduction de sa visite, une fois, et le fil suit dès qu'elle active.
 */
isolateInterfaceLanguage();
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const VIEWER = 'u-offre';

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadTranslationSheetCatalog('fr'), loadMessagePiecesCatalog('fr'), import('./composer-emoji-rail'), import('@/lib/translation/conversation-offer-live')]);
});
const conversation = (over: Record<string, unknown> = {}): Conversation => ({ id: 'c-o', type: 'group', encryptionMode: null, userPreferences: [], ...over }) as unknown as Conversation;
beforeEach(() => {
  document.documentElement.lang = 'fr';
  appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, {});
  appQueryClient.setQueryData(conversationQueryKey('c-o'), conversation());
});
let restoreTransport: RendreGlobal = () => {};
afterEach(async () => {
  await mounter.unmountAll();
  restoreTransport();
  restoreTransport = () => {};
  pollComposeSourceStore.setState({ conversationId: null });
  clearTranslationChoices();
  conversationStore.getState().clearOverride('c-o', ['translationDisplay']);
  appQueryClient.removeQueries({ queryKey: APP_PREFERENCES_QUERY_KEY });
  appQueryClient.removeQueries({ queryKey: conversationQueryKey('c-o') });
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

/** Midi : `minutesAgo` coupait une suite en deux quand la passe tombait juste après minuit (un jour par suite, #25144). */
const NOON = new Date(2026, 0, 15, 12, 0);
const beforeNoon = (minutes: number): Date => new Date(NOON.getTime() - minutes * 60_000);
const said = (id: string, senderId: string, minutes: number): Message =>
  message({ id, conversationId: 'c-o', senderId, content: `Hola ${id}`, originalLanguage: 'es', translations: [translation(id, 'fr', `Bonjour ${id}`)], createdAt: beforeNoon(minutes) });
/** Trois suites d'Ana, séparées par les miennes ; la deuxième a deux messages. */
const MESSAGES = [said('a-1', 'u-ana', 9), said('moi-1', VIEWER, 8), said('b-1', 'u-ana', 7), said('b-2', 'u-ana', 6), said('moi-2', VIEWER, 5), said('c-1', 'u-ana', 4)];
const find = (id: string): Message => MESSAGES.find((candidate) => candidate.id === id) as Message;

type Bench = { readonly viewerId?: string; readonly hasAccount?: boolean; readonly device?: DeviceTranslationCapability; readonly folded?: boolean; readonly editing?: boolean };
type Shown = { translate: (ids: readonly string[], language?: string) => Promise<void>; showComposer: (isShown: boolean) => void };

async function openThread({ viewerId = `${VIEWER}-${crypto.randomUUID()}`, hasAccount = true, device = 'unavailable', folded = false, editing = false }: Bench = {}) {
  const shown = {} as Shown;
  const sent: string[] = [];
  const memory: ComposerFoldMemory = { isFolded: () => folded, remember: () => {} };
  const onSend = ({ text }: { readonly text: string }) => void sent.push(text);
  const probe = async () => device;
  const edit = { editing: editing ? { messageId: 'moi-1', original: 'Hola' } : null, cancel: () => {}, submit: () => {} } as unknown as MessageEditState;
  function Thread() {
    const { data } = useQuery<Conversation>({ queryKey: conversationQueryKey('c-o'), queryFn: skipToken });
    const languages = useThreadDisplayLanguages(data);
    const [hasComposer, showComposer] = useState(true);
    shown.showComposer = showComposer;
    const { host, conversationOffer } = useThreadTranslation({ conversationId: 'c-o', conversation: data, messages: MESSAGES, viewerId, hasAccount, probe });
    shown.translate = (ids, language = 'fr') =>
      act(async () => {
        ids.forEach((id) => host.show(find(id), language));
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    return (
      <>
        <p data-behind>{languages.includes('fr') ? 'français' : 'original'}</p>
        {hasComposer ? (
          <ThreadComposerFold spec={{ conversationId: 'c-o', memory }}>
            <MessageEditDock edit={edit}>
              <Composer onSend={onSend} translationOffer={conversationOffer} />
            </MessageEditDock>
          </ThreadComposerFold>
        ) : null}
      </>
    );
  }
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <Thread />
    </QueryClientProvider>,
  );
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
  const band = () => host.querySelector<HTMLElement>('[data-composer-band] [data-translation-offer]');
  const press = (name: string) => act(async () => band()?.querySelector<HTMLButtonElement>(`[data-translation-offer-${name}]`)?.click());
  const field = () => host.querySelector('textarea') as HTMLTextAreaElement;
  const type = (text: string) =>
    act(async () => {
      field().value = text;
      field().dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  return { host, band, press, type, field, sent, viewerId, translate: (id: string, language?: string) => shown.translate([id], language), translateAtOnce: (...ids: readonly string[]) => shown.translate(ids), showComposer: (isShown: boolean) => act(async () => shown.showComposer(isShown)), behind: () => host.querySelector('[data-behind]')?.textContent };
}
const afterTwoSuites = async (bench: Bench = {}) => {
  const thread = await openThread(bench);
  await thread.translate('a-1');
  await thread.translate('b-1');
  return thread;
};
const chosen = () => conversationStore.getState().overrides['c-o']?.preferences?.translationDisplay;

describe('quand l’offre paraît', () => {
  test('à la deuxième suite traduite d’un geste, dans la bande au-dessus du champ', async () => {
    const thread = await openThread();
    await thread.translate('a-1');
    expect(thread.band()).toBeNull();
    await thread.translate('b-1');
    expect(thread.band()?.textContent).toContain('Toujours traduire cette conversation');
    expect(thread.band()?.querySelector('[data-translation-offer-activate]')?.textContent).toBe('Activer');
  });

  test('deux messages d’une même suite, ou l’original relu, ne font pas une deuxième suite', async () => {
    const thread = await openThread();
    await thread.translate('b-1');
    await thread.translate('b-2');
    await thread.translate('b-2', 'es');
    await thread.translate('a-1', 'es');
    expect(thread.band()).toBeNull();
    await thread.translate('c-1');
    expect(thread.band()).not.toBeNull();
  });

  test('ni sans compte, ni sous un compte qui traduit déjà, ni sur une conversation déjà réglée', async () => {
    expect((await afterTwoSuites({ hasAccount: false })).band()).toBeNull();
    await mounter.unmountAll();
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { translationDisplay: 'translated' });
    expect((await afterTwoSuites()).band()).toBeNull();
    await mounter.unmountAll();
    appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, {});
    appQueryClient.setQueryData(conversationQueryKey('c-o'), conversation({ userPreferences: [{ translationDisplay: 'original' }] }));
    expect((await afterTwoSuites()).band()).toBeNull();
  });

  test('chiffrée de bout en bout : seulement si l’appareil sait traduire', async () => {
    appQueryClient.setQueryData(conversationQueryKey('c-o'), conversation({ encryptionMode: 'e2ee' }));
    expect((await afterTwoSuites()).band()).toBeNull();
    expect((await afterTwoSuites({ device: 'available' })).band()).not.toBeNull();
  });

  test('barre réduite à sa bulle : rien ne la montrerait, elle n’est pas consommée', async () => {
    const { viewerId, band } = await afterTwoSuites({ folded: true });
    expect(band()).toBeNull();
    expect(localStorage.getItem(conversationOfferStorageKey(`u_${viewerId}`))).toBeNull();
  });
});

describe('avant que l’offre soit chargée', () => {
  test('un fil que personne ne traduit n’en porte rien', async () => {
    const { host } = await openThread();
    expect(host.querySelector('[data-translation-offer-voice]')).toBeNull();
  });

  test('deux suites traduites pendant le chargement comptent toutes les deux', async () => {
    const thread = await openThread();
    await thread.translateAtOnce('a-1', 'b-1');
    expect(thread.band()).not.toBeNull();
  });

  test('un message en cours de modification cache la barre : elle n’est pas consommée', async () => {
    const { viewerId, band } = await afterTwoSuites({ editing: true });
    expect(band()).toBeNull();
    expect(localStorage.getItem(conversationOfferStorageKey(`u_${viewerId}`))).toBeNull();
  });
});

describe('un geste fait pendant que la barre n’est plus là', () => {
  test('l’offre paraît dès que la barre revient, sans attendre un geste de plus', async () => {
    const thread = await openThread();
    await thread.translate('a-1');
    await thread.showComposer(false);
    await thread.translate('b-1');
    expect(localStorage.getItem(conversationOfferStorageKey(`u_${thread.viewerId}`))).toBeNull();
    await thread.showComposer(true);
    expect(thread.band()?.textContent).toContain('Toujours traduire cette conversation');
  });

  test('la conversation réglée entre-temps : la barre revient sans offre', async () => {
    const thread = await openThread();
    await thread.translate('a-1');
    await thread.showComposer(false);
    await thread.translate('b-1');
    await act(async () => void appQueryClient.setQueryData(conversationQueryKey('c-o'), conversation({ userPreferences: [{ translationDisplay: 'translated' }] })));
    await thread.showComposer(true);
    expect(thread.band()).toBeNull();
  });
});

describe('Activer, puis Annuler', () => {
  test('Activer traduit aussitôt le fil et le confirme ; Annuler remet le réglage général', async () => {
    const thread = await afterTwoSuites();
    expect(thread.behind()).toBe('original');
    await thread.press('activate');
    expect([thread.behind(), chosen()]).toEqual(['français', 'translated']);
    expect(thread.band()?.textContent).toContain('Cette conversation est traduite');
    await thread.press('undo');
    expect([thread.behind(), chosen()]).toEqual(['original', 'inherit']);
    expect(thread.band()).toBeNull();
  });

  test('un double toucher sur « Activer » n’annule pas ce qu’il vient d’activer', async () => {
    const thread = await afterTwoSuites();
    await thread.press('activate');
    const undo = thread.band()?.querySelector<HTMLButtonElement>('[data-translation-offer-undo]');
    await act(async () => void undo?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, detail: 2 })));
    expect(chosen()).toBe('translated');
  });
});

describe('une fois, sans insister', () => {
  test('écrire la retire', async () => {
    const thread = await afterTwoSuites();
    await thread.type('b');
    expect(thread.band()).toBeNull();
    await thread.type('');
    await thread.translate('c-1');
    expect(thread.band()).toBeNull();
  });

  test('envoyer la retire', async () => {
    const thread = await openThread();
    await thread.type('Salut');
    await thread.translate('a-1');
    await thread.translate('b-1');
    expect(thread.band()).not.toBeNull();
    await act(async () => thread.host.querySelector<HTMLButtonElement>('[aria-label="Envoyer"]')?.click());
    expect(thread.sent).toEqual(['Salut']);
    expect(thread.band()).toBeNull();
  });

  test('envoyer un sondage la retire', async () => {
    const poll = { pollId: 'p', messageId: 'm-p', conversationId: 'c-o', question: 'Où ?', multipleChoice: false, anonymous: false, closesAt: null, closedAt: null, totalVoters: 0, options: [], myOptionIds: [] };
    restoreTransport = stubGlobal(apiDeps, 'transport', { request: async () => ({ ok: true, data: { message: { id: 'm-p' }, poll } }) } as unknown as HttpTransport);
    await Promise.all([loadPollCatalog('fr'), import('./composer-tray'), import('./composer-attachment-panel'), import('./poll-compose-sheet')]);
    pollComposeSourceStore.setState({ conversationId: 'c-o' });
    const thread = await afterTwoSuites();
    const click = (selector: string) =>
      act(async () => {
        document.querySelector<HTMLElement>(selector)?.click();
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    await click('[data-composer-attach-glyph]');
    await click('[data-composer-source="poll"]');
    for (const [name, value] of [['question', 'Où ?'], ['option="0"', 'Ici'], ['option="1"', 'Là']] as const)
      await act(async () => {
        const input = document.querySelector<HTMLInputElement>(`[data-poll-compose-${name}]`) as HTMLInputElement;
        input.value = value;
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
      });
    expect(thread.band()).not.toBeNull();
    await click('[data-poll-compose-send]');
    expect(document.querySelector('[data-poll-compose]')).toBeNull();
    expect(thread.band()).toBeNull();
  });

  test('la fermer la retire, et le fil rouvert ne la remontre plus au même compte', async () => {
    const thread = await afterTwoSuites();
    expect(thread.band()?.querySelector('[data-translation-offer-close]')?.getAttribute('aria-label')).toBe('Fermer');
    await thread.press('close');
    expect(thread.band()).toBeNull();
    await mounter.unmountAll();
    expect((await afterTwoSuites({ viewerId: thread.viewerId })).band()).toBeNull();
  });
});

describe('sa place, et sa voix', () => {
  test('le rail d’emojis lui cède la place ; le demander la referme et le montre', async () => {
    const thread = await openThread();
    const shown = () => ({ rail: thread.host.querySelector('[data-composer-band] [data-composer-emoji-rail]') !== null, offer: thread.band() !== null });
    const sticker = () => act(async () => thread.host.querySelector<HTMLButtonElement>('[data-composer-sticker]')?.click());
    await sticker();
    expect(shown()).toEqual({ rail: true, offer: false });
    await thread.translate('a-1');
    await thread.translate('b-1');
    expect(shown()).toEqual({ rail: false, offer: true });
    await sticker();
    expect(shown()).toEqual({ rail: true, offer: false });
  });

  test('elle s’annonce poliment dans une région née avant elle, et ne prend pas le focus', async () => {
    const thread = await openThread();
    await thread.translate('a-1');
    const region = thread.host.querySelector<HTMLElement>('[data-translation-offer-voice]');
    expect([region?.getAttribute('role'), region?.textContent]).toEqual(['status', '']);
    expect(region?.closest('.relative')).not.toBeNull();
    const focused = document.activeElement;
    await thread.translate('b-1');
    expect(region?.textContent).toBe('Toujours traduire cette conversation');
    expect(document.activeElement).toBe(focused);
    await thread.press('activate');
    expect(region?.textContent).toBe('Cette conversation est traduite');
    await thread.press('undo');
    expect(region?.textContent).toBe('');
  });

  test('« Activer » et « Fermer » disent de quoi ils parlent à qui ne voit pas la bande', async () => {
    const thread = await afterTwoSuites();
    const part = (name: string) => thread.band()?.querySelector(`[data-translation-offer-${name}]`);
    expect(part('activate')?.getAttribute('aria-label')).toBe('Activer, Toujours traduire cette conversation');
    const described = part('close')?.getAttribute('aria-describedby') ?? '';
    expect(thread.host.ownerDocument.getElementById(described)?.textContent).toBe('Toujours traduire cette conversation');
  });
});
