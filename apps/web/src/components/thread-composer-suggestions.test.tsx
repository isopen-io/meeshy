import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { APP_PREFERENCES_QUERY_KEY } from '@/lib/api/me-keys';
import { appQueryClient } from '@/lib/api/query-client';
import type { Conversation, Message } from '@/lib/api/types';
import type { SafeStorage } from '@/lib/storage';
import { composerFoldMemory } from '@/lib/view/composer-fold-memory';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Composer } from './composer';
import { ThreadComposerChrome } from './thread-composer-chrome';
import type { SuggestedRepliesSource } from './suggested-replies-row';

/**
 * LES RÉPONSES SUGGÉRÉES DANS L'HABILLAGE DU COMPOSER (#22910) — montées au-dessus de la
 * barre par `ThreadComposerChrome`, jamais par `Composer`. Mesuré avec le VRAI composer :
 * la rangée paraît sur un champ vide, disparaît à la frappe, et une puce touchée se pose
 * dans le champ sans rien envoyer.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

/* La rangée arrive par un `import()` dynamique (`ThreadComposerChrome`) : sans préchargement,
   le premier témoin course contre la transpilation du chunk, et la perd sur une machine chargée. */
beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await import('./suggested-replies-row');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  appQueryClient.removeQueries({ queryKey: APP_PREFERENCES_QUERY_KEY });
});

const disk = (): SafeStorage => {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
};

const incoming = {
  id: 'm1',
  conversationId: 'c-suggest',
  senderId: 'u-awa',
  content: 'Tu viens au cinéma ce soir ?',
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  translations: [],
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  isEncrypted: false,
  createdAt: new Date('2026-12-26T09:00:00Z'),
} as unknown as Message;

const source: Omit<SuggestedRepliesSource, 'enabled'> = {
  conversation: { id: 'c-suggest', type: 'direct', memberCount: 2 } as unknown as Conversation,
  messages: [incoming],
  viewer: { id: 'u-me', handle: 'moi' },
  readerLanguage: 'fr',
  displayLanguages: ['fr'],
  anchorShown: true,
  encryptionMode: null,
};

/** Le réglage tel que le cache du compte le tient. */
const setAccountSetting = (enabled: boolean): void => {
  appQueryClient.setQueryData(APP_PREFERENCES_QUERY_KEY, { suggestedRepliesEnabled: enabled });
};

const chipsOf = (host: ParentNode): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>('[data-suggested-replies] button')];
const fieldOf = (host: ParentNode): HTMLTextAreaElement => host.querySelector<HTMLTextAreaElement>('[aria-label="Écrire un message"]')!;

const settleFully = async (): Promise<void> => {
  for (let turn = 0; turn < 4; turn += 1) await mounter.settle();
};

const screen = (onSend: () => void) => (
  <ThreadComposerChrome fold={{ conversationId: 'c-suggest', memory: composerFoldMemory(disk()) }} suggestions={source}>
    <Composer onSend={onSend} />
  </ThreadComposerChrome>
);

const mount = async (onSend: () => void) => {
  const host = await mounter.mount(screen(onSend));
  await settleFully();
  return host;
};

describe('les réponses suggérées au-dessus du composer', () => {
  test('sur un champ vide, la rangée se montre au-dessus de la barre', async () => {
    const host = await mount(() => {});
    expect(chipsOf(host).length).toBeGreaterThanOrEqual(2);
    const region = host.querySelector('[data-suggested-replies]');
    expect(region?.compareDocumentPosition(fieldOf(host)) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test('la première frappe l’efface', async () => {
    const host = await mount(() => {});
    act(() => {
      fieldOf(host).value = 'J';
      fieldOf(host).dispatchEvent(new Event('input', { bubbles: true }));
    });
    await settleFully();
    expect(chipsOf(host)).toEqual([]);
  });

  test('toucher une puce pose son texte dans le champ, sans rien envoyer', async () => {
    let sent = 0;
    const host = await mount(() => {
      sent += 1;
    });
    const chip = chipsOf(host)[0];
    const text = chip?.textContent ?? '';
    expect(text).not.toBe('');
    await mounter.click(chip ?? null);
    await settleFully();
    expect(fieldOf(host).value).toBe(text);
    expect(sent).toBe(0);
    expect(chipsOf(host)).toEqual([]);
  });

  test('sans source, l’habillage ne monte aucune rangée', async () => {
    const host = await mounter.mount(
      <ThreadComposerChrome fold={{ conversationId: 'c-suggest', memory: composerFoldMemory(disk()) }}>
        <Composer onSend={() => {}} />
      </ThreadComposerChrome>,
    );
    await settleFully();
    expect(host.querySelector('[data-suggested-replies]')).toBeNull();
  });
});

/* Les témoins comparent des COMPTES, jamais des éléments : un `toEqual([])` qui échoue sur des
   nœuds happy-dom fait imprimer leur graphe entier, et le processus meurt faute de mémoire.
   Le réglage se coupe dans le cache du compte (#22911), là où l'habillage le lit : le témoin
   dit que la rangée ouverte s'éteint, pas seulement qu'une prop se propage. */
describe('le réglage « Réponses suggérées » du compte (#22911)', () => {
  test('coupé : aucune puce sur un champ vide', async () => {
    setAccountSetting(false);
    const host = await mount(() => {});
    expect(chipsOf(host).length).toBe(0);
  });

  test('activé : les puces restent offertes', async () => {
    setAccountSetting(true);
    const host = await mount(() => {});
    expect(chipsOf(host).length).toBeGreaterThanOrEqual(2);
  });

  test('coupé pendant que la conversation est ouverte : les puces disparaissent aussitôt ; rallumé, elles reviennent', async () => {
    const host = await mount(() => {});
    expect(chipsOf(host).length).toBeGreaterThanOrEqual(2);
    act(() => setAccountSetting(false));
    await settleFully();
    expect(chipsOf(host).length).toBe(0);
    act(() => setAccountSetting(true));
    await settleFully();
    expect(chipsOf(host).length).toBeGreaterThanOrEqual(2);
  });
});
