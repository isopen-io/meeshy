import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { CommunityJoinRequest } from '@/lib/api/community-join-requests';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';

import { JoinRequestsSection } from './community-join-requests-parts';

/**
 * LES DEMANDES EN ATTENTE DESSINÉES (#19871) — qui, d'où, quand, et les deux
 * gestes nommés pour le lecteur d'écran.
 */

const noop = () => undefined;

const request = (over: Partial<CommunityJoinRequest> = {}): CommunityJoinRequest => ({
  id: 'q1',
  userId: 'u-ann',
  name: 'Ann Sow',
  username: 'ann',
  avatar: null,
  country: 'SN',
  createdAt: '2026-11-18T09:00:00.000Z',
  ...over,
});

const section = (over: Partial<Parameters<typeof JoinRequestsSection>[0]> = {}) =>
  renderToStaticMarkup(
    <JoinRequestsSection language="fr" requests={[request()]} hasMore={false} busy={false} onAccept={noop} onReject={noop} onMore={noop} {...over} />,
  );

describe('les demandes en attente', () => {
  beforeAll(async () => {
    await loadCommunityMembershipCatalog('fr');
    await loadCommunityMembershipCatalog('en');
  });

  test('la section dit combien attendent ; « + » quand d’autres pages restent', () => {
    expect(section().replace(/<[^>]+>/g, '')).toContain('Demandes en attente · 1');
    const more = section({ hasMore: true, requests: [request(), request({ id: 'q2', name: 'Bob' })] });
    expect(more.replace(/<[^>]+>/g, '')).toContain('Demandes en attente · 2+');
    expect(more).toContain('data-community-join-requests-more');
    expect(section()).not.toContain('data-community-join-requests-more');
  });

  test('une ligne dit qui, d’où (le pays, dans la langue) et quand', () => {
    const html = section();
    expect(html).toContain('Ann Sow');
    expect(html).toContain('Sénégal');
    expect(html).toContain('Demande du 18 nov. 2026');
    expect(section({ language: 'en' })).toContain('Senegal');
  });

  test('sans pays, la ligne ne dit que la date', () => {
    const html = section({ requests: [request({ country: null })] });
    expect(html).not.toContain('Sénégal');
    expect(html).toContain('Demande du');
  });

  test('« Accepter » et « Refuser » sont de vrais boutons nommés pour la personne', () => {
    const html = section();
    expect(html).toContain('aria-label="Accepter la demande de Ann Sow"');
    expect(html).toContain('aria-label="Refuser la demande de Ann Sow"');
    expect(html).not.toContain('disabled');
  });

  test('pendant un geste (ou hors ligne), les deux boutons attendent', () => {
    expect(section({ busy: true }).match(/disabled=""/g)?.length).toBe(2);
  });

  test('aucun point de présence sur un demandeur', () => {
    expect(section()).not.toContain('data-presence');
  });

  test('l’échec d’une décision se dit sous la demande touchée', () => {
    const html = section({ requests: [request(), request({ id: 'q2', name: 'Bob' })], failure: { requestId: 'q2', text: 'Échec. Réessayez.', urgent: true } });
    const second = html.indexOf('data-community-join-request="q2"');
    expect(html.indexOf('data-community-members-failure')).toBeGreaterThan(second);
    expect(html.match(/data-community-members-failure/g)?.length).toBe(1);
  });

  test('une demande tient sur UNE ligne : deux boutons ronds de 44 px en fin de ligne, refuser puis accepter, sans libellé visible', () => {
    const html = section();
    const row = html.slice(html.indexOf('data-community-join-request="q1"'));
    const line = row.slice(0, row.indexOf('data-community-join-request-accept'));
    expect(line).toContain('data-community-join-request-reject');
    expect(html).not.toContain('grid-cols-2');
    for (const marker of ['data-community-join-request-reject', 'data-community-join-request-accept']) {
      const start = html.lastIndexOf('<button', html.indexOf(marker));
      const button = html.slice(start, html.indexOf('</button>', start));
      expect(button).toContain('size-11');
      expect(button).toContain('rounded-full');
      expect(button.replace(/<[^>]+>/gu, '').trim()).toBe('');
    }
  });

  test('accepter porte l’encre du succès, refuser l’encre secondaire', () => {
    const html = section();
    const accept = html.slice(html.lastIndexOf('<button', html.indexOf('data-community-join-request-accept')));
    expect(accept).toContain('var(--color-success)');
    const reject = html.slice(html.lastIndexOf('<button', html.indexOf('data-community-join-request-reject')));
    expect(reject).toContain('var(--color-ios-ink-2)');
  });
});
