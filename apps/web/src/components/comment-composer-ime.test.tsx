import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentComposer, type CommentComposerResult } from './comment-composer';

/**
 * ENTRÉE ET MÉTHODE DE SAISIE DANS LE COMPOSEUR DE COMMENTAIRE (#21151, site
 * unique #20752) : avec un clavier japonais, chinois ou coréen, Entrée CONFIRME
 * le candidat de conversion. Elle n'envoie pas le commentaire ; l'Entrée
 * ordinaire envoie, Maj+Entrée saute une ligne.
 */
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

const mounted: { readonly root: Root; readonly el: HTMLDivElement }[] = [];

afterEach(async () => {
  await Promise.all(
    mounted.splice(0).map(async ({ root, el }) => {
      await act(async () => root.unmount());
      el.remove();
    }),
  );
  appQueryClient.clear();
});

const enter = (over: { readonly isComposing?: boolean; readonly keyCode?: number; readonly shiftKey?: boolean } = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
    isComposing: over.isComposing ?? false,
    shiftKey: over.shiftKey ?? false,
  });
  Object.defineProperty(event, 'keyCode', { value: over.keyCode ?? 13 });
  return event;
};

async function composing(text: string): Promise<{ readonly field: HTMLTextAreaElement; readonly sent: string[] }> {
  const sent: string[] = [];
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () =>
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <CommentComposer
          language="fr"
          canWrite
          onSend={async (content): Promise<CommentComposerResult> => {
            sent.push(content);
            return { ok: true };
          }}
        />
      </QueryClientProvider>,
    ),
  );
  const field = el.querySelector('textarea');
  if (field === null) throw new Error('Aucun champ');
  await act(async () => {
    field.focus();
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { field, sent };
}

const press = async (field: HTMLTextAreaElement, event: KeyboardEvent) => {
  await act(async () => {
    field.dispatchEvent(event);
  });
  await act(async () => {});
};

describe('CommentComposer — Entrée et méthode de saisie (#21151)', () => {
  test('l’Entrée qui confirme un candidat de conversion n’envoie pas le commentaire', async () => {
    const { field, sent } = await composing('こんにち');
    await press(field, enter({ isComposing: true, keyCode: 229 }));
    expect(sent).toEqual([]);
    expect(field.value).toBe('こんにち');
  });

  test('Safari : composition déjà close, touche encore à 229 — le commentaire ne part pas', async () => {
    const { field, sent } = await composing('こんにち');
    await press(field, enter({ isComposing: false, keyCode: 229 }));
    expect(sent).toEqual([]);
    expect(field.value).toBe('こんにち');
  });

  test('Maj+Entrée n’envoie pas', async () => {
    const { field, sent } = await composing('bonjour');
    await press(field, enter({ shiftKey: true }));
    expect(sent).toEqual([]);
  });

  test('l’Entrée ordinaire envoie, une fois', async () => {
    const { field, sent } = await composing('こんにちは');
    await press(field, enter());
    expect(sent).toEqual(['こんにちは']);
  });
});
