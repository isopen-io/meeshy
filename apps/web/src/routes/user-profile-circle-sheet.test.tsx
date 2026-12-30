import { afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { RelationLevel, RelationRequestLevel } from '@meeshy/shared/types/relation';
import { resolveProfileCircleView } from '@meeshy/shared/utils/profile-circle-view';

import { friendRequestsQueryKey, type FriendRequestRecord } from '@/lib/api/friend-requests';
import { RELATION_LINKS_QUERY_KEY } from '@/lib/api/friends-keys';
import { appQueryClient } from '@/lib/api/query-client';
import type { RelationDeps, RelationLink } from '@/lib/api/relations';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadProfileNextCatalog } from '@/lib/i18n-profile-next-catalog';
import { kitMount } from '@/test-support/kit-mount';

import { UserProfileCircleSheet } from './user-profile-circle-sheet';

/**
 * LA FEUILLE « NOTRE CERCLE » (#19339) — les anneaux, les deux accords, ce que le niveau ouvre, le cercle suivant et
 * ce qui manque ; monter, descendre et répondre sont les gestes de la fiche, optimistes et défaits sur un refus.
 */

const { mount, act } = kitMount();

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadCirclesCatalog('fr'), loadProfileNextCatalog('fr')]);
});

afterEach(() => appQueryClient.clear());

const NOW = new Date('2026-12-30T12:00:00.000Z');
const LEO = { id: 'leo', username: 'leo', displayName: 'Léo', avatar: null };

const verdictOf = (viewer: RelationLevel, target: RelationLevel = viewer) => ({
  kind: 'served' as const,
  view: resolveProfileCircleView({ viewerId: 'me', targetId: 'leo', grantedByViewer: viewer, grantedByTarget: target, sharesCommunity: false, viewerMinor: 'adult', targetMinor: 'adult' }),
});

const linkOf = (level: RelationLevel, extra: Partial<RelationLink> = {}): RelationLink => ({
  userId: 'leo',
  effectiveLevel: level,
  grantedByMe: level,
  since: null,
  progress: { activeWeeks: 0, needed: null, missing: [] },
  eligibleFor: null,
  ...extra,
});

const requestOf = (targetLevel: Exclude<RelationRequestLevel, 'FRIEND'>): FriendRequestRecord => ({
  id: 'req-1',
  senderId: 'leo',
  receiverId: 'me',
  status: 'pending',
  message: null,
  createdAt: '2026-12-29T12:00:00.000Z',
  sender: LEO,
  receiver: { id: 'me', username: 'moi', displayName: 'Moi', avatar: null },
  targetLevel,
});

const bucketOf = (requests: readonly FriendRequestRecord[]) => ({ pages: [{ requests, hasMore: false }], pageParams: [0] });

type Call = { readonly method: string; readonly path: string };

/** La passerelle au bout du geste : elle attend `answer`, pour que l'écran se lise AVANT elle. */
const gateway = (answer: Promise<boolean>) => {
  const calls: Call[] = [];
  const request = async ({ method, path }: Call) => {
    calls.push({ method, path });
    if (method === 'GET') return new Promise<never>(() => undefined);
    return (await answer) ? { ok: true as const, data: null } : { ok: false as const, status: 500, error: 'refus' };
  };
  return { calls, deps: { source: 'gateway', transport: { request } } as unknown as RelationDeps };
};

const text = (node: Element | null | undefined) => (node?.textContent ?? '').replace(/\s+/gu, ' ').trim();

const tick = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function open({
  verdict,
  link,
  incoming,
  answer = new Promise<boolean>(() => undefined),
}: {
  readonly verdict: Parameters<typeof UserProfileCircleSheet>[0]['verdict'];
  readonly link?: RelationLink;
  readonly incoming?: FriendRequestRecord;
  readonly answer?: Promise<boolean>;
}) {
  if (link !== undefined) appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link]);
  appQueryClient.setQueryData(friendRequestsQueryKey('received'), bucketOf(incoming === undefined ? [] : [incoming]));
  appQueryClient.setQueryData(friendRequestsQueryKey('sent'), bucketOf([]));
  const { calls, deps } = gateway(answer);
  const notices: string[] = [];
  const host = mount(
    <UserProfileCircleSheet
      language="fr"
      person={LEO}
      name="Léo"
      accent="#4ECDC4"
      verdict={verdict}
      viewer={{ id: 'me', handle: 'moi', displayName: 'Moi', isAnonymous: false }}
      viewerId="me"
      raisable
      announce={(message) => notices.push(message)}
      onClose={() => undefined}
      now={NOW}
      deps={deps}
    />,
  );
  return { host, calls, notices };
}

describe('ce que la feuille montre', () => {
  test('ce qui S’ÉCRIT au niveau commun se lit dans l’encre du niveau, jamais dans sa teinte de fond (#20532)', () => {
    const { host } = open({ verdict: verdictOf('CLOSE'), link: linkOf('CLOSE') });
    expect(host.querySelector<HTMLElement>('[data-circle-sheet-level]')?.style.color).toBe('var(--color-warning)');
    const acts = [...host.querySelectorAll<HTMLElement>('[data-circle-sheet-act] .kit-badge')];
    expect(acts.length).toBeGreaterThan(0);
    for (const badge of acts) expect(badge.style.getPropertyValue('--kit-badge-ink')).toBe('var(--color-warning)');
  });

  test('feuille basse, anneaux au niveau commun, les deux accords et qui doit accorder', () => {
    const { host } = open({ verdict: verdictOf('BLOOD', 'CLOSE') });
    expect(host.querySelector('dialog')?.getAttribute('data-sheet-presentation')).toBe('bottom');
    const rings = host.querySelector('[data-kit-circle-scale][data-form="rings"]');
    expect(rings?.getAttribute('aria-label')).toBe('Proche, 5 / 6');
    expect(text(host.querySelector('[data-circle-sheet-level]'))).toBe('Cercle commun : Proche');
    expect(host.querySelector('[data-relation-granted="viewer"] [data-kit-circle-scale]')?.getAttribute('aria-label')).toBe('Tu accordes : Sang, 6 / 6');
    expect(host.querySelector('[data-relation-granted="target"] [data-kit-circle-scale]')?.getAttribute('aria-label')).toBe('Léo t’accorde : Proche, 5 / 6');
    expect(text(host.querySelector('[data-relation-missing="BLOOD"]'))).toContain('Léo doit t’accorder Sang');
  });

  test('ce que le niveau ouvre, le SEUL cercle suivant, et aucun cadenas (loi 4)', () => {
    const { host } = open({ verdict: verdictOf('FRIEND') });
    expect(host.querySelector('[data-circle-sheet-act="bring"]')).not.toBeNull();
    expect(host.querySelector('[data-circle-sheet-act="talkie"]')).toBeNull();
    expect([...host.querySelectorAll('[data-next-circle]')].map((node) => node.getAttribute('data-next-circle'))).toEqual(['CLOSE']);
    expect(host.querySelector('[data-kit-locked-row], [data-kit-lock]')).toBeNull();
  });
});

describe('descendre', () => {
  const lowerToFriend = async (answer: Promise<boolean>) => {
    const opened = open({ verdict: verdictOf('CLOSE'), link: linkOf('CLOSE'), answer });
    await tick();
    act(() => opened.host.querySelector<HTMLButtonElement>('[data-profile-circle-lower]')?.click());
    act(() => document.querySelector<HTMLButtonElement>('[data-confirm-dialog="circle-demote"] [data-confirm="confirm"]')?.click());
    await tick();
    return opened;
  };

  test('confirmé, le niveau descend avant la réponse de la passerelle', async () => {
    const { host, calls } = await lowerToFriend(new Promise(() => undefined));
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    expect(text(host.querySelector('[data-circle-sheet-level]'))).toBe('Cercle commun : Ami');
    expect(host.querySelector('[data-circle-sheet-act="talkie"]')).toBeNull();
  });

  test('un refus rend la feuille d’avant et le dit', async () => {
    const { host, notices } = await lowerToFriend(Promise.resolve(false));
    await tick();
    expect(text(host.querySelector('[data-circle-sheet-level]'))).toBe('Cercle commun : Proche');
    expect(notices).toHaveLength(1);
  });
});

describe('monter', () => {
  test('la demande se dit au geste, avant la passerelle', async () => {
    const { host } = open({ verdict: verdictOf('FRIEND'), link: linkOf('FRIEND', { eligibleFor: 'CLOSE', canRaise: true }) });
    await tick();
    act(() => host.querySelector<HTMLButtonElement>('[data-profile-circle-raise="CLOSE"]')?.click());
    await tick();
    expect(host.querySelector('[data-profile-circle-pending="CLOSE"]')).not.toBeNull();
  });
});

describe('une proposition reçue', () => {
  test('elle se lit en tête, s’accepte au geste, et aucune montée n’est offerte à sa place', async () => {
    const { host, calls, notices } = open({ verdict: verdictOf('FRIEND'), link: linkOf('FRIEND', { canRaise: true }), incoming: requestOf('CLOSE'), answer: Promise.resolve(true) });
    await tick();
    expect(text(host.querySelector('[data-circle-sheet-incoming]'))).toContain('Demande le niveau Proche');
    expect(host.querySelector('[data-profile-circle-raise]')).toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[data-request-accept]')?.click());
    await tick();
    expect(calls.some((call) => call.method !== 'GET' && call.path.includes('req-1'))).toBe(true);
    expect(host.querySelector('[data-circle-sheet-incoming]')).toBeNull();
    expect(notices).toEqual(['Connexion acceptée']);
  });

  test('un Sang ne s’accepte pas d’un toucher : il ouvre le rituel', async () => {
    const { host } = open({ verdict: verdictOf('CLOSE'), link: linkOf('CLOSE'), incoming: requestOf('BLOOD') });
    await tick();
    expect(host.querySelector('[data-request-accept]')).toBeNull();
    expect(host.querySelector('[data-request-ritual]')).not.toBeNull();
  });
});

describe('les bords', () => {
  test('en attente : un squelette, aucun geste du cercle', () => {
    const { host } = open({ verdict: { kind: 'pending' }, link: linkOf('CLOSE') });
    expect(host.querySelectorAll('[data-kit-skeleton]').length).toBeGreaterThan(0);
    expect(host.querySelector('[data-kit-circle-scale]')).toBeNull();
    expect(host.querySelector('[data-profile-circle-lower]')).toBeNull();
  });

  test('ancien serveur : la ligne du lien seule, sans anneaux inventés', async () => {
    const { host } = open({ verdict: { kind: 'legacy' }, link: linkOf('FRIEND') });
    await tick();
    expect(host.querySelector('[data-kit-circle-scale]')).toBeNull();
    expect(host.querySelector('[data-kit-skeleton]')).toBeNull();
    expect(host.querySelector('[data-profile-circle="FRIEND"]')).not.toBeNull();
  });
});
