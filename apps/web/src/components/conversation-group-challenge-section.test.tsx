import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { groupChallengeWeekQueryKey } from '@/lib/api/game-group-challenge';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { gamePrefs } from '@/lib/game/preferences';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ConversationGroupChallengeSection } from './conversation-group-challenge-section';

/**
 * **UN GROUPE VOIT SES TROIS DÉFIS DE LA SEMAINE ET EN CHOISIT UN EN UN GESTE** (#21069, client de #21062) —
 * la section de la feuille de détails : les défis proposés, le choix optimiste (le défi touché paraît choisi
 * avant la réponse, et revient en arrière sur refus), le refus dit avec sa raison, rien sous « Jeu masqué ».
 */

const CID = '65f0c0ffee0000000000abcd';
const WEEK = `GET /api/v1/me/game/group-challenges/${CID}`;
const CHOOSE = `POST /api/v1/me/game/group-challenges/${CID}/choose`;

const offer = (key: string, partTarget: number, commonTarget: number) => ({ key, partTarget, commonTarget });
const week = (overrides: Record<string, unknown> = {}) => ({
  weekKey: '2026-11-30',
  eligible: true,
  proposals: [offer('group-messages', 20, 60), offer('group-voice', 3, 9), offer('group-reactions', 10, 30)],
  chosen: null,
  ...overrides,
});

type Reply = ApiResult<unknown> | 'pending' | (() => Promise<ApiResult<unknown>>);

const transportOf = (replies: Readonly<Record<string, Reply>>) => {
  const calls: HttpRequest[] = [];
  const transport = (async () => ({ ok: false, status: 0, error: '' })) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    calls.push(req);
    const reply = replies[`${req.method} ${req.path}`];
    if (reply === 'pending') return new Promise(() => {});
    if (typeof reply === 'function') return reply();
    return reply ?? { ok: false, status: 404, error: `non prévu : ${req.method} ${req.path}` };
  }) as HttpTransport['request'];
  const deps: ConversationsDeps = { source: 'gateway', transport };
  return { deps, calls };
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  gamePrefs.set({ hidden: false });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
  /* L'événement `offline` d'un témoin met aussi le gestionnaire de TanStack Query hors ligne, et il le reste une fois
     le client démonté : le rendre, sans quoi les requêtes des fichiers suivants restent en pause. */
  window.dispatchEvent(new Event('online'));
  onlineManager.setOnline(true);
});

const settle = (ms = 10) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const until = async (check: () => boolean) => {
  for (let tries = 0; tries < 100 && !check(); tries += 1) await settle(20);
};

const mount = (replies: Readonly<Record<string, Reply>>, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => {
  const { deps, calls } = transportOf(replies);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <QueryClientProvider client={client}>
        <ConversationGroupChallengeSection conversationId={CID} deps={deps} />
      </QueryClientProvider>,
    );
  });
  return { calls, client };
};

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);
const $$ = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const text = (selector: string) => $(selector)?.textContent ?? '';
const click = (element: HTMLElement | null) => {
  if (element === null) throw new Error('élément introuvable');
  act(() => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

const served = (data: unknown): ApiResult<unknown> => ({ ok: true, data }) as ApiResult<unknown>;

describe('les trois défis de la semaine', () => {
  test('chacun dit son geste, la part de chacun et la cible du groupe', async () => {
    mount({ [WEEK]: served(week()) });
    await until(() => $$('[data-group-challenge-offer]').length === 3);
    expect(text('[data-group-challenge] h4')).toBe('Défi du groupe');
    expect($$('[data-group-challenge-offer]').map((node) => node.dataset.groupChallengeOffer)).toEqual(['group-messages', 'group-voice', 'group-reactions']);
    expect(text('[data-group-challenge-offer="group-voice"]')).toBe('Messages vocauxTa part : 3 · Ensemble : 9');
    expect($('[data-group-challenge-offer="group-voice"]')?.getAttribute('aria-label')).toBe('Choisir « Messages vocaux »');
  });

  test('un groupe de moins de trois membres ne voit rien', async () => {
    const { calls } = mount({ [WEEK]: served(week({ eligible: false, proposals: [] })) });
    await until(() => calls.length > 0);
    await settle(40);
    expect($('[data-group-challenge]')).toBeNull();
  });

  test('« Jeu masqué » : rien n’est demandé ni montré', async () => {
    gamePrefs.set({ hidden: true });
    const { calls } = mount({ [WEEK]: served(week()) });
    await settle(60);
    expect(calls.length).toBe(0);
    expect($('[data-group-challenge]')).toBeNull();
  });

  test('cache d’abord : une semaine déjà lue se peint sans attendre le réseau', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(groupChallengeWeekQueryKey(CID), { weekKey: '2026-11-30', eligible: true, proposals: [offer('group-voice', 3, 9)], chosen: null });
    mount({ [WEEK]: 'pending' }, client);
    await until(() => $('[data-group-challenge-offer="group-voice"]') !== null);
    expect($$('[data-group-challenge-offer]').length).toBe(1);
  });
});

describe('choisir en un geste', () => {
  test('le défi touché paraît choisi avant la réponse, puis tient', async () => {
    let answer: (value: ApiResult<unknown>) => void = () => undefined;
    const { calls } = mount({
      [WEEK]: served(week()),
      [CHOOSE]: () => new Promise<ApiResult<unknown>>((resolve) => (answer = resolve)),
    });
    await until(() => $('[data-group-challenge-offer="group-voice"]') !== null);
    click($('[data-group-challenge-offer="group-voice"]'));
    await until(() => $('[data-group-challenge-chosen]') !== null);
    expect(text('[data-group-challenge-chosen]')).toBe('Le défi de la semaineMessages vocauxEnsemble : 0 sur 9 · Ta part : 0 sur 3');
    expect($$('[data-group-challenge-offer]').length).toBe(0);
    const sent = calls.find((c) => c.method === 'POST');
    expect((sent?.body as { templateKey: string }).templateKey).toBe('group-voice');
    expect(typeof (sent?.body as { requestId: string }).requestId).toBe('string');
    await act(async () => answer(served(week({ chosen: offer('group-voice', 3, 9) }))));
    await settle();
    expect($('[data-group-challenge-chosen]')?.dataset.groupChallengeChosen).toBe('group-voice');
  });

  test('un refus revient en arrière et dit sa raison', async () => {
    mount({
      [WEEK]: served(week()),
      [CHOOSE]: { ok: false, status: 409, error: 'refusé', code: 'GROUP_CHALLENGE_NOT_ALLOWED', reason: 'not-offered' },
    });
    await until(() => $('[data-group-challenge-offer="group-voice"]') !== null);
    click($('[data-group-challenge-offer="group-voice"]'));
    await until(() => text('[data-group-challenge-feedback]') !== '');
    expect(text('[data-group-challenge-feedback]')).toBe('Ce défi n’est plus proposé cette semaine.');
    expect($$('[data-group-challenge-offer]').length).toBe(3);
    expect($('[data-group-challenge-chosen]')).toBeNull();
  });

  test('« déjà choisi » relit la semaine et montre le défi que le groupe a choisi', async () => {
    let reads = 0;
    mount({
      [WEEK]: async () => {
        reads += 1;
        return served(reads === 1 ? week() : week({ chosen: offer('group-reactions', 10, 30) }));
      },
      [CHOOSE]: { ok: false, status: 409, error: 'refusé', code: 'GROUP_CHALLENGE_NOT_ALLOWED', reason: 'already-chosen' },
    });
    await until(() => $('[data-group-challenge-offer="group-voice"]') !== null);
    click($('[data-group-challenge-offer="group-voice"]'));
    await until(() => $('[data-group-challenge-chosen]')?.dataset.groupChallengeChosen === 'group-reactions');
    expect($('[data-group-challenge-chosen]')?.dataset.groupChallengeChosen).toBe('group-reactions');
    expect(text('[data-group-challenge-feedback]')).toBe('Le groupe a déjà choisi son défi de la semaine.');
  });

  test('hors ligne : le choix ne part pas, et la section le dit', async () => {
    const { calls } = mount({ [WEEK]: served(week()) });
    await until(() => $('[data-group-challenge-offer="group-voice"]') !== null);
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await settle();
    expect(text('[data-group-challenge-offline]')).toBe('Hors ligne : reviens en ligne pour choisir.');
    expect(($('[data-group-challenge-offer="group-voice"]') as HTMLButtonElement | null)?.disabled).toBe(true);
    click($('[data-group-challenge-offer="group-voice"]'));
    await settle();
    expect(calls.filter((c) => c.method === 'POST').length).toBe(0);
  });
});

describe('l’avancée du défi de la semaine (#21154)', () => {
  const chosenWeek = (progress: Record<string, unknown> | null) => week({ chosen: offer('group-voice', 3, 9), progress });

  test('le groupe et ma part se lisent en une phrase, sans nommer personne', async () => {
    mount({ [WEEK]: served(chosenWeek({ total: 4, mine: 2, commonTarget: 9, done: false, sign: false })) });
    await until(() => $('[data-group-challenge-progress]') !== null);
    expect(text('[data-group-challenge-progress]')).toBe('Ensemble : 4 sur 9 · Ta part : 2 sur 3');
    expect($('[data-group-challenge-bar]')?.getAttribute('aria-hidden')).toBe('true');
    expect($('[data-group-challenge-bar] > span')?.style.width).toBe('44%');
    expect($('[data-group-challenge-done]')).toBeNull();
    expect($('[data-group-challenge-sign]')).toBeNull();
  });

  test('fini : le contributeur reçoit le signe', async () => {
    mount({ [WEEK]: served(chosenWeek({ total: 9, mine: 3, commonTarget: 9, done: true, sign: true })) });
    await until(() => $('[data-group-challenge-done]') !== null);
    expect(text('[data-group-challenge-done]')).toBe('Défi relevé ensemble\u00a0!');
    expect(text('[data-group-challenge-sign]')).toBe('Tes aïeux saluent ta part du défi.');
  });

  test('fini sans y avoir contribué : le défi relevé, rien de plus', async () => {
    mount({ [WEEK]: served(chosenWeek({ total: 9, mine: 0, commonTarget: 9, done: true, sign: false })) });
    await until(() => $('[data-group-challenge-done]') !== null);
    expect($('[data-group-challenge-sign]')).toBeNull();
  });

  test('une passerelle d’avant l’avancée : le défi choisi et ses cibles, sans avancée', async () => {
    mount({ [WEEK]: served(chosenWeek(null)) });
    await until(() => $('[data-group-challenge-chosen]') !== null);
    expect(text('[data-group-challenge-chosen]')).toBe('Le défi de la semaineMessages vocauxTa part : 3 · Ensemble : 9');
    expect($('[data-group-challenge-progress]')).toBeNull();
  });

  test('le défi tout juste choisi montre une avancée à zéro avant la réponse', async () => {
    mount({ [WEEK]: served(week()), [CHOOSE]: 'pending' });
    await until(() => $('[data-group-challenge-offer="group-voice"]') !== null);
    click($('[data-group-challenge-offer="group-voice"]'));
    await until(() => $('[data-group-challenge-progress]') !== null);
    expect(text('[data-group-challenge-progress]')).toBe('Ensemble : 0 sur 9 · Ta part : 0 sur 3');
  });
});
