import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { pendingAttachmentOf, type PendingAttachment } from '@/lib/send/attachments';
import type { ComposeProtection } from '@/lib/send/compose-protection';
import type { DraftPiecesOutcome } from '@/lib/send/draft-pieces';
import type { DraftPiecesPort } from '@/lib/view/use-draft-pieces';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Composer } from './composer';

/**
 * LE COMPOSEUR REPREND LES PIÈCES DE SON BROUILLON (#24425) — le port
 * (`useDraftPiecesPort`, posé par le fil) lit et range ; ce témoin le double
 * pour mesurer ce que le COMPOSEUR en fait : quand il reprend, quand il range,
 * ce qu'il dit, et ce qu'il lâche quand le lecteur change.
 */

type Saved = { readonly pieces: readonly string[]; readonly protection: ComposeProtection };

type FakePort = DraftPiecesPort & {
  readonly saves: Saved[];
  readonly resolveLoad: (pieces: readonly PendingAttachment[]) => void;
};

function fakePort(binding: string, outcome: DraftPiecesOutcome = 'kept'): FakePort {
  const saves: Saved[] = [];
  let resolveLoad: (pieces: readonly PendingAttachment[]) => void = () => undefined;
  const loaded = new Promise<readonly PendingAttachment[]>((resolve) => {
    resolveLoad = resolve;
  });
  return {
    binding,
    saves,
    resolveLoad: (pieces) => resolveLoad(pieces),
    load: () => loaded,
    save: async (pieces, protection) => {
      saves.push({ pieces: pieces.map((piece) => piece.name), protection });
      return outcome;
    },
  };
}

const piece = (name: string, type: string) => pendingAttachmentOf(new File([new Uint8Array([1, 2])], name, { type, lastModified: name.length }));

describe('Composer — les pièces du brouillon reviennent après un rechargement (#24425)', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeAll(() => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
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

  const flush = async (condition?: () => boolean): Promise<void> => {
    const limite = Date.now() + 2000;
    for (;;) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
      });
      if (condition === undefined || condition() || Date.now() >= limite) return;
    }
  };

  const render = (port: DraftPiecesPort, text = 'Les photos de samedi') => {
    act(() => {
      root.render(<Composer onSend={() => {}} draft={{ text, language: 'fr', protection: {} }} draftPieces={port} />);
    });
  };

  const mount = (port: DraftPiecesPort, text?: string) => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    render(port, text);
    return container;
  };

  const removeLabels = (el: HTMLElement) => [...el.querySelectorAll('[aria-label^="Supprimer "]')].map((node) => node.getAttribute('aria-label'));
  const fieldOf = (el: HTMLElement) => el.querySelector<HTMLTextAreaElement>('[aria-label="Écrire un message"]')!;

  const pick = async (el: HTMLElement, file: File) => {
    act(() => {
      el.querySelector<HTMLButtonElement>('[aria-label^="Ouvrir le menu des pièces jointes"]')!.click();
    });
    await flush(() => el.querySelector('[aria-label="Choisir un fichier"]') !== null);
    const input = el.querySelector<HTMLInputElement>('[aria-label="Choisir un fichier"]')!;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    act(() => {
      Object.defineProperty(input, 'files', { value: transfer.files, configurable: true });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
  };

  test('au rechargement, les pièces reviennent dans leur ordre, sous leur légende', async () => {
    const port = fakePort('u_ada\u0000c-1');
    const el = mount(port);

    port.resolveLoad([piece('plage.jpg', 'image/jpeg'), piece('notes.pdf', 'application/pdf')]);
    await flush(() => removeLabels(el).length === 2);

    expect(removeLabels(el)).toEqual(['Supprimer plage.jpg', 'Supprimer notes.pdf']);
    expect(fieldOf(el).value).toBe('Les photos de samedi');
    expect(el.querySelector('[aria-label="Ouvrir le menu des pièces jointes, 2 jointes"]')).not.toBeNull();
  });

  test('rien n’est rangé avant que la lecture ait rendu, et relire ne réécrit pas ce qui vient d’être lu', async () => {
    const port = fakePort('u_ada\u0000c-1');
    const el = mount(port);
    await flush();

    expect(port.saves).toEqual([]);

    port.resolveLoad([piece('plage.jpg', 'image/jpeg')]);
    await flush(() => removeLabels(el).length === 1);
    await flush();

    expect(port.saves).toEqual([]);
  });

  test('une pièce ajoutée est rangée avec celles d’avant, à la suite', async () => {
    const port = fakePort('u_ada\u0000c-1');
    const el = mount(port);
    port.resolveLoad([piece('plage.jpg', 'image/jpeg')]);
    await flush(() => removeLabels(el).length === 1);

    await pick(el, new File([new Uint8Array([5])], 'devis.pdf', { type: 'application/pdf' }));
    await flush(() => port.saves.at(-1)?.pieces.length === 2);

    expect(port.saves.at(-1)?.pieces).toEqual(['plage.jpg', 'devis.pdf']);
  });

  test('l’envoi vide la sélection, et la sélection vide est rangée — le brouillon est purgé', async () => {
    const port = fakePort('u_ada\u0000c-1');
    const el = mount(port);
    port.resolveLoad([piece('plage.jpg', 'image/jpeg')]);
    await flush(() => removeLabels(el).length === 1);

    act(() => {
      el.querySelector<HTMLButtonElement>('[aria-label="Envoyer"]')!.click();
    });
    await flush(() => port.saves.at(-1)?.pieces.length === 0);

    expect(port.saves.at(-1)?.pieces).toEqual([]);
    expect(removeLabels(el)).toEqual([]);
  });

  test('trop lourd pour être gardé : le composeur le DIT, et le texte reste', async () => {
    const port = fakePort('u_ada\u0000c-1', 'too-heavy');
    const el = mount(port);
    port.resolveLoad([]);
    await flush();

    await pick(el, new File([new Uint8Array([5])], 'film.mp4', { type: 'video/mp4' }));
    await flush(() => (el.textContent ?? '').includes('trop lourdes pour être gardées'));

    expect(el.textContent).toContain('Pièces jointes trop lourdes pour être gardées sur l’appareil');
    expect(fieldOf(el).value).toBe('Les photos de samedi');
    expect(removeLabels(el)).toEqual(['Supprimer film.mp4']);
  });

  test('la protection armée voyage avec ce qui est rangé : le magasin la juge', async () => {
    const port = fakePort('u_ada\u0000c-1');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<Composer onSend={() => {}} draft={{ text: '', language: 'fr', protection: { viewOnce: true } }} draftPieces={port} />);
    });
    port.resolveLoad([piece('plage.jpg', 'image/jpeg')]);
    await flush(() => port.saves.length > 0);

    expect(port.saves.at(-1)?.protection.viewOnce).toBe(true);
  });

  test('le lecteur change (autre compte) : ses pièces en mémoire sont lâchées, jamais rangées sous l’autre', async () => {
    const ada = fakePort('u_ada\u0000c-1');
    const el = mount(ada);
    ada.resolveLoad([piece('plage.jpg', 'image/jpeg')]);
    await flush(() => removeLabels(el).length === 1);

    const bob = fakePort('u_bob\u0000c-1');
    render(bob);
    await flush();

    expect(removeLabels(el)).toEqual([]);
    expect(bob.saves).toEqual([]);

    bob.resolveLoad([]);
    await flush();

    expect(bob.saves.flatMap((saved) => saved.pieces)).not.toContain('plage.jpg');
    expect(removeLabels(el)).toEqual([]);
  });

  test('aller-retour de compte avant que l’autre ait lu : le brouillon du premier n’est jamais effacé', async () => {
    const ada = fakePort('u_ada\u0000c-1');
    const el = mount(ada);
    ada.resolveLoad([piece('plage.jpg', 'image/jpeg')]);
    await flush(() => removeLabels(el).length === 1);

    render(fakePort('u_bob\u0000c-1'));
    await flush();
    render(ada);
    await flush(() => removeLabels(el).length === 1);

    expect(ada.saves).toEqual([]);
    expect(removeLabels(el)).toEqual(['Supprimer plage.jpg']);
  });

  test('la conversation servie e2ee après coup : le port neuf rejuge ce qui est rangé, même sans nouvelle pièce', async () => {
    const clear = fakePort('u_ada\u0000c-1');
    const el = mount(clear);
    clear.resolveLoad([piece('plage.jpg', 'image/jpeg')]);
    await flush(() => removeLabels(el).length === 1);

    const sealed = fakePort('u_ada\u0000c-1', 'withheld');
    render(sealed);
    await flush(() => sealed.saves.length > 0);

    expect(sealed.saves).toEqual([{ pieces: ['plage.jpg'], protection: {} }]);
  });

  test('sans port (commentaire, aperçu), le composeur ne range rien et ne lit rien', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<Composer onSend={() => {}} />);
    });
    await flush();

    expect(removeLabels(container)).toEqual([]);
  });
});
