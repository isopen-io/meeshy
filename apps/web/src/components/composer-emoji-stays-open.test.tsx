import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { EXTENDED_REACTIONS } from '@/lib/view/message-actions';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { Composer } from './composer';

/**
 * L'EMOJI S'ÉCRIT D'UN CLIC ET LA FEUILLE RESTE OUVERTE (#23058, prospection « Ajouter sans naviguer ») — on en écrit
 * plusieurs d'affilée, chacun après le précédent, comme dans la grille en ligne d'iOS ; et le GIF n'a plus de tuile :
 * il est une puce de la feuille des stickers.
 */
describe('Composer — l’emoji reste ouvert, le GIF quitte le tiroir (#23058)', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeAll(async () => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    await loadInterfaceCatalog('fr');
  });

  afterAll(async () => {
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  let container: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  const mount = () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<Composer onSend={() => {}} />);
    });
    return container;
  };

  const flush = async (condition?: () => boolean): Promise<void> => {
    const limite = Date.now() + 3000;
    for (;;) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
      });
      if (condition === undefined || condition() || Date.now() >= limite) return;
    }
  };

  const openDrawer = async (el: HTMLElement) => {
    act(() => {
      el.querySelector<HTMLButtonElement>('[aria-label="Ouvrir le menu des pièces jointes"]')!.click();
    });
    await flush(() => el.querySelector('[data-composer-panel]') !== null);
  };

  const emojiButton = (emoji: string) => document.querySelector<HTMLButtonElement>(`[data-emoji-picker] button[aria-label="${emoji}"]`);

  test('le tiroir n’a plus de tuile GIF', async () => {
    const el = mount();
    await openDrawer(el);

    expect(el.querySelector('[data-composer-source="gif"]')).toBeNull();
    expect(el.querySelector('[data-composer-source="emoji"]')).not.toBeNull();
  });

  test('deux emojis s’écrivent d’affilée sans rouvrir la feuille, chacun après le précédent', async () => {
    const el = mount();
    const field = el.querySelector<HTMLTextAreaElement>('textarea')!;
    await act(async () => {
      field.value = 'Salut ';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await openDrawer(el);
    act(() => {
      el.querySelector<HTMLButtonElement>('[data-composer-source="emoji"]')!.click();
    });
    const first = EXTENDED_REACTIONS[0] ?? '';
    const second = EXTENDED_REACTIONS[1] ?? '';
    await flush(() => emojiButton(first) !== null);

    act(() => emojiButton(first)!.click());
    await flush();
    expect(emojiButton(second)).not.toBeNull();
    act(() => emojiButton(second)!.click());
    await flush();

    expect(field.value).toBe(`Salut ${first}${second}`);
    expect(document.querySelector('[data-emoji-picker]')).not.toBeNull();
  });
});
