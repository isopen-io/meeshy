import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { COMPOSE_DETECT_DEBOUNCE_MS } from '@/lib/view/use-compose-language';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentComposer } from './comment-composer';

/** La langue d'un commentaire (#26317) : celle de l'interface, modifiable, et la même question qu'un message. */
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

let root: Root | null = null;
let el: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  el.remove();
  appQueryClient.clear();
});

type Sent = { readonly content: string; readonly language: string | undefined };

async function mount(): Promise<Sent[]> {
  const sent: Sent[] = [];
  el = document.createElement('div');
  document.body.appendChild(el);
  const mounted = createRoot(el);
  root = mounted;
  await act(async () =>
    mounted.render(
      <QueryClientProvider client={appQueryClient}>
        <CommentComposer
          language="fr"
          canWrite
          onSend={async (content, _pending, _report, how) => {
            sent.push({ content, language: how?.language });
            return { ok: true };
          }}
        />
      </QueryClientProvider>,
    ),
  );
  return sent;
}

const field = () => el.querySelector<HTMLTextAreaElement>('[data-comment-field]')!;
const settle = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const write = async (text: string) => {
  await act(async () => {
    field().value = text;
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle(COMPOSE_DETECT_DEBOUNCE_MS + 60);
};
const send = async () => {
  await act(async () => el.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await settle(200);
};

const ENGLISH = 'What do you think about the new version of this?';

describe('la langue d’un commentaire', () => {
  test('la pastille de langue n’est là qu’avec un texte', async () => {
    await mount();
    expect(el.querySelector('[data-composer-language]')).toBeNull();
    await write('Merci beaucoup');
    expect(el.querySelector('[data-composer-language="fr"]')).not.toBeNull();
  });

  test('un texte français part en français, sans question', async () => {
    const sent = await mount();
    await write('Je pense que c’est une très bonne idée pour nous');
    await send();
    expect(sent).toEqual([{ content: 'Je pense que c’est une très bonne idée pour nous', language: 'fr' }]);
  });

  test('un texte anglais demande, puis part dans la langue choisie', async () => {
    const sent = await mount();
    await write(ENGLISH);
    await send();
    expect(sent).toEqual([]);
    expect(el.querySelector('[data-compose-language-question] h2')?.textContent).toBe('Ce texte semble être en anglais.');
    await act(async () => el.querySelector<HTMLButtonElement>('[data-compose-language-answer="detected"]')!.click());
    expect(sent).toEqual([{ content: ENGLISH, language: 'en' }]);
  });
});
