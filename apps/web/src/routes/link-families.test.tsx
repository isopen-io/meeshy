import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { AffiliateToken, Referral } from '@/lib/api/affiliate-tokens';
import type { CommunityLink } from '@/lib/api/community-links';
import type { MyTrackingLink, TrackingClick } from '@/lib/api/my-tracking-links';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { compile, match } from '@/lib/router';

import { AffiliateTokenRow, ReferralList } from './affiliate-links';
import { CommunityOpenRow, communityEditAction, communityInfoRows } from './community-link';
import { CommunityLinkRow } from './community-links';
import { BreakdownCard, DetailActions, DetailHero, FamilyStats, HUB_FAMILIES, LinkFamilyCard } from './link-families-parts';
import { LinkActiveRow } from './links-active-row';
import { LinksSectionStates } from './links-section-states';
import { TrackingClicksChart, TrackingFigures } from './tracking-link-insights';
import { CopyActionGlyph } from './links-parts';
import { RecentClicks, utmRows } from './my-tracking-link';
import { TrackingLinkRow } from './my-tracking-links';
import { ROUTES } from './route-table';

/**
 * LES TROIS AUTRES FAMILLES DE « MES LIENS » DESSINÉES (#6408, #6409, #6410) —
 * chaque pièce rendue sans DOM ni TanStack Query : où elle MÈNE, ce qu'elle DIT
 * à un lecteur d'écran, et ce qu'elle ne dessine PAS.
 */

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadLinkFamiliesCatalog('fr')]);
});

const noop = () => undefined;
const routeFor = (path: string) => Object.entries(ROUTES).find(([, route]) => match(compile(route.pattern), path) !== null)?.[0];

const trackingLink = (overrides: Partial<MyTrackingLink> = {}): MyTrackingLink => ({
  token: 'rentree',
  name: 'Rentrée',
  campaign: 'rentree',
  source: 'instagram',
  medium: null,
  originalUrl: 'https://meeshy.me/decouvrir',
  totalClicks: 1,
  uniqueClicks: 1,
  isActive: true,
  expiresAt: null,
  createdAt: '2026-09-01T08:00:00.000Z',
  lastClickedAt: null,
  ...overrides,
});

const affiliateToken = (overrides: Partial<AffiliateToken> = {}): AffiliateToken => ({
  id: 'a1',
  token: 'AmisDeJC',
  name: 'Invitation amis',
  maxUses: null,
  currentUses: 2,
  referrals: 2,
  isActive: true,
  expiresAt: null,
  createdAt: '2026-08-14T09:00:00.000Z',
  ...overrides,
});

const community = (overrides: Partial<CommunityLink> = {}): CommunityLink => ({
  id: 'cm1',
  name: 'Meeshy Paris',
  identifier: 'mshy_meeshy-paris',
  avatar: null,
  isPrivate: false,
  role: 'admin',
  memberCount: 248,
  createdAt: null,
  joinLinkPaused: null,
  ...overrides,
});

describe('les adresses', () => {
  test('chaque famille a sa liste, et « new » n’est jamais lu comme un jeton', () => {
    expect(routeFor('/links/tracking')).toBe('myTrackingLinks');
    expect(routeFor('/links/tracking/new')).toBe('myTrackingLinkNew');
    expect(routeFor('/links/tracking/rentree')).toBe('myTrackingLink');
    expect(routeFor('/links/affiliate')).toBe('affiliateLinks');
    expect(routeFor('/links/affiliate/new')).toBe('affiliateLinkNew');
    expect(routeFor('/links/communities')).toBe('communityLinks');
    expect(routeFor('/links/communities/cm1')).toBe('communityLink');
  });

  test('le lien PUBLIC d’un lien suivi garde son adresse `/l/:token`', () => {
    expect(routeFor('/l/rentree')).toBe('trackingLink');
  });
});

describe('le hub', () => {
  test('les quatre familles d’iOS, dans son ordre', () => {
    expect(HUB_FAMILIES).toEqual(['share', 'tracking', 'community', 'affiliate']);
  });

  test('chaque carte ouvre sa famille', () => {
    const opens = HUB_FAMILIES.map((family) => /data-links-family-open[^>]*href="([^"]+)"|href="([^"]+)"[^>]*data-links-family-open/.exec(renderToStaticMarkup(<LinkFamilyCard language="fr" family={family} />)));
    expect(opens.map((found) => found?.[1] ?? found?.[2])).toEqual(['/links/share', '/links/tracking', '/links/communities', '/links/affiliate']);
  });

  test('« + » ouvre la création — sauf la communauté, où l’on ne crée pas de lien', () => {
    expect(renderToStaticMarkup(<LinkFamilyCard language="fr" family="tracking" />)).toContain('href="/links/tracking/new"');
    expect(renderToStaticMarkup(<LinkFamilyCard language="fr" family="affiliate" />)).toContain('href="/links/affiliate/new"');
    expect(renderToStaticMarkup(<LinkFamilyCard language="fr" family="community" />)).not.toContain('data-links-family-create');
  });
});

describe('les agrégats', () => {
  test('une valeur non servie se dit « — », jamais « 0 »', () => {
    const html = renderToStaticMarkup(<FamilyStats language="fr" tint="red" items={[{ stat: 'members', glyph: null, value: null, label: 'Membres' }]} />);
    expect(html).toContain('—');
    expect(html).not.toContain('>0<');
  });
});

describe('les liens de suivi', () => {
  test('la ligne ouvre le détail, dit son état et ses clics au lecteur d’écran', () => {
    const html = renderToStaticMarkup(<TrackingLinkRow language="fr" link={trackingLink({ isActive: false })} copied={false} onCopy={noop} />);
    expect(html).toContain('href="/links/tracking/rentree"');
    expect(html).toMatch(/aria-label="Rentrée, Inactif, 1 clic, 1 unique et Créé le [^"]+"/);
    expect(html).toContain('aria-label="Copier le lien de suivi"');
  });

  test('sans nom, la ligne prend le jeton', () => {
    expect(renderToStaticMarkup(<TrackingLinkRow language="fr" link={trackingLink({ name: null })} copied={false} onCopy={noop} />)).toContain('>rentree<');
  });

  test('la section ne répète pas les paramètres déjà en pastilles d’en-tête', () => {
    const keys = utmRows('fr', trackingLink()).map((row) => row.key);
    expect(keys).toEqual(['destination', 'createdAt']);
  });

  test('une ventilation vide le dit, une pleine montre ses parts', () => {
    expect(renderToStaticMarkup(<BreakdownCard language="fr" name="countries" title="Pays" glyph={null} tint="red" items={[]} />)).toContain('Aucune donnée');
    const full = renderToStaticMarkup(<BreakdownCard language="fr" name="countries" title="Pays" glyph={null} tint="red" items={[{ label: 'France', count: 3 }, { label: 'Cameroun', count: 1 }]} />);
    expect(full).toContain('width:75%');
    expect(full).toContain('width:25%');
  });

  test('un clic se lit par son lieu et dit l’issue de sa redirection en toutes lettres', () => {
    const clicks: readonly TrackingClick[] = [
      { id: 'c1', country: 'France', city: 'Lyon', device: 'desktop', browser: 'Firefox', socialSource: null, redirectStatus: 'failed', clickedAt: '2026-10-03T19:12:00.000Z' },
      { id: 'c2', country: null, city: null, device: null, browser: null, socialSource: null, redirectStatus: 'confirmed', clickedAt: '2026-10-03T19:12:00.000Z' },
    ];
    const html = renderToStaticMarkup(<RecentClicks language="fr" clicks={clicks} />);
    expect(html).toContain('Lyon, France');
    expect(html).toContain('Ordinateur · Firefox');
    expect(html).toContain('Redirection échouée');
    expect(html).toContain('Lieu inconnu');
  });
});

describe('les liens de parrainage', () => {
  test('un jeton n’a pas de détail : la ligne n’est pas un lien, sa copie est nommée, le reste est rangé derrière « Plus »', () => {
    const html = renderToStaticMarkup(<AffiliateTokenRow language="fr" token={affiliateToken()} copied={false} onCopy={noop} onShare={noop} onDelete={noop} />);
    expect(html).not.toContain('<a');
    expect(html).toContain('aria-label="Copier le lien de parrainage"');
    expect(html).toContain('aria-label="Plus"');
  });

  test('un plafond se lit « utilisés sur maximum », et un lien complet se dit inactif', () => {
    const html = renderToStaticMarkup(<AffiliateTokenRow language="fr" token={affiliateToken({ maxUses: 50, currentUses: 50, isActive: false })} copied={false} onCopy={noop} onShare={noop} onDelete={noop} />);
    expect(html).toContain('50 sur 50');
    expect(html).toContain('Inactif');
  });

  test('aucun clic n’est peint : la passerelle n’en compte pas', () => {
    expect(renderToStaticMarkup(<AffiliateTokenRow language="fr" token={affiliateToken()} copied={false} onCopy={noop} onShare={noop} onDelete={noop} />)).not.toMatch(/clic/i);
  });

  test('les filleuls disent leur état ; sans filleul, la liste le dit', () => {
    const referrals: readonly Referral[] = [{ id: 'r1', name: 'Awa Ndiaye', username: 'awa', status: 'pending', createdAt: null }];
    expect(renderToStaticMarkup(<ReferralList language="fr" referrals={referrals} />)).toContain('En attente');
    expect(renderToStaticMarkup(<ReferralList language="fr" referrals={[]} />)).toContain('Personne ne s’est encore inscrit');
  });
});

describe('les liens communauté', () => {
  test('la ligne ouvre le détail et dit membres et rôle', () => {
    const html = renderToStaticMarkup(<CommunityLinkRow language="fr" link={community()} copied={false} onCopy={noop} />);
    expect(html).toContain('href="/links/communities/cm1"');
    expect(html).toContain('248 membres\u00a0· Administrateur');
  });

  test('un nombre de membres non servi ne s’invente pas', () => {
    const html = renderToStaticMarkup(<CommunityLinkRow language="fr" link={community({ memberCount: null, role: 'moderator', isPrivate: true })} copied={false} onCopy={noop} />);
    expect(html).not.toContain('membre');
    expect(html).toContain('Modérateur');
  });

  test('le détail ne répète ni l’adresse, ni le rôle, ni les membres déjà dits, et pas de date qu’on n’a pas', () => {
    expect(communityInfoRows('fr', community()).map((row) => row.key)).toEqual([]);
    expect(communityInfoRows('fr', community({ createdAt: '2026-05-10T12:00:00.000Z' })).map((row) => row.key)).toEqual(['createdAt']);
  });

  test('la quatrième action du billet est « Modifier », qui mène aux réglages de la communauté', () => {
    const action = communityEditAction('fr', community(), noop);
    expect(action.name).toBe('edit');
    expect(action.label).toBe('Modifier');
    expect(action.disabled).toBe(false);
  });

  test('sous le billet, une rangée « rôle · membres › » ouvre la communauté', () => {
    const html = renderToStaticMarkup(<CommunityOpenRow language="fr" link={community()} />);
    expect(html).toContain('href="/communities/cm1"');
    expect(html.replace(/<[^>]+>/gu, '')).toContain('Administrateur · 248 membres');
    expect(html).toContain('min-height:44px');
  });
});

describe('le billet d’une fiche de famille', () => {
  test('l’état n’est pas écrit sur le billet — l’interrupteur le porte — mais il entre dans son nom accessible', () => {
    const html = renderToStaticMarkup(<DetailHero tint="red" active={false} glyph={null} title="Rentrée" address="meeshy.me/l/rentree" chips={['rentree']} status="Inactif" />);
    expect(html).not.toContain('data-detail-status');
    expect(html.replace(/aria-label="[^"]*"/gu, '')).not.toContain('Inactif');
    expect(html).toContain('aria-label="Rentrée, meeshy.me/l/rentree, Inactif"');
  });

  test('les actions sont du verre de la page, à la teinte de la famille ; copier dit « Copié » par une coche, jamais par un interrupteur', () => {
    const html = renderToStaticMarkup(
      <DetailActions
        actions={[
          { name: 'copy', label: 'Copié', glyph: <CopyActionGlyph copied size={22} />, tint: 'red', onClick: noop },
          { name: 'qr', label: 'Code', glyph: null, tint: 'red', onClick: noop },
        ]}
      />,
    );
    expect(html.match(/data-glass-tone="theme"/gu)?.length).toBe(2);
    expect(html).not.toContain('aria-pressed');
    expect(html).not.toContain('data-kind="active"');
    expect(html).toContain('link-check');
  });
});

describe('l’interrupteur « Actif »', () => {
  test('inactif, il dit ce que l’arrêt coupe ; actif, il se tait', () => {
    const off = renderToStaticMarkup(<LinkActiveRow language="fr" isActive={false} tint="red" disabled={false} inactiveHint="Le lien ne redirige plus personne" onToggle={noop} />);
    expect(off).toContain('Le lien ne redirige plus personne');
    const on = renderToStaticMarkup(<LinkActiveRow language="fr" isActive tint="red" disabled={false} inactiveHint="Le lien ne redirige plus personne" onToggle={noop} />);
    expect(on).not.toContain('Le lien ne redirige plus personne');
  });
});

describe('la fiche d’un lien de suivi, Statistiques', () => {
  const STATS = { totalClicks: 12, uniqueClicks: 9, countries: [{ label: 'France', count: 8 }, { label: 'Cameroun', count: 4 }], devices: [], browsers: [], socialSources: [] };

  test('une bande de trois chiffres : clics, visiteurs uniques, pays', () => {
    const text = renderToStaticMarkup(<TrackingFigures language="fr" link={trackingLink()} stats={STATS} isLoading={false} />).replace(/<[^>]+>/gu, '');
    expect(text).toMatch(/12\s*clics/u);
    expect(text).toMatch(/9\s*visiteurs uniques/u);
    expect(text).toMatch(/2\s*pays/u);
  });

  test('stats pas encore servies : les pays ne s’inventent pas', () => {
    const html = renderToStaticMarkup(<TrackingFigures language="fr" link={trackingLink({ totalClicks: 3 })} stats={null} isLoading={false} />);
    expect(html).toContain('—');
  });

  test('la courbe des clics : une période à choisir, un résumé, le dernier clic en légende', () => {
    const now = new Date('2026-10-10T12:00:00.000Z');
    const html = renderToStaticMarkup(
      <TrackingClicksChart
        language="fr"
        clicks={[{ clickedAt: '2026-10-09T12:00:00.000Z' }, { clickedAt: '2026-10-10T08:00:00.000Z' }]}
        lastClickedAt="2026-10-10T08:00:00.000Z"
        isLoading={false}
        now={now}
      />,
    );
    expect(html).toContain('Les clics');
    expect(html).toContain('7 j');
    expect(html).toContain('2 clics sur la période');
    expect(html).toContain('data-tracking-last-click');
  });

  test('aucun clic : la courbe le dit', () => {
    const html = renderToStaticMarkup(<TrackingClicksChart language="fr" clicks={[]} lastClickedAt={null} isLoading={false} now={new Date()} />);
    expect(html).toContain('Aucun clic sur la période');
  });

  test('des clics qui n’ont pas pu se lire ne se disent pas « aucun clic » : la courbe se tait, le dernier clic reste dit', () => {
    const html = renderToStaticMarkup(<TrackingClicksChart language="fr" clicks={[]} lastClickedAt="2026-10-10T08:00:00.000Z" isLoading={false} isError now={new Date()} />);
    expect(html).not.toContain('Aucun clic sur la période');
    expect(html).not.toContain('data-tracking-period');
    expect(html).toContain('data-tracking-last-click');
  });
});

describe('une section de mesures dans ses trois temps', () => {
  const states = (over: { isPending?: boolean; isError?: boolean; hasData?: boolean }) =>
    renderToStaticMarkup(
      <LinksSectionStates language="fr" name="recent" isPending={over.isPending ?? false} isError={over.isError ?? false} hasData={over.hasData ?? false} onRetry={noop}>
        <p data-content="">contenu</p>
      </LinksSectionStates>,
    );

  test('première lecture : un squelette du kit à sa place, rien ne surgit ensuite', () => {
    const html = states({ isPending: true });
    expect(html).toContain('data-kit-skeleton');
    expect(html).toContain('aria-busy="true"');
  });

  test('échec sans cache : « Réessayer », jamais le silence', () => {
    expect(states({ isError: true })).toContain('Réessayer');
  });

  test('servie : le contenu entre en fondu', () => {
    const html = states({ hasData: true, isError: true });
    expect(html).toContain('data-content');
    expect(html).toContain('link-fade-in');
    expect(html).not.toContain('Réessayer');
  });
});
