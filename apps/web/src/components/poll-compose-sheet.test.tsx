import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadPollCatalog, translatePoll } from '@/lib/i18n-poll-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ComposerAttachmentPanel } from './composer-attachment-panel';
import { PollComposeSheet } from './poll-compose-sheet';

/**
 * COMPOSER UN SONDAGE (#12639) — la tuile « Sondage » du tiroir n'existe que
 * si l'hôte sait en composer un (loi 4) ; la feuille prend une question, de
 * deux à dix options et deux réglages, et n'envoie que ce que la passerelle
 * acceptera.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  await Promise.all([loadPollCatalog('fr'), loadInterfaceCatalog('fr')]);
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
  document.body.replaceChildren();
});

const render = (node: Parameters<Root['render']>[0]): HTMLDivElement => {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(node));
  return container;
};

const panelProps = {
  onPickPhotos: () => {},
  onPickCamera: () => {},
  onPickFile: () => {},
  onRequestLocation: () => {},
  onRequestEmoji: () => {},
  onStartVoice: () => {},
  canRecord: false,
  canLocate: false,
};

describe('la tuile « Sondage » du tiroir', () => {
  test('présente seulement quand l’hôte sait composer un sondage, et son toucher l’ouvre', () => {
    const without = render(<ComposerAttachmentPanel {...panelProps} />);
    expect(without.querySelector('[data-composer-source="poll"]')).toBeNull();
    act(() => root?.unmount());
    let requested = 0;
    const withPoll = render(<ComposerAttachmentPanel {...panelProps} poll={{ label: 'Sondage', action: 'Créer un sondage', onRequest: () => (requested += 1) }} />);
    const tile = withPoll.querySelector<HTMLButtonElement>('[data-composer-source="poll"]');
    expect(tile?.getAttribute('aria-label')).toBe('Créer un sondage');
    act(() => tile?.click());
    expect(requested).toBe(1);
  });
});

function mountSheet(reply: (request: HttpRequest) => Promise<ApiResult<unknown>> = async () => ({ ok: true, data: { message: { id: 'm-1' }, poll: null } })) {
  const requests: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest): Promise<ApiResult<T>> => {
      requests.push(request);
      return (await reply(request)) as ApiResult<T>;
    },
  };
  let closed = 0;
  const container = render(
    <QueryClientProvider client={new QueryClient()}>
      <PollComposeSheet conversationId="c-a" language="fr" transport={transport} onClose={() => (closed += 1)} />
    </QueryClientProvider>,
  );
  return { container, requests, closed: () => closed };
}

const type = (field: HTMLInputElement | null, value: string) =>
  act(() => {
    if (field === null) throw new Error('champ absent');
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });

const field = (selector: string) => document.querySelector<HTMLInputElement>(selector);
const send = () => document.querySelector<HTMLButtonElement>('[data-poll-compose-send]');

describe('PollComposeSheet', () => {
  test('une question et deux options : le sondage part en POST, avec ses réglages, puis la feuille se ferme', async () => {
    const { requests, closed } = mountSheet(async () => ({
      ok: true,
      data: {
        message: { id: 'm-1' },
        poll: { pollId: 'p', messageId: 'm-1', conversationId: 'c-a', question: 'On dîne où ?', multipleChoice: true, anonymous: false, closesAt: null, closedAt: null, totalVoters: 0, options: [], myOptionIds: [] },
      },
    }));
    expect(send()?.disabled).toBe(true);
    type(field('[data-poll-compose-question]'), 'On dîne où ?');
    type(field('[data-poll-compose-option="0"]'), 'Ici');
    type(field('[data-poll-compose-option="1"]'), 'Là');
    act(() => field('[data-poll-compose-multiple]')?.click());
    expect(send()?.disabled).toBe(false);
    await act(async () => {
      send()?.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('POST');
    expect(requests[0]?.path).toBe('/api/v1/conversations/c-a/polls');
    expect(requests[0]?.body).toMatchObject({ question: 'On dîne où ?', options: ['Ici', 'Là'], multipleChoice: true, anonymous: false });
    expect(typeof (requests[0]?.body as { clientMessageId?: unknown }).clientMessageId).toBe('string');
    expect(closed()).toBe(1);
  });

  test('« Ajouter une option » ouvre un champ de plus, jusqu’à dix ; une option se retire au-delà de deux', () => {
    mountSheet();
    const add = () => document.querySelector<HTMLButtonElement>('[data-poll-compose-add]');
    act(() => add()?.click());
    expect(field('[data-poll-compose-option="2"]')).not.toBeNull();
    act(() => document.querySelector<HTMLButtonElement>('[data-poll-compose-remove="2"]')?.click());
    expect(field('[data-poll-compose-option="2"]')).toBeNull();
    expect(document.querySelector('[data-poll-compose-remove="1"]')).toBeNull();
    Array.from({ length: 8 }).forEach(() => act(() => add()?.click()));
    expect(document.querySelectorAll('[data-poll-compose-option]')).toHaveLength(10);
    expect(add()).toBeNull();
  });

  test('deux options identiques : rien ne part, et le doublon se dit', () => {
    mountSheet();
    type(field('[data-poll-compose-question]'), 'Où ?');
    type(field('[data-poll-compose-option="0"]'), 'Ici');
    type(field('[data-poll-compose-option="1"]'), 'ici');
    expect(send()?.disabled).toBe(true);
    expect(document.body.textContent).toContain(translatePoll('fr', 'poll.compose.duplicate'));
  });

  test('un refus de la passerelle se dit, la feuille reste ouverte avec le brouillon', async () => {
    const { closed } = mountSheet(async () => ({ ok: false, status: 409, error: 'x', code: 'POLL_E2EE_UNSUPPORTED' }));
    type(field('[data-poll-compose-question]'), 'Où ?');
    type(field('[data-poll-compose-option="0"]'), 'Ici');
    type(field('[data-poll-compose-option="1"]'), 'Là');
    await act(async () => {
      send()?.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(closed()).toBe(0);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(translatePoll('fr', 'poll.compose.refused'));
    expect(field('[data-poll-compose-question]')?.value).toBe('Où ?');
  });

  test('Annuler ferme sans rien envoyer', () => {
    const { requests, closed } = mountSheet();
    act(() => document.querySelector<HTMLButtonElement>('[data-poll-compose-cancel]')?.click());
    expect(closed()).toBe(1);
    expect(requests).toEqual([]);
  });
});
