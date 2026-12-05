import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { CommunityMember } from '@/lib/api/community-members';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';

import { CommunityActionTiles } from './community-detail-parts';
import { MembersInviteAction, MemberRow, MemberSection, MembersEmpty, MembersLoadError } from './community-members-parts';

/**
 * LES MEMBRES DESSINÉS (#6375) — le rôle de chaque ligne, la présence telle que
 * servie, le menu d'un administrateur (une divulgation, pas une couche), et le
 * chemin depuis le détail.
 */

const noop = () => undefined;

const member = (over: Partial<CommunityMember> = {}): CommunityMember => ({
  id: 'row-1',
  userId: 'u-bob',
  role: 'moderator',
  name: 'Bob Diallo',
  username: 'bob',
  avatar: null,
  online: false,
  ...over,
});

const row = (over: Partial<Parameters<typeof MemberRow>[0]> = {}) =>
  renderToStaticMarkup(
    <ul>
      <MemberRow
        language="fr"
        member={member()}
        isViewer={false}
        gestures={{ roles: [], canRemove: false }}
        expanded={false}
        pending={false}
        onToggle={noop}
        onRole={noop}
        onRemove={noop}
        first
        {...over}
      />
    </ul>,
  );

describe('l’écran Membres', () => {
  beforeAll(async () => {
    await loadInterfaceCatalog('fr');
    await loadCommunityMembershipCatalog('fr');
  });

  test('une ligne dit le nom et le rôle, dans la langue', () => {
    const html = row();
    expect(html).toContain('Bob Diallo');
    expect(html).toContain('data-community-member-role="moderator"');
    expect(html).toContain('Modérateur');
  });

  test('le lecteur se reconnaît dans la liste', () => {
    expect(row({ isViewer: true })).toContain('Vous');
  });

  test('un membre hors ligne ou dont la présence n’est pas servie n’a AUCUN point', () => {
    expect(row()).not.toContain('data-presence');
    expect(row({ member: member({ online: true }) })).toContain('data-presence');
  });

  test('sans geste offert, aucun bouton', () => {
    expect(row()).not.toContain('<button');
  });

  test('le menu d’un administrateur est un bouton NOMMÉ, replié au repos', () => {
    const html = row({ gestures: { roles: ['admin', 'member'], canRemove: true } });
    expect(html).toContain('aria-label="Gérer Bob Diallo"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('data-community-member-gestures');
  });

  test('déplié, il offre les AUTRES rôles et le retrait', () => {
    const html = row({ gestures: { roles: ['admin', 'member'], canRemove: true }, expanded: true });
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-community-member-make="admin"');
    expect(html).toContain('data-community-member-make="member"');
    expect(html).not.toContain('data-community-member-make="moderator"');
    expect(html).toContain('Nommer administrateur');
    expect(html).toContain('Retirer de la communauté');
  });

  test('le refus d’un geste se dit SOUS la ligne touchée, pas en tête de l’écran', () => {
    const html = row({ gestures: { roles: ['admin'], canRemove: true }, failure: { text: 'Échec. Réessayez.', urgent: true } });
    const rowEnd = html.indexOf('</li>');
    const said = html.indexOf('data-community-members-failure');
    expect(said).toBeGreaterThan(html.indexOf('data-community-member-manage'));
    expect(said).toBeLessThan(rowEnd);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Échec. Réessayez.');
    expect(row()).not.toContain('data-community-members-failure');
  });

  test('la section du créateur se nomme « Créateur », son glyphe à l’encre d’avertissement', () => {
    const html = renderToStaticMarkup(
      <MemberSection language="fr" role="creator" count={1}>
        <li />
      </MemberSection>,
    );
    expect(html).toContain('Créateur · 1');
    expect(html).toContain('data-community-member-section="creator"');
    expect(html).toContain('var(--color-warning)');
  });

  test('une section dit son rôle et son compte', () => {
    const html = renderToStaticMarkup(
      <MemberSection language="fr" role="admin" count={2}>
        <li />
      </MemberSection>,
    );
    expect(html).toContain('Administrateurs · 2');
  });

  test('vide, l’écran offre d’inviter à qui le peut — une cible de 44 px ; sinon, la phrase seule', () => {
    const offered = renderToStaticMarkup(<MembersEmpty language="fr" onInvite={noop} />);
    expect(offered).toContain('data-community-members-empty-invite');
    expect(offered).toContain('Inviter');
    expect(offered).toContain('min-height:44px');
    expect(renderToStaticMarkup(<MembersEmpty language="fr" />)).not.toContain('<button');
  });

  test('l’en-tête porte « Inviter » en action principale quand le lecteur peut inviter', () => {
    const offered = renderToStaticMarkup(<MembersInviteAction language="fr" onInvite={noop} />);
    expect(offered).toContain('data-community-members-invite');
    expect(offered).toContain('aria-label="Inviter"');
  });

  test('les états vide et en erreur se disent, l’erreur se relance', () => {
    expect(renderToStaticMarkup(<MembersEmpty language="fr" />)).toContain('Aucun membre');
    const error = renderToStaticMarkup(<MembersLoadError language="fr" onRetry={noop} />);
    expect(error).toContain('role="alert"');
    expect(error).toContain('Réessayer');
  });

  test('le détail mène aux membres de SA communauté', () => {
    const html = renderToStaticMarkup(<CommunityActionTiles language="fr" communityId="m-deploiement" onInvite={null} onAddConversation={null} canEditSettings={false} />);
    expect(html).toContain('href="/communities/m-deploiement/members"');
    expect(html).toContain('Membres');
  });
});
