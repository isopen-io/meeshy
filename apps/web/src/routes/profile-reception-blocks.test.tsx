import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileReceptionBlocks } from './profile-reception-blocks';

/**
 * LA FICHE D'UN COLLÈGUE SANS LIEN (#16643) — quand `accessLevel` (Sang entre
 * comptes de l'équipe, #16623) ouvre plus que le lien réel, la fiche propose de
 * bloquer ce qu'il ouvre : Bring dès Ami, talkie et invitations « ensemble »
 * dès Proche. Jamais de cercle fabriqué, jamais d'écoute ni de position.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  appQueryClient.clear();
});

type LinkRow = { readonly effectiveLevel: string };

function linkRow(effectiveLevel: string): Record<string, unknown> {
  return {
    userId: 'u-ada',
    effectiveLevel,
    grantedByMe: effectiveLevel,
    since: null,
    progress: { activeWeeks: 0, needed: null, missing: [] },
    eligibleFor: null,
  };
}

type Script = {
  readonly links?: readonly LinkRow[];
  /** Réponse de `GET /relations/u-ada` ; sans `accessLevel`, la porte retombe sur `effectiveLevel`. */
  readonly gate?: Record<string, unknown>;
  readonly settings?: Record<string, boolean>;
  readonly put?: () => Promise<ApiResult<unknown>>;
};

function scripted({ links = [], gate = { effectiveLevel: 'PUBLIC' }, settings = {}, put = async () => ({ ok: true, data: {} }) }: Script = {}) {
  const requests: HttpRequest[] = [];
  const transport = (async () => ({ ok: true, data: null })) as unknown as HttpTransport;
  transport.request = (async (req: HttpRequest) => {
    requests.push(req);
    if (req.method === 'PUT') return put();
    if (req.path === '/api/v1/relations') return { ok: true, data: links.map((link) => linkRow(link.effectiveLevel)) };
    if (req.path === '/api/v1/relations/u-ada') return { ok: true, data: gate };
    if (req.path === '/api/v1/relations/u-ada/settings') return { ok: true, data: { userId: 'u-ada', ...settings } };
    return { ok: false, status: 404, error: `inattendu: ${req.method} ${req.path}` };
  }) as HttpTransport['request'];
  return { deps: { source: 'gateway' as const, transport }, requests };
}

const switchesOf = (node: HTMLElement) =>
  [...node.querySelectorAll<HTMLInputElement>('[data-circle-setting]')].map((input) => input.getAttribute('data-circle-setting'));

const toggleOf = (node: HTMLElement, setting: string) =>
  node.querySelector<HTMLInputElement>(`[data-circle-setting="${setting}"]`);

async function mountProfile(deps: ReturnType<typeof scripted>['deps']) {
  const node = await mount(<ProfileReceptionBlocks language="fr" userId="u-ada" deps={deps} onNotice={() => undefined} />);
  await settle();
  return node;
}

describe('ce que la fiche d’un collègue sans lien propose', () => {
  test('sans accessLevel servi, rien : la porte retombe sur le niveau du lien, PUBLIC', async () => {
    const { deps } = scripted({ gate: { effectiveLevel: 'PUBLIC' } });
    const node = await mountProfile(deps);
    expect(switchesOf(node)).toEqual([]);
    expect(node.textContent).toBe('');
  });

  test('accessLevel Ami, sans lien : Bring seul', async () => {
    const { deps } = scripted({ gate: { accessLevel: 'FRIEND', effectiveLevel: 'PUBLIC' } });
    const node = await mountProfile(deps);
    expect(switchesOf(node)).toEqual(['circles.settings.blockBring']);
  });

  test('accessLevel Proche, sans lien : Bring, talkie et ensemble — jamais l’écoute', async () => {
    const { deps } = scripted({ gate: { accessLevel: 'CLOSE', effectiveLevel: 'PUBLIC' } });
    const node = await mountProfile(deps);
    expect(switchesOf(node)).toEqual([
      'circles.settings.blockBring',
      'circles.settings.blockTalkie',
      'circles.settings.blockTogether',
    ]);
    expect(toggleOf(node, 'circles.settings.listening')).toBeNull();
  });

  test('accessLevel Sang, sans lien : les trois blocages de réception, jamais l’écoute', async () => {
    const { deps } = scripted({ gate: { accessLevel: 'BLOOD', effectiveLevel: 'PUBLIC' } });
    const node = await mountProfile(deps);
    expect(switchesOf(node)).toEqual([
      'circles.settings.blockBring',
      'circles.settings.blockTalkie',
      'circles.settings.blockTogether',
    ]);
    expect(toggleOf(node, 'circles.settings.listening')).toBeNull();
  });

  test('lien Proche et accessLevel Sang : rien, le lien ouvre déjà tout (feuille du lien seule)', async () => {
    const { deps } = scripted({ links: [{ effectiveLevel: 'CLOSE' }], gate: { accessLevel: 'BLOOD', effectiveLevel: 'CLOSE' } });
    const node = await mountProfile(deps);
    expect(switchesOf(node)).toEqual([]);
  });

  test('lien Ami et accessLevel Sang : tout l’ensemble ouvert par accessLevel, Bring compris (parité Android)', async () => {
    const { deps } = scripted({ links: [{ effectiveLevel: 'FRIEND' }], gate: { accessLevel: 'BLOOD', effectiveLevel: 'FRIEND' } });
    const node = await mountProfile(deps);
    expect(switchesOf(node)).toEqual([
      'circles.settings.blockBring',
      'circles.settings.blockTalkie',
      'circles.settings.blockTogether',
    ]);
  });

  test('couper le talkie persiste via PUT /relations/:userId/settings, sans toucher au Bring', async () => {
    const { deps, requests } = scripted({
      gate: { accessLevel: 'BLOOD', effectiveLevel: 'PUBLIC' },
      put: async () => ({ ok: true, data: { userId: 'u-ada', talkieBlocked: true } }),
    });
    const node = await mountProfile(deps);
    await click(toggleOf(node, 'circles.settings.blockTalkie'));
    expect(toggleOf(node, 'circles.settings.blockTalkie')?.checked).toBe(true);
    expect(toggleOf(node, 'circles.settings.blockBring')?.checked).toBe(false);
    expect(requests.find((req) => req.method === 'PUT')).toMatchObject({
      path: '/api/v1/relations/u-ada/settings',
      body: { talkieBlocked: true },
    });
  });
});
