import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';

import { AGENT_TOPICS_MAX } from '@meeshy/shared/types/agent-assistant-options';

import { AGENT_QUERY_KEY, type AgentState } from '@/lib/api/agent-assistant';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { loadAgentCatalog, translateAgent } from '@/lib/i18n-agent-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { AgentSection } from './settings-agent';
import { AgentEntrySection } from './settings-agent-entry';

/**
 * RÉGLAGES › AGENT MEESHY (#24284) — l'écran entier, branché sur un transport factice : ce qui se voit,
 * et ce qui part. Rien ne part vers l'IA avant un accord lu ; couper marche toujours.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click, type, settle, settleUntil } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadAgentCatalog('fr'), loadInterfaceCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(unmountAll);

const on: AgentState = {
  available: true,
  provider: 'anthropic',
  granted: true,
  policyVersion: '2026-12',
  conversationId: 'conv-agent',
  quota: { limit: 30, remaining: 12 },
  settings: { tone: 'friendly', length: 'short', language: null, interests: ['cuisine'], avoid: [] },
};
const off: AgentState = { ...on, granted: false, conversationId: null };

const ok = (state: AgentState): ApiResult<unknown> => ({ ok: true, data: state }) as ApiResult<unknown>;
const refused = (status: number, code?: string): ApiResult<unknown> => ({ ok: false, status, error: 'refus', ...(code === undefined ? {} : { code }) });

type Gateway = {
  readonly reads: readonly ApiResult<unknown>[];
  readonly writes?: readonly (ApiResult<unknown> | Promise<ApiResult<unknown>>)[];
  readonly online?: boolean;
};

async function open({ reads, writes = [], online = true }: Gateway) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const sent: HttpRequest[] = [];
  const pendingReads = [...reads];
  const pendingWrites = [...writes];
  const transport = {
    request: async (req: HttpRequest) => {
      if (req.method === 'GET') return (pendingReads.length > 1 ? pendingReads.shift() : pendingReads[0]) ?? refused(500);
      sent.push(req);
      return pendingWrites.shift() ?? refused(500);
    },
  } as unknown as HttpTransport;
  const notices: Array<readonly [string, string]> = [];
  const opened: string[] = [];
  const host = await mount(
    <AgentSection
      language="fr"
      enabled
      online={online}
      deps={{ transport, queryClient: client, isOnline: () => online }}
      onNotice={(text, tone) => notices.push([text, tone])}
      onOpenConversation={(id) => opened.push(id)}
    />,
  );
  await settleUntil(() => host.querySelector('[data-agent-loading]') === null, 'l’état de l’agent est lu');
  const find = <E extends HTMLElement = HTMLButtonElement>(selector: string) => host.querySelector<E>(selector);
  return { host, client, sent, notices, opened, find, toggle: () => find('[data-setting="agent-switch"]') };
}

const t = translateAgent;

/** Choisir dans une liste contrôlée : React rétablit la valeur servie jusqu'à ce que l'état optimiste l'ait posée. */
async function pick(host: HTMLElement, selector: string, value: string): Promise<void> {
  const list = host.querySelector<HTMLSelectElement>(selector);
  if (list === null) throw new Error(`liste absente : ${selector}`);
  await act(async () => {
    list.value = value;
    list.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

/** Entrée dans le champ, ou son bouton : les deux soumettent le même formulaire. */
async function addTopic(host: HTMLElement): Promise<void> {
  expect(host.querySelector<HTMLButtonElement>('[data-agent-topics="interests"] [data-agent-topic-add]')?.disabled).toBe(false);
  await act(async () => host.querySelector<HTMLFormElement>('[data-agent-topics="interests"] form')?.requestSubmit());
  await settle();
}

const INTERESTS_FIELD = '[data-agent-topics="interests"] input';

describe('activer l’agent', () => {
  test('coupé : l’interrupteur, ce qui part, et rien à régler', async () => {
    const { host, toggle, find } = await open({ reads: [ok(off)] });
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    expect(toggle()?.disabled).toBe(false);
    expect(host.textContent).toContain(t('fr', 'agent.data.sent', { provider: 'Anthropic' }));
    for (const absent of ['[data-agent-write]', '[data-agent-tone]', '[data-agent-topics]', '[data-agent-forget]', '[data-agent-quota]']) {
      expect({ absent, shown: find(absent) !== null }).toEqual({ absent, shown: false });
    }
  });

  test('allumer ouvre le texte d’accord : tant qu’il n’est pas accepté, rien ne part', async () => {
    const { host, toggle, find, sent } = await open({ reads: [ok(off)] });
    await click(toggle());
    const sheet = host.querySelector('dialog');
    expect(sheet?.textContent).toContain('Activer l’agent Meeshy ?');
    for (const line of [t('fr', 'agent.data.sent', { provider: 'Anthropic' }), t('fr', 'agent.data.masked'), t('fr', 'agent.data.only'), t('fr', 'agent.data.mistakes'), t('fr', 'agent.data.withdraw')]) {
      expect(sheet?.textContent).toContain(line);
    }
    expect(sent).toEqual([]);
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    await click(find('[data-agent-consent="cancel"]'));
    expect(host.querySelector('dialog')).toBeNull();
    expect(sent).toEqual([]);
  });

  test('accepter active, sur la version lue, et ouvre les réglages', async () => {
    const { toggle, find, sent, host } = await open({ reads: [ok(off), ok(on)], writes: [ok(on)] });
    await click(toggle());
    await click(find('[data-agent-consent="accept"]'));
    expect(sent.map((req) => [req.method, req.path, req.body])).toEqual([['PUT', '/api/v1/me/agent', { granted: true, policyVersion: '2026-12' }]]);
    expect(host.querySelector('dialog')).toBeNull();
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
    expect(find('[data-agent-quota]')?.textContent).toContain('12 sur 30');
    expect(find('[data-agent-write]')).not.toBeNull();
  });

  test('le texte d’accord a changé entre-temps : il se relit, puis se redemande', async () => {
    const { toggle, find, host, notices, sent } = await open({
      reads: [ok(off), ok({ ...off, policyVersion: '2027-01' })],
      writes: [refused(409, 'CONSENT_POLICY_VERSION_MISMATCH'), ok({ ...on, policyVersion: '2027-01' })],
    });
    await click(toggle());
    await click(find('[data-agent-consent="accept"]'));
    await settleUntil(() => host.querySelector('dialog') !== null, 'l’accord est redemandé');
    expect(notices).toEqual([[t('fr', 'agent.error.policyChanged'), 'error']]);
    await click(find('[data-agent-consent="accept"]'));
    expect(sent.at(-1)?.body).toEqual({ granted: true, policyVersion: '2027-01' });
  });

  test('l’agent ne répond pas : l’écran le dit et l’interrupteur reste éteint', async () => {
    const { toggle, find, notices } = await open({ reads: [ok(off)], writes: [refused(503, 'AGENT_UNAVAILABLE')] });
    await click(toggle());
    await click(find('[data-agent-consent="accept"]'));
    expect(notices).toEqual([[t('fr', 'agent.error.notActivated'), 'error']]);
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
  });

  test('indisponible et coupé : la raison se lit, l’interrupteur ne promet rien', async () => {
    const { toggle, find } = await open({ reads: [ok({ ...off, available: false, provider: null })] });
    expect(toggle()?.disabled).toBe(true);
    expect(find('[data-agent-unavailable]')?.textContent).toContain(t('fr', 'agent.unavailable.off'));
  });
});

describe('couper l’agent', () => {
  test('éteindre coupe tout de suite, sans question', async () => {
    const { host, toggle, sent } = await open({ reads: [ok(on), ok({ ...on, granted: false })], writes: [ok({ ...on, granted: false })] });
    await click(toggle());
    expect(host.querySelector('dialog')).toBeNull();
    expect(sent.map((req) => req.body)).toEqual([{ granted: false, policyVersion: '2026-12' }]);
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
  });

  test('même indisponible, il se coupe', async () => {
    const { toggle } = await open({ reads: [ok({ ...on, available: false })] });
    expect(toggle()?.disabled).toBe(false);
  });

  test('une coupure refusée se dit et l’interrupteur revient', async () => {
    const { toggle, notices } = await open({ reads: [ok(on)], writes: [refused(500), refused(500)] });
    await click(toggle());
    expect(notices).toEqual([[t('fr', 'agent.error.notTurnedOff'), 'error']]);
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
  });
});

describe('écrire à l’agent', () => {
  test('ouvre la conversation connue sans rien demander', async () => {
    const { find, opened, sent } = await open({ reads: [ok(on)] });
    await click(find('[data-agent-write]'));
    expect(opened).toEqual(['conv-agent']);
    expect(sent).toEqual([]);
  });

  test('après « Oublier », la conversation se rouvre au passage', async () => {
    const { find, opened, sent } = await open({ reads: [ok({ ...on, conversationId: null })], writes: [ok({ ...on, conversationId: 'conv-neuve' })] });
    await click(find('[data-agent-write]'));
    expect(sent.map((req) => req.body)).toEqual([{ granted: true, policyVersion: '2026-12' }]);
    expect(opened).toEqual(['conv-neuve']);
  });
});

describe('régler l’agent', () => {
  test('ton, longueur et langue : chaque liste se nomme, montre l’état servi et envoie UN réglage', async () => {
    const { find, sent, host } = await open({
      reads: [ok(on)],
      writes: [
        ok({ ...on, settings: { ...on.settings, tone: 'calm' } }),
        ok({ ...on, settings: { ...on.settings, tone: 'calm', length: 'long' } }),
        ok({ ...on, settings: { ...on.settings, tone: 'calm', length: 'long', language: 'es' } }),
      ],
    });
    const lists = ['tone', 'length', 'language'].map((name) => find<HTMLSelectElement>(`[data-agent-${name}]`));
    expect(lists.map((list) => host.querySelector(`label[for="${list?.id}"]`)?.textContent)).toEqual(['Ton', 'Longueur', 'Langue']);
    expect(lists.map((list) => list?.value)).toEqual(['friendly', 'short', '']);
    await pick(host, '[data-agent-tone]', 'calm');
    await pick(host, '[data-agent-length]', 'long');
    await pick(host, '[data-agent-language]', 'es');
    expect(lists.map((list) => list?.value)).toEqual(['calm', 'long', 'es']);
    expect(sent.map((req) => req.body)).toEqual([{ tone: 'calm' }, { length: 'long' }, { language: 'es' }]);
  });

  test('« Celle de mon message » renvoie la langue à « aucune »', async () => {
    const { host, sent } = await open({ reads: [ok({ ...on, settings: { ...on.settings, language: 'es' } })], writes: [ok(on)] });
    await pick(host, '[data-agent-language]', '');
    expect(sent.map((req) => req.body)).toEqual([{ language: null }]);
  });

  test('un sujet s’ajoute par Entrée et se retire par sa croix', async () => {
    const { host, find, sent } = await open({
      reads: [ok(on)],
      writes: [ok({ ...on, settings: { ...on.settings, interests: ['cuisine', 'football'] } }), ok({ ...on, settings: { ...on.settings, interests: ['football'] } })],
    });
    const field = find<HTMLInputElement>(INTERESTS_FIELD);
    type(host, INTERESTS_FIELD, ' football ');
    await addTopic(host);
    expect(sent.at(-1)?.body).toEqual({ interests: ['cuisine', 'football'] });
    expect(field?.value).toBe('');
    await click(find('[data-agent-topics="interests"] [aria-label="Retirer cuisine"]'));
    expect(sent.at(-1)?.body).toEqual({ interests: ['football'] });
  });

  test('un sujet refusé ne part pas : la règle se lit, liée au champ', async () => {
    const { find, sent, host } = await open({ reads: [ok(on)] });
    const field = find<HTMLInputElement>(INTERESTS_FIELD);
    expect(field?.getAttribute('aria-invalid')).toBeNull();
    type(host, INTERESTS_FIELD, 'Cuisine');
    expect(find('[data-agent-topic-rule]')).toBeNull();
    await addTopic(host);
    expect(sent).toEqual([]);
    expect(field?.value).toBe('Cuisine');
    expect(field?.getAttribute('aria-invalid')).toBe('true');
    expect(host.querySelector(`#${CSS.escape(field?.getAttribute('aria-describedby') ?? 'absent')}`)?.textContent).toBe(t('fr', 'agent.topic.limits'));
    type(host, INTERESTS_FIELD, 'jardinage');
    expect(field?.getAttribute('aria-invalid')).toBeNull();
  });

  test('une liste pleine ne propose plus d’ajout', async () => {
    const interests = Array.from({ length: AGENT_TOPICS_MAX }, (_, index) => `sujet ${index}`);
    const { find } = await open({ reads: [ok({ ...on, settings: { ...on.settings, interests } })] });
    expect(find('[data-agent-topics="interests"] input')).toBeNull();
    expect(find('[data-agent-topics="avoid"] input')).not.toBeNull();
  });

  test('un réglage refusé se dit et revient à sa valeur', async () => {
    const { host, find, notices } = await open({ reads: [ok(on)], writes: [refused(429)] });
    await pick(host, '[data-agent-tone]', 'calm');
    expect(notices).toEqual([[t('fr', 'agent.error.tooMany'), 'error']]);
    expect(find<HTMLSelectElement>('[data-agent-tone]')?.value).toBe('friendly');
  });
});

describe('oublier l’échange', () => {
  test('la question précède l’effacement ; « Annuler » n’efface rien', async () => {
    const { host, find, sent } = await open({ reads: [ok(on)] });
    await click(find('[data-agent-forget]'));
    expect(host.querySelector('[data-confirm-dialog="agent-forget"]')?.textContent).toContain(t('fr', 'agent.forget.message'));
    await click(find('[data-confirm="cancel"]'));
    expect(sent).toEqual([]);
  });

  test('confirmé, l’échange disparaît, l’agent reste activé et l’écran le dit', async () => {
    const forgotten = { ...on, conversationId: null };
    const { find, sent, notices, toggle } = await open({ reads: [ok(on), ok(forgotten)], writes: [ok(forgotten)] });
    await click(find('[data-agent-forget]'));
    await click(find('[data-confirm="confirm"]'));
    expect(sent.map((req) => `${req.method} ${req.path}`)).toEqual(['POST /api/v1/me/agent/forget']);
    expect(notices).toEqual([[t('fr', 'agent.forget.done'), 'neutral']]);
    expect(find('[data-agent-forget]')).toBeNull();
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
  });
});

describe('lire l’état', () => {
  test('illisible et rien en mémoire : la cause et « Réessayer »', async () => {
    const { host, find, toggle } = await open({ reads: [refused(500), ok(on)] });
    expect(host.textContent).toContain(t('fr', 'agent.load.failed'));
    expect(toggle()).toBeNull();
    await click(find('[data-agent-retry]'));
    await settleUntil(() => toggle() !== null, 'l’état revient');
  });

  test('une relecture ratée ne remplace pas l’état connu', async () => {
    const { client, toggle, find } = await open({ reads: [ok(on), refused(500)] });
    await act(async () => {
      await client.refetchQueries({ queryKey: AGENT_QUERY_KEY });
    });
    await settle();
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
    expect(find('[data-agent-retry]')).toBeNull();
  });

  test('hors ligne : tout se lit, rien ne se touche', async () => {
    const { host, toggle, find } = await open({ reads: [ok(on)], online: false });
    expect(toggle()?.disabled).toBe(true);
    expect([...host.querySelectorAll<HTMLSelectElement>('select')].every((list) => list.disabled)).toBe(true);
    expect(find('[data-agent-forget]')?.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('la rangée de l’accueil', () => {
  test('elle mène au volet de l’agent', async () => {
    const host = await mount(<AgentEntrySection language="fr" />);
    const link = host.querySelector<HTMLAnchorElement>('[data-settings-agent]');
    expect(link?.getAttribute('href')).toContain('volet=agent');
    expect(link?.textContent).toContain('Agent Meeshy');
  });
});
