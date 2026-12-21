import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';

import { CommunityDetailSkeleton, CommunityGridSkeleton, CommunityRowsSkeleton } from './communities-parts';
import { MembersSkeleton } from './community-members-parts';
import { CommunityPostsLoading } from './community-posts-loading';

/**
 * LES ATTENTES DES COMMUNAUTÉS SONT LES SQUELETTES DU KIT (#21932) — un aplat
 * figé ne dit pas qu'il attend ; le squelette du kit passe son reflet, caché à
 * la voix, l'hôte disant « chargement » une fois.
 */

const SITES = {
  liste: () => <CommunityGridSkeleton language="fr" />,
  détail: () => <CommunityDetailSkeleton language="fr" />,
  conversations: () => <CommunityRowsSkeleton />,
  membres: () => <MembersSkeleton language="fr" />,
  publications: () => <CommunityPostsLoading language="fr" />,
} as const;

describe('les squelettes des communautés', () => {
  beforeAll(async () => {
    await Promise.all([loadInterfaceCatalog('fr'), loadCommunityMembershipCatalog('fr')]);
  });

  for (const [site, render] of Object.entries(SITES)) {
    test(`${site} : chaque forme d’attente est un squelette du kit, aucun aplat figé`, () => {
      const html = renderToStaticMarkup(render());
      expect(html).toContain('data-kit-skeleton');
      expect(html).not.toContain('--color-ios-ink-3) 25%');
      expect(html).not.toMatch(/<span class="block[^"]*rounded-(card|hero)" style="[^"]*"><\/span>/);
    });
  }

  test('l’hôte dit l’attente une fois, le squelette se tait', () => {
    const html = renderToStaticMarkup(<CommunityPostsLoading language="fr" />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-community-posts-loading');
    expect(html.match(/aria-label=/g)?.length).toBe(1);
  });
});
