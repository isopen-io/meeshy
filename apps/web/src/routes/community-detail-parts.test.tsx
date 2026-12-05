import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { COMMUNITIES_GLYPHS } from '@/components/glyphs-communities';
import type { CommunitySummary } from '@/lib/api/communities';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';

import { CommunityActionTiles, CommunityStats } from './community-detail-parts';

/**
 * LE DÉTAIL D'UNE COMMUNAUTÉ PORTE SES GESTES EN UNE RANGÉE, ET SES COMPTES
 * EN UNE CARTE (#21932) — miroir `CommunityDetailScreen.actionsSection` et de
 * sa carte de compteurs : Membres · Inviter · Ajouter une conversation ·
 * Réglages, tuiles icône + libellé, puis Membres | Conversations et « N en
 * ligne ». Le nombre de membres ne se dit qu'une fois.
 */

const noop = () => undefined;

const community = (overrides: Partial<CommunitySummary> = {}): CommunitySummary => ({
  id: 'm-club',
  identifier: 'mshy_club',
  name: 'Club',
  description: null,
  avatar: null,
  banner: null,
  isPrivate: false,
  createdBy: 'u-owner',
  memberCount: 1284,
  conversationCount: 3,
  ...overrides,
});

const seen = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const tiles = (html: string) => [...html.matchAll(/data-community-tile="([a-z-]+)"/g)].map((match) => match[1]);

describe('la rangée de tuiles du détail', () => {
  beforeAll(async () => {
    await Promise.all([loadInterfaceCatalog('fr'), loadCommunityMembershipCatalog('fr')]);
  });

  test('un membre ordinaire n’a que Membres', () => {
    const html = renderToStaticMarkup(<CommunityActionTiles language="fr" communityId="m-club" onInvite={null} onAddConversation={null} canEditSettings={false} />);
    expect(tiles(html)).toEqual(['members']);
    expect(html).toContain('href="/communities/m-club/members"');
  });

  test('l’administrateur créateur a les quatre, dans l’ordre d’iOS', () => {
    const html = renderToStaticMarkup(<CommunityActionTiles language="fr" communityId="m-club" onInvite={noop} onAddConversation={noop} canEditSettings />);
    expect(tiles(html)).toEqual(['members', 'invite', 'add-conversation', 'settings']);
    expect(seen(html)).toBe('Membres Inviter Conversation Réglages');
    expect(html).toMatch(/aria-label="Ajouter une conversation"[^>]*data-community-tile="add-conversation"|data-community-tile="add-conversation"[^>]*aria-label="Ajouter une conversation"/u);
    expect(html).toContain('href="/communities/m-club/settings"');
  });

  test('chaque tuile est une cible d’au moins 64 px, rangées dans une même grille', () => {
    const html = renderToStaticMarkup(<CommunityActionTiles language="fr" communityId="m-club" onInvite={noop} onAddConversation={noop} canEditSettings />);
    expect(html).toMatch(/data-community-tiles[^>]*class="flex gap-2"/u);
    expect(html.match(/min-height:64px/g)?.length).toBe(4);
    expect(html.match(/flex-basis:0[^"]*min-width:0/g)?.length).toBe(4);
  });

  test('quatre tuiles à 320 px : le libellé tient sur une ligne, sa taille suit la tuile, jamais de césure', () => {
    const html = renderToStaticMarkup(<CommunityActionTiles language="fr" communityId="m-club" onInvite={noop} onAddConversation={noop} canEditSettings />);
    expect(html).not.toContain('hyphens');
    expect(html).not.toContain('break-words');
    expect(html).toContain('gap-2');
    expect(html).not.toContain('px-1.5');
    expect(html.match(/container-type:inline-size/g)?.length).toBe(4);
    expect(html.match(/class="[^"]*whitespace-nowrap[^"]*"[^>]*style="font-size:[^"]*cqi/g)?.length).toBe(4);
    expect(html).toContain('flex-grow:12');
    expect(html).toContain('--tile-chars:12');
  });

  test('la tuile d’ajout de conversation porte une bulle marquée d’un plus, pas le glyphe d’une liste', () => {
    const html = renderToStaticMarkup(<CommunityActionTiles language="fr" communityId="m-club" onInvite={null} onAddConversation={noop} canEditSettings={false} />);
    const tile = html.slice(html.indexOf('data-community-tile="add-conversation"'));
    expect(tile).toContain('data-tile-glyph-badge');
    expect(tile).not.toContain(COMMUNITIES_GLYPHS.chatsCircle.body);
    expect(tile).toContain(COMMUNITIES_GLYPHS.chatCircle.body);
    expect(tile).toContain(COMMUNITIES_GLYPHS.plusCircle.body);
  });

  test('une demande refusée porte une croix, une demande envoyée une horloge', () => {
    const tile = (action: 'requested' | 'declined') =>
      renderToStaticMarkup(
        <CommunityActionTiles
          language="fr"
          communityId="m-club"
          onInvite={null}
          onAddConversation={null}
          canEditSettings={false}
          membership={{ action, pending: null, online: true, onJoin: noop }}
        />,
      );
    expect(tile('declined')).toContain(COMMUNITIES_GLYPHS.xCircle.body);
    expect(tile('declined')).not.toContain(COMMUNITIES_GLYPHS.clock.body);
    expect(tile('requested')).toContain(COMMUNITIES_GLYPHS.clock.body);
  });

  test('la tuile Membres ne redit pas le compte : la carte des compteurs le porte', () => {
    const html = renderToStaticMarkup(<CommunityActionTiles language="fr" communityId="m-club" onInvite={null} onAddConversation={null} canEditSettings={false} />);
    expect(html).not.toContain('data-community-members-count');
    expect(seen(html)).toBe('Membres');
  });
});

describe('la carte des compteurs', () => {
  beforeAll(async () => {
    await Promise.all([loadInterfaceCatalog('fr'), loadCommunityMembershipCatalog('fr')]);
  });

  test('membres et conversations, chacun une fois, puis « N en ligne »', () => {
    const html = renderToStaticMarkup(<CommunityStats language="fr" community={community({ onlineMemberCount: 3 })} />);
    expect(seen(html).replace(/ | /g, ' ')).toBe('1 284 Membres 3 Conversations 3 en ligne');
    expect(html).toMatch(/data-community-members-count[^>]*>1\s284</u);
    expect(html).toContain('data-community-conversations-count');
    expect(html).toContain('data-community-online');
  });

  test('personne en ligne : la ligne se tait', () => {
    const html = renderToStaticMarkup(<CommunityStats language="fr" community={community({ onlineMemberCount: 0 })} />);
    expect(html).not.toContain('data-community-online');
  });
});
