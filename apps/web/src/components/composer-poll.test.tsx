import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';
import { loadPollCatalog } from '@/lib/i18n-poll-catalog';
import { pollComposeSourceStore, usePublishPollComposeSource } from '@/lib/polls/poll-compose-source';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { usePollComposer } from './composer-poll';

/**
 * #12639 — LE FIL PUBLIE OÙ UN SONDAGE PEUT PARTIR, LE COMPOSEUR S'Y ABONNE.
 * Jamais en bout en bout (la passerelle refuse `POLL_E2EE_UNSUPPORTED`, et la
 * question y partirait en clair) ; hors d'un fil, aucune tuile.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await loadPollCatalog('fr');
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let root: Root | undefined;

afterEach(() => {
  if (root !== undefined) act(() => root?.unmount());
  root = undefined;
  endToEndRegimeLedger.getState().reset();
  pollComposeSourceStore.setState({ conversationId: null });
  document.body.replaceChildren();
});

const render = (node: Parameters<Root['render']>[0]) => {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>));
  return container;
};

function Publisher({ conversationId, encryptionMode }: { readonly conversationId: string; readonly encryptionMode: string | null }) {
  usePublishPollComposeSource({ conversationId, encryptionMode });
  return null;
}

describe('usePublishPollComposeSource', () => {
  test('une conversation en clair publie sa source, retirée au démontage', () => {
    render(<Publisher conversationId="c-a" encryptionMode={null} />);
    expect(pollComposeSourceStore.getState().conversationId).toBe('c-a');
    act(() => root?.unmount());
    root = undefined;
    expect(pollComposeSourceStore.getState().conversationId).toBeNull();
  });

  test('une conversation chiffrée de bout en bout ne publie rien', () => {
    render(<Publisher conversationId="c-a" encryptionMode="e2ee" />);
    expect(pollComposeSourceStore.getState().conversationId).toBeNull();
  });

  test('une conversation que ce navigateur a VUE chiffrée ne publie rien, même servie en clair', () => {
    endToEndRegimeLedger.getState().learnEndToEnd('c-a');
    render(<Publisher conversationId="c-a" encryptionMode={null} />);
    expect(pollComposeSourceStore.getState().conversationId).toBeNull();
  });
});

describe('usePollComposer', () => {
  function Host() {
    const poll = usePollComposer({ onOpen: () => undefined });
    return (
      <>
        {poll.tile === undefined ? null : (
          <button type="button" data-tile="" aria-label={poll.tile.action} onClick={poll.tile.onRequest}>
            {poll.tile.label}
          </button>
        )}
        {poll.sheet}
      </>
    );
  }

  test('hors d’un fil qui l’admet, aucune tuile', () => {
    const container = render(<Host />);
    expect(container.querySelector('[data-tile]')).toBeNull();
  });

  test('dans un fil qui l’admet, la tuile se dit « Sondage » et ouvre la feuille de composition', async () => {
    pollComposeSourceStore.setState({ conversationId: 'c-a' });
    const container = render(<Host />);
    expect(container.querySelector('[data-tile]')?.textContent).toBe('Sondage');
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-tile]')?.click();
      await import('./poll-compose-sheet');
    });
    for (let tries = 0; tries < 100 && document.querySelector('[data-poll-compose]') === null; tries += 1) {
      await act(() => new Promise((r) => setTimeout(r, 10)));
    }
    expect(document.querySelector('[data-poll-compose]')).not.toBeNull();
  });
});
