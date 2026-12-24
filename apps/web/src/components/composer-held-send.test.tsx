import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { pendingAttachmentOf, type PendingAttachment } from '@/lib/send/attachments';
import type { ComposeProtection } from '@/lib/send/compose-protection';
import type { DraftPiecesPort } from '@/lib/view/use-draft-pieces';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Composer } from './composer';

/**
 * L'ENVOI RETENU PAR L'INVITE AU PREMIER VOCAL (#16352) — le composeur garde
 * tout tant que la question est ouverte : une page fermée entre-temps rend le
 * vocal au rechargement, et rien ne part deux fois.
 */
const voice = (): PendingAttachment => pendingAttachmentOf(new File([new Uint8Array([1])], 'vocal.webm', { type: 'audio/webm', lastModified: 1 }));

function rig(kept: readonly PendingAttachment[]) {
  const saves: string[][] = [];
  const sent: { readonly text: string; readonly pieces: readonly string[] }[] = [];
  const settle: { now: () => void; fail: () => void } = { now: () => undefined, fail: () => undefined };
  const port: DraftPiecesPort = {
    binding: 'u_ada\u0000c-1',
    load: async () => kept,
    save: async (pieces) => {
      saves.push(pieces.map((one) => one.name));
      return 'kept';
    },
  };
  const beforeSend = {
    warm: () => undefined,
    settle: () =>
      new Promise<void>((resolve, reject) => {
        settle.now = resolve;
        settle.fail = () => reject(new Error('panne'));
      }),
  };
  const elementOf = (binding = 'u_ada\u0000c-1', protection: ComposeProtection = {}) => (
    <Composer
      onSend={({ text, attachments }) => sent.push({ text, pieces: attachments.map((one) => one.name) })}
      draft={{ text: 'Écoute ça', language: 'fr', protection }}
      draftPieces={{ ...port, binding }}
      beforeSend={beforeSend}
    />
  );
  return { saves, sent, settle, element: elementOf(), elementOf };
}

describe('Composer — l’envoi retenu garde le vocal', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterAll(async () => {
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const flush = () =>
    act(async () => {
      for (let i = 0; i < 4; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });

  const mountWith = async (element: ReactElement) => {
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    act(() => root.render(element));
    await flush();
  };

  const pressSend = async () => {
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Envoyer"]')!.click());
    await flush();
  };
  const field = () => container.querySelector<HTMLTextAreaElement>('[aria-label="Écrire un message"]')!;

  test('question ouverte : rien ne part, le texte et le vocal restent au composeur et au brouillon', async () => {
    const { saves, sent, element } = rig([voice()]);
    await mountWith(element);
    await pressSend();
    await pressSend();

    expect(sent).toEqual([]);
    expect(field().value).toBe('Écoute ça');
    expect(container.querySelector('[aria-label="Supprimer vocal.webm"]')).not.toBeNull();
    expect(saves).not.toContainEqual([]);
  });

  test('question réglée : le message part une seule fois, et le brouillon se vide', async () => {
    const { saves, sent, settle, element } = rig([voice()]);
    await mountWith(element);
    await pressSend();
    await pressSend();
    settle.now();
    await flush();

    expect(sent).toEqual([{ text: 'Écoute ça', pieces: ['vocal.webm'] }]);
    expect(field().value).toBe('');
    expect(saves.at(-1)).toEqual([]);
  });

  test('vue unique, que le brouillon ne garde pas : rien ne se retient, le vocal part aussitôt', async () => {
    const { sent, elementOf } = rig([voice()]);
    await mountWith(elementOf('u_ada\u0000c-1', { viewOnce: true }));
    await pressSend();

    expect(sent).toEqual([{ text: 'Écoute ça', pieces: ['vocal.webm'] }]);
  });

  test('question en panne : le message part quand même', async () => {
    const { sent, settle, element } = rig([voice()]);
    await mountWith(element);
    await pressSend();
    settle.fail();
    await flush();

    expect(sent).toHaveLength(1);
  });

  test('fil quitté pendant la question : rien ne part d’ici, et le fil rouvert n’envoie qu’une fois', async () => {
    const { saves, sent, settle, element } = rig([voice()]);
    await mountWith(element);
    await pressSend();
    act(() => root.render(null));
    settle.now();
    await flush();
    expect(sent).toEqual([]);
    expect(saves).not.toContainEqual([]);

    act(() => root.render(element));
    await flush();
    await pressSend();
    settle.now();
    await flush();
    expect(sent).toHaveLength(1);
  });

  test('un autre compte prend le composeur pendant la question : rien ne part sous son nom', async () => {
    const { sent, settle, element, elementOf } = rig([voice()]);
    await mountWith(element);
    await pressSend();
    act(() => root.render(elementOf('u_bob\u0000c-1')));
    settle.now();
    await flush();
    expect(sent).toEqual([]);
  });
});
