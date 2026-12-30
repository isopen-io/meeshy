import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { CreatedLinkFilter, CreatedLinkTicket } from '@/lib/links/created-list';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';

import { LinksCreated } from './links-created';

/**
 * « LIENS CRÉÉS » (#19341) — la section qui remplace les quatre cartes du hub :
 * un titre, cinq puces, des billets qui ouvrent le détail de leur
 * lien. Vide, chargement et erreur sont distincts ; la jauge n’apparaît que
 * quand un plafond est servi.
 */

beforeAll(async () => {
  await loadLinkFamiliesCatalog('fr');
});

const noop = () => undefined;
const plain = (html: string) => html.replace(/\s/gu, ' ');

const shareTicket: CreatedLinkTicket = { family: 'share', id: 'l1', title: 'Invitation', url: 'https://meeshy.me/chat/mshy_l1', isActive: true, expiresAt: null, createdAt: null, figure: 3, maxUses: 50, target: { to: 'shareLink', params: { link: 'mshy_l1' } } };
const trackingTicket: CreatedLinkTicket = { family: 'tracking', id: 'rentree', title: 'Rentrée 2026', url: 'https://meeshy.me/l/rentree', isActive: true, expiresAt: null, createdAt: null, figure: 1284, maxUses: null, target: { to: 'myTrackingLink', params: { token: 'rentree' } } };
const communityTicket: CreatedLinkTicket = { family: 'community', id: 'cm1', title: 'Meeshy Paris', url: 'https://meeshy.me/communities/mshy_meeshy-paris', isActive: true, expiresAt: null, createdAt: null, figure: 248, maxUses: null, target: { to: 'communityLink', params: { community: 'cm1' } } };
const affiliateTicket: CreatedLinkTicket = { family: 'affiliate', id: 'aff1', title: 'Invitation amis', url: 'https://meeshy.me/signup/affiliate/AmisDeJC', isActive: true, expiresAt: null, createdAt: null, figure: 14, maxUses: null, target: { to: 'affiliateLinks' } };

const render = (props: Partial<{ readonly tickets: readonly CreatedLinkTicket[]; readonly filter: CreatedLinkFilter; readonly isPending: boolean; readonly isError: boolean; readonly expanded: boolean }> = {}) =>
  renderToStaticMarkup(<LinksCreated language="fr" tickets={props.tickets ?? [shareTicket, trackingTicket, communityTicket, affiliateTicket]} filter={props.filter ?? 'all'} onFilter={noop} isPending={props.isPending ?? false} isError={props.isError ?? false} onRetry={noop} expanded={props.expanded ?? true} onExpand={noop} />);

const chipStates = (html: string) =>
  [...html.matchAll(/<button[^>]*aria-checked="(true|false)"[^>]*data-kit-chip="(\w+)"/gu)].map((match) => [match[2], match[1]] as const);

describe('la section « Liens créés »', () => {
  test('elle dit son titre et porte cinq puces : Tous, puis les quatre familles', () => {
    const html = render();
    expect(html).toContain('data-kit-section-header');
    expect(plain(html)).toContain('Liens créés');
    for (const label of ['Tous', 'Partage', 'Suivi', 'Communautés', 'Parrainage']) expect(plain(html)).toContain(label);
    expect(chipStates(html)).toEqual([
      ['all', 'true'],
      ['share', 'false'],
      ['tracking', 'false'],
      ['community', 'false'],
      ['affiliate', 'false'],
    ]);
  });

  test('la puce choisie est la seule cochée', () => {
    expect(chipStates(render({ filter: 'tracking' }))).toEqual([
      ['all', 'false'],
      ['share', 'false'],
      ['tracking', 'true'],
      ['community', 'false'],
      ['affiliate', 'false'],
    ]);
  });

  test('chaque billet ouvre le détail de son lien ; le parrainage ouvre sa liste', () => {
    const html = render();
    expect(html).toContain('href="/links/share/mshy_l1"');
    expect(html).toContain('href="/links/tracking/rentree"');
    expect(html).toContain('href="/links/communities/cm1"');
    expect(html).toContain('href="/links/affiliate"');
    expect(plain(html)).toContain('Invitation');
    expect(plain(html)).toContain('Rentrée 2026');
    expect(plain(html)).toContain('1 284');
  });

  const many = [shareTicket, trackingTicket, communityTicket, affiliateTicket];
  const shown = (html: string) => [...html.matchAll(/data-created-link="(\w+)"/gu)].map((match) => match[1]);

  test('au-delà de trois liens, « Tous » montre les deux plus récents et « Tout voir » ; un filtre montre tout', () => {
    const rest = render({ tickets: many, expanded: false });
    expect(shown(rest)).toEqual(['l1', 'rentree']);
    expect(rest).toContain('data-links-created-all');
    expect(plain(rest)).toContain('Tout voir');
    const filtered = render({ tickets: many.map((ticket, index) => ({ ...shareTicket, id: `s${index}`, title: ticket.title })), filter: 'share', expanded: false });
    expect(shown(filtered)).toHaveLength(4);
    expect(filtered).not.toContain('data-links-created-all');
  });

  test('trois liens ou moins se montrent tous, sans bouton', () => {
    const html = render({ tickets: many.slice(0, 3), expanded: false });
    expect(shown(html)).toHaveLength(3);
    expect(html).not.toContain('data-links-created-all');
  });

  test('un lien plafonné dit son compte une seule fois, sur sa jauge', () => {
    const html = plain(render({ tickets: [shareTicket] }));
    expect(html).toContain('>3 / 50 arrivées<');
    expect(html).not.toContain('kit-ticket__figure');
    expect(html).toMatch(/aria-label="Invitation, [^"]*3 arrivées/u);
  });

  test('la jauge n’apparaît que pour un lien plafonné servi', () => {
    expect(render({ tickets: [shareTicket, trackingTicket] }).match(/data-kit-meter=/gu)).toHaveLength(1);
    expect(render({ tickets: [trackingTicket, communityTicket, affiliateTicket] })).not.toContain('data-kit-meter');
  });

  test('vide, chargement et erreur sont trois états distincts, sans billet', () => {
    const empty = render({ tickets: [] });
    expect(empty).toContain('data-links-created-empty');
    expect(empty).not.toContain('data-kit-ticket');

    const loading = render({ tickets: [], isPending: true });
    expect(loading).toContain('data-links-created-loading');
    expect(loading).not.toContain('data-links-created-empty');

    const error = render({ tickets: [], isError: true });
    expect(error).toContain('data-links-created-error');
    expect(error).not.toContain('data-links-created-empty');
    expect(error).not.toContain('data-kit-ticket');
  });
});
