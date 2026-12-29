import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import type { DeclineReplyDeps } from '@/lib/calls/decline-reply';

import { CallDeclineSheet } from './call-decline-sheet';

/**
 * REFUSER AVEC UN MESSAGE (#8065) — la feuille de l'écran entrant : un
 * toucher sur une réponse rapide refuse l'appel et dépose le texte ; le texte
 * libre fait de même ; « Annuler » rend l'écran entrant intact.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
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

type Sent = Parameters<DeclineReplyDeps['send']>[0];

const mount = (options: { readonly canReply?: boolean } = {}) => {
  const events: string[] = [];
  const sent: Sent[] = [];
  let closed = 0;
  const deps: DeclineReplyDeps = {
    decline: () => events.push('decline'),
    send: (message) => {
      events.push('send');
      sent.push(message);
    },
    ...(options.canReply === undefined ? {} : { canReply: () => options.canReply === true }),
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <CallDeclineSheet call={{ conversationId: 'c-1', phase: { kind: 'incoming' } }} language="fr" deps={deps} onClose={() => (closed += 1)} />,
    );
  });
  return { events, sent, closed: () => closed };
};

/** La sortie de la coque partagée (`CALL_SHEET_EXIT_MS` = 180 ms) : on attend un peu plus, jamais moins. */
const afterExit = async (): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
  });
};

const buttonNamed = (name: string): HTMLButtonElement => {
  const found = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === name || button.getAttribute('aria-label') === name);
  if (found === undefined) throw new Error(`bouton introuvable : ${name}`);
  return found;
};

describe('CallDeclineSheet', () => {
  test('la feuille est peinte au jeton de surface d’appel (#8935)', () => {
    mount();
    expect(container.querySelector<HTMLElement>('[role="dialog"]')?.style.getPropertyValue('background')).toBe('var(--call-surface)');
  });

  test('propose les réponses rapides dans la langue du lecteur', () => {
    mount();
    const replies = Array.from(container.querySelectorAll('[data-call-decline-reply]')).map((node) => node.textContent?.trim());
    expect(replies).toEqual(['Je te rappelle.', 'Je suis en réunion.', 'Je ne peux pas parler pour l’instant.', 'Écris-moi, je te réponds vite.']);
    expect(container.querySelector('[role="dialog"]')?.getAttribute('aria-labelledby')).toBe('call-decline-title');
  });

  test('une réponse rapide refuse l’appel puis dépose son texte dans la conversation', async () => {
    const { events, sent, closed } = mount();
    act(() => buttonNamed('Je suis en réunion.').click());
    expect(events).toEqual(['decline', 'send']);
    expect(sent).toEqual([{ conversationId: 'c-1', content: 'Je suis en réunion.', language: 'fr' }]);
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });

  test('le texte libre part au bouton « Envoyer et refuser », qui reste inerte tant qu’il est vide', async () => {
    const { sent, closed } = mount();
    const send = buttonNamed('Envoyer et refuser');
    expect(send.disabled).toBe(true);
    const field = container.querySelector<HTMLInputElement>('[data-call-decline-custom]');
    if (field === null) throw new Error('champ libre absent');
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(field, 'Dans dix minutes');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(buttonNamed('Envoyer et refuser').disabled).toBe(false);
    act(() => {
      field.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(sent).toEqual([{ conversationId: 'c-1', content: 'Dans dix minutes', language: 'fr' }]);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });

  test('« Annuler » ferme la feuille sans refuser', async () => {
    const { events, closed } = mount();
    act(() => buttonNamed('Annuler').click());
    expect(events).toEqual([]);
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });
});

/**
 * LE RETOUR ANDROID REFERME LA FEUILLE (#8466) — dans la coque, le bouton
 * retour est un `popstate`. Sans `useBackDismiss`, la feuille restait ouverte
 * pendant que le retour faisait reculer la page sous l'écran d'appel.
 */
describe('CallDeclineSheet — le retour matériel', () => {
  test('popstate ⇒ la feuille part en mouvement sans refuser', async () => {
    const { events, closed } = mount();
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(events).toEqual([]);
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });

  test('ouverte ⇒ pose une entrée d’historique que le retour consomme', () => {
    mount();
    expect(typeof (window.history.state as { backDismiss?: unknown } | null)?.backDismiss).toBe('string');
  });
});


/**
 * #13171 — CONVERSATION VUE CHIFFRÉE DE BOUT EN BOUT : la feuille n'offre aucune
 * réponse (le web ne scelle pas), dit où écrire, et « Annuler » rend l'écran
 * entrant intact — rien n'est refusé, rien n'est envoyé.
 */
describe('CallDeclineSheet — conversation chiffrée de bout en bout', () => {
  test('aucune réponse offerte, la raison est dite, « Annuler » ne refuse rien', async () => {
    const { events, closed } = mount({ canReply: false });
    expect(container.querySelectorAll('[data-call-decline-reply]').length).toBe(0);
    expect(container.querySelector('[data-call-decline-custom]')).toBeNull();
    expect(container.querySelector('[data-call-decline-end-to-end]')?.textContent).toContain('chiffrée de bout en bout');
    act(() => buttonNamed('Annuler').click());
    expect(events).toEqual([]);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });
});

describe('la feuille de refus partage la coque CallSheet (#17572)', () => {
  test('racine, voile et panneau portent les marques et les classes communes, sans mécanique de couche', () => {
    mount();
    const shell = container.querySelector('[data-call-decline]');
    expect(shell?.hasAttribute('data-call-sheet')).toBe(true);
    expect(shell?.hasAttribute('data-leaving')).toBe(false);
    for (const token of ['fixed', 'inset-0', 'z-[220]', 'flex', 'items-end', 'justify-center', 'sm:items-center']) expect(shell?.className.split(' ') ?? []).toContain(token);

    const scrim = container.querySelector<HTMLElement>('[data-call-sheet-scrim]');
    expect(scrim?.getAttribute('aria-label')).toBe('Annuler');
    expect(scrim?.tabIndex).toBe(-1);
    expect(scrim?.style.background).toBe('var(--color-scrim)');
    expect(scrim?.className.split(' ') ?? []).toContain('absolute');

    const panel = container.querySelector<HTMLElement>('[data-call-sheet-panel]');
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.getAttribute('aria-modal')).toBe('true');
    expect(panel?.getAttribute('aria-labelledby')).toBe('call-decline-title');
    expect(panel?.style.background).toBe('var(--call-surface)');
    expect(panel?.style.color).toBe('var(--color-on-media)');
    for (const token of ['relative', 'flex', 'max-h-[85vh]', 'w-full', 'max-w-md', 'flex-col', 'gap-3', 'overflow-y-auto', 'rounded-t-card', 'p-4', 'pb-safe', 'sm:rounded-card']) expect(panel?.className.split(' ') ?? []).toContain(token);
    expect(container.querySelectorAll('[data-layer-motion]').length).toBe(0);
    expect(panel?.hasAttribute('inert')).toBe(false);
  });

  test('le voile part en mouvement : `data-leaving` sans `inert`, onClose différé', async () => {
    const { closed } = mount();
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-call-sheet-scrim]')?.click();
    });
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    expect(container.querySelector('[data-call-sheet-panel]')?.hasAttribute('inert')).toBe(false);
    expect(container.querySelector('[data-call-sheet-scrim]')?.hasAttribute('inert')).toBe(false);
    expect(closed()).toBe(0);
    await afterExit();
    expect(closed()).toBe(1);
  });

  test('en partant, le panneau reste touchable : une réponse touchée répond encore', async () => {
    const { events, closed } = mount();
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-call-sheet-scrim]')?.click();
    });
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    act(() => buttonNamed('Je te rappelle.').click());
    expect(events).toEqual(['decline', 'send']);
    await afterExit();
    expect(closed()).toBe(1);
  });

  test('l’appelant raccroche pendant qu’on choisit : la feuille repart d’elle-même, sans rien envoyer', async () => {
    const { events, closed } = mount();
    const deps: DeclineReplyDeps = { decline: () => events.push('decline'), send: () => events.push('send') };
    let gone = 0;
    act(() => root.render(<CallDeclineSheet call={{ conversationId: 'c-1', phase: { kind: 'ended', reason: 'remote', detail: null } }} language="fr" deps={deps} onClose={() => (gone += 1)} />));
    expect(container.querySelector('[data-call-sheet]')?.hasAttribute('data-leaving')).toBe(true);
    await afterExit();
    expect(gone).toBe(1);
    expect(closed()).toBe(0);
    expect(events).toEqual([]);
  });

  test('une réponse toute prête s’enfonce et vibre légèrement', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    mount();
    const row = container.querySelector<HTMLButtonElement>('[data-call-decline-reply]');
    expect(row?.className.split(' ')).toContain('call-press');
    act(() => row?.click());
    expect(cues).toEqual(['light']);
    installHapticsDriver(null);
  });
});
