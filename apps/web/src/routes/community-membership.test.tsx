import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { QueryClient } from '@tanstack/react-query';

import { communityQueryKey, type CommunitySummary } from '@/lib/api/communities';
import { performLeaveCommunity } from '@/lib/api/community-actions';
import { createHttpTransport } from '@/lib/api/http';
import { membershipActionOf } from '@/lib/communities/view';

import { CommunityActionTiles } from './community-detail-parts';
import { CommunityMembershipAction } from './community-membership';

/**
 * REJOINDRE / QUITTER DESSINÉS (#6378) — ce que le détail offre selon le rôle
 * servi, ce qu'il annonce à un lecteur d'écran, et ce qu'il dit d'un refus.
 */

const noop = () => undefined;
const base = { pending: null, online: true, failure: null, community: { isPrivate: true }, onLeave: noop } as const;

const tiles = (action: 'join' | 'request' | 'requested' | 'declined' | 'leave' | 'none', over: { readonly pending?: 'join' | 'leave' | null; readonly online?: boolean } = {}) =>
  renderToStaticMarkup(
    <CommunityActionTiles
      language="fr"
      communityId="m-club"
      canInvite={false}
      onAddConversation={null}
      canEditSettings={false}
      membership={{ action, pending: over.pending ?? null, online: over.online ?? true, onJoin: noop }}
    />,
  );

describe('CommunityMembershipAction', () => {
  beforeAll(async () => {
    await loadCommunityMembershipCatalog('fr');
    await loadCommunityMembershipCatalog('en');
  });

  test('« Rejoindre » est une tuile nommée, active, posée à droite de « Membres »', () => {
    const html = tiles('join');
    expect(html).toContain('data-community-join');
    expect(html).toContain('Rejoindre');
    expect(html).toContain('aria-disabled="false"');
    expect(html).not.toContain(' disabled="');
    expect(html.indexOf('data-community-join')).toBeGreaterThan(html.indexOf('data-community-tile="members"'));
  });

  test('sous la rangée, aucun second « Rejoindre »', () => {
    expect(renderToStaticMarkup(<CommunityMembershipAction language="fr" action="join" {...base} />)).not.toContain('data-community-join');
  });

  test('sans rien à dire sous la rangée, la pièce ne pose aucun bloc vide qui creuserait un second espacement', () => {
    for (const action of ['join', 'request', 'declined'] as const) {
      expect(renderToStaticMarkup(<CommunityMembershipAction language="fr" action={action} {...base} />)).toBe('');
    }
    expect(renderToStaticMarkup(<CommunityMembershipAction language="fr" action="join" {...base} failure="join" />)).toContain('data-community-membership-failure="join"');
  });

  test('« Quitter la communauté » ne part pas au clic : il ouvre une confirmation', () => {
    const html = renderToStaticMarkup(<CommunityMembershipAction language="fr" action="leave" {...base} />);
    expect(html).toContain('data-community-leave');
    expect(html).toContain('Quitter la communauté');
    expect(html).not.toContain('data-confirm-dialog');
  });

  test('aucun geste quand le rôle ne le permet pas', () => {
    expect(renderToStaticMarkup(<CommunityMembershipAction language="fr" action="none" {...base} />)).toBe('');
  });

  test('pendant la réponse, la tuile est inerte et le dit', () => {
    const html = tiles('join', { pending: 'join' });
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain(' disabled="');
  });

  test('hors ligne, la tuile est inerte', () => {
    expect(tiles('join', { online: false })).toContain(' disabled="');
  });

  test('l’adhésion optimiste en vol laisse « Quitter » actif : la confirmation ne ressemble pas à son contraire désactivé', () => {
    const html = renderToStaticMarkup(<CommunityMembershipAction language="fr" action="leave" {...base} pending="join" />);
    expect(html).toContain('data-community-leave');
    expect(html).toContain('aria-busy="false"');
    expect(html).toContain('aria-disabled="false"');
    expect(html).not.toContain(' disabled="');
  });

  test('pendant un départ en vol, « Quitter » est inerte et le dit', () => {
    const html = renderToStaticMarkup(<CommunityMembershipAction language="fr" action="leave" {...base} pending="leave" />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain(' disabled="');
  });

  test('hors ligne, le geste est inerte sans redire « Hors ligne » sous lui : la carte de l’écran le dit déjà', () => {
    const html = renderToStaticMarkup(<CommunityMembershipAction language="fr" action="leave" {...base} online={false} />);
    expect(html).toContain(' disabled="');
    expect(html).not.toContain('data-community-membership-failure');
  });

  test('un geste refusé faute de réseau se dit encore sous lui', () => {
    const html = renderToStaticMarkup(<CommunityMembershipAction language="fr" action="leave" {...base} failure="offline" />);
    expect(html).toContain('data-community-membership-failure="offline"');
    expect(html).toContain('Hors ligne.');
  });

  test('un refus d’adhésion se dit dans la langue du lecteur', async () => {
    await loadInterfaceCatalog('en');
    const html = renderToStaticMarkup(<CommunityMembershipAction language="en" action="join" {...base} failure="refused" />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('only join by invitation');
  });

  test('« Demander à rejoindre » quand chaque entrée est validée (#19868)', () => {
    const html = tiles('request');
    expect(html).toContain('data-community-join');
    expect(html).toContain('Demander à rejoindre');
    expect(html).not.toContain(' disabled="');
  });

  test('« Demande envoyée » est une tuile d’état, pas un bouton ; la ligne dessous dit qui doit l’accepter (#19868)', () => {
    const tile = tiles('requested');
    expect(tile).toContain('data-community-join-requested');
    expect(tile).toContain('Demande envoyée');
    expect(tile).toMatch(/role="status"[^>]*data-community-join-requested|data-community-join-requested[^>]*role="status"/u);
    expect(tile.slice(tile.indexOf('data-community-join-requested'))).not.toContain('<button');
    const hint = renderToStaticMarkup(<CommunityMembershipAction language="fr" action="requested" {...base} />);
    expect(hint).toContain('administrateur ou un modérateur');
    expect(hint).not.toContain('Demande envoyée');
  });

  test('un refus récent dit le délai, dans la langue du lecteur (#19868)', () => {
    const html = renderToStaticMarkup(<CommunityMembershipAction language="en" action="request" {...base} failure="cooldown" />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('7 days');
  });

  test('un lien en pause se dit comme tel, dans la langue du lecteur (#20330)', () => {
    const fr = renderToStaticMarkup(<CommunityMembershipAction language="fr" action="join" {...base} failure="linkPaused" />);
    expect(fr).toContain('role="alert"');
    expect(fr).toContain('Les arrivées par ce lien sont suspendues');
    const en = renderToStaticMarkup(<CommunityMembershipAction language="en" action="join" {...base} failure="linkPaused" />);
    expect(en).toContain('Joining through this link is paused');
  });

  test('« Demande refusée » est une tuile d’ÉTAT ; la ligne dessous dit la date de la prochaine demande dans la langue (#19879)', () => {
    const tile = tiles('declined');
    expect(tile).toContain('data-community-join-declined');
    expect(tile).toContain('Demande refusée');
    expect(tile.slice(tile.indexOf('data-community-join-declined'))).not.toContain('<button');
    const fr = renderToStaticMarkup(<CommunityMembershipAction language="fr" action="declined" retryAt="2026-11-26T12:00:00.000Z" {...base} />);
    expect(fr).toContain('26 novembre');
    expect(fr).not.toContain('Demande refusée');
    const en = renderToStaticMarkup(<CommunityMembershipAction language="en" action="declined" retryAt="2026-11-26T12:00:00.000Z" {...base} />);
    expect(en).toContain('November 26');
  });

  test('un membre ne voit aucune tuile d’adhésion dans la rangée', () => {
    const html = tiles('leave');
    expect(html).not.toContain('data-community-join');
  });
});

/**
 * LE DÉPART DIT CE QUE LE SERVEUR FAIT (#18139) — `POST /communities/:id/leave`
 * ne fait sortir des salons que d'une communauté qui les garde (privée ou
 * désactivée, `communityGuardsItsSalons`). Quitter une communauté publique garde
 * ses conversations : la confirmation ne peut pas annoncer leur perte.
 */
describe('CommunityMembershipAction — la confirmation de départ', () => {
  let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

  beforeAll(async () => {
    ensureHappyDomRegistered();
    await loadInterfaceCatalog('fr');
    await loadCommunityMembershipCatalog('fr');
  });

  afterEach(() => {
    const current = mounted;
    mounted = null;
    if (current === null) return;
    act(() => current.root.unmount());
    current.container.remove();
  });

  afterAll(async () => {
    await releaseHappyDomIfRegistered();
  });

  const confirmationOf = async (community: { readonly isPrivate: boolean }): Promise<string> => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { container, root };
    await act(async () => {
      root.render(<CommunityMembershipAction language="fr" action="leave" {...base} community={community} />);
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-community-leave]')?.click();
    });
    return (document.querySelector('[data-confirm-dialog="community-leave"]')?.textContent ?? '').replace(/\s+/gu, ' ');
  };

  test('une communauté publique : on cesse d’être membre, les conversations rejointes restent', async () => {
    const text = await confirmationOf({ isPrivate: false });
    expect(text).toContain('Vos conversations de cette communauté');
    expect(text).toContain('restent dans votre liste');
    expect(text).not.toContain('ne pourrez plus accéder');
  });

  test('une communauté privée : on perd l’accès à ses conversations', async () => {
    const text = await confirmationOf({ isPrivate: true });
    expect(text).toContain('Vous ne pourrez plus accéder aux conversations de cette communauté.');
    expect(text).not.toContain('restent dans votre liste');
  });
});

describe('quitter pendant l’envoi', () => {
  beforeAll(async () => {
    await loadInterfaceCatalog('fr');
    await loadCommunityMembershipCatalog('fr');
  });

  test('la bande « Quitter » reste là, occupée ; aucun « Rejoindre » ne paraît', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchImpl = async (): Promise<Response> => {
      await gate;
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const queryClient = new QueryClient();
    const member: CommunitySummary = {
      id: 'm-club',
      identifier: 'mshy_club',
      name: 'Club',
      description: null,
      avatar: null,
      banner: null,
      isPrivate: false,
      createdBy: 'u-owner',
      memberCount: 10,
      conversationCount: 1,
      viewerRole: 'member',
    };
    queryClient.setQueryData(communityQueryKey('m-club'), member);
    const deps = {
      source: 'gateway' as const,
      transport: createHttpTransport({ base: 'https://gate.test', fetchImpl: fetchImpl as typeof fetch, timeoutMs: 0 }),
      queryClient,
      isOnline: () => true,
    };
    const leaving = performLeaveCommunity({ community: member, deps });
    const shown = queryClient.getQueryData<CommunitySummary>(communityQueryKey('m-club')) ?? member;
    const action = membershipActionOf(shown, 'u-me');
    const html = renderToStaticMarkup(
      <>
        <CommunityActionTiles language="fr" communityId="m-club" canInvite={false} onAddConversation={null} canEditSettings={false} membership={{ action, pending: 'leave', online: true, onJoin: noop }} />
        <CommunityMembershipAction language="fr" action={action} {...base} community={shown} pending="leave" />
      </>,
    );
    release();
    await leaving;
    expect(html).not.toContain('data-community-join');
    expect(html).toMatch(/data-community-leave[^>]*aria-busy="true"|aria-busy="true"[^>]*data-community-leave/u);
  });
});
