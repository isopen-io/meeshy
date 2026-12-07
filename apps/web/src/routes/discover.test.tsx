import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { decodeFriendRequest, decodePerson, type FriendRequestRecord, type PersonSummary } from '@/lib/api/friend-requests';
import type { Relationship } from '@/lib/discover/view';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { FriendRequestRow, type RequestRowHandlers } from './friend-request-row';
import {
  BlockedPersonRow,
  ConnectionAction,
  DiscoverHeader,
  DiscoverOfflineNotice,
  FriendsSection,
  InviteCard,
  PersonResultRow,
  SuggestionPersonRow,
  type ConnectionHandlers,
} from './discover-parts';

/**
 * LA DÉCOUVERTE DESSINÉE (#6363) — miroir `PeopleDiscoveryView`, `DiscoverTab`,
 * `RequestsTab`, `BlockedTab` et `ConnectionActionView` : chaque pièce est
 * rendue sans DOM ni TanStack Query. Ces témoins prouvent ce qu'aucune capture
 * ne dit : le geste qu'une ligne offre selon ce que la personne EST, ce que
 * chaque contrôle ANNONCE, et le point de présence qu'aucune ligne ne peint.
 */

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadInterfaceCatalog('en'), loadInterfaceCatalog('ar')]);
});

const noop = () => undefined;
const NOW = new Date('2026-09-13T12:00:00.000Z');
const handlers: ConnectionHandlers = { onAdd: noop, onCancel: noop, onAccept: noop, onReject: noop };
const rowHandlers: RequestRowHandlers = { onAccept: noop, onReject: noop, onCancel: noop };

/** Une charge de passerelle qui PORTE la présence d'un inconnu — ce que la loi interdit de peindre. */
const wirePerson = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  id: 'u-ada',
  username: 'ada',
  displayName: 'Ada Lovelace',
  avatar: null,
  isOnline: true,
  lastActiveAt: '2026-09-13T11:59:30.000Z',
  ...overrides,
});

const ada = decodePerson(wirePerson()) as PersonSummary;

const request = (overrides: Readonly<Record<string, unknown>> = {}): FriendRequestRecord =>
  decodeFriendRequest({
    id: 'f-ada',
    senderId: 'u-ada',
    receiverId: 'u-me',
    status: 'pending',
    message: null,
    createdAt: '2026-09-13T09:00:00.000Z',
    sender: wirePerson(),
    receiver: wirePerson({ id: 'u-me', username: 'moi', displayName: 'Moi' }),
    ...overrides,
  }) as FriendRequestRecord;

const action = (relationship: Relationship) =>
  renderToStaticMarkup(<ConnectionAction language="fr" person={ada} name="Ada Lovelace" relationship={relationship} handlers={handlers} />);

describe('aucune pastille de présence, même quand la charge en porte une', () => {
  test('une personne de la recherche, une demande reçue, une envoyée, un bloqué : aucun point', () => {
    const rows = [
      renderToStaticMarkup(<PersonResultRow language="fr" person={ada} relationship={{ kind: 'none' }} handlers={handlers} onOpenProfile={noop} />),
      renderToStaticMarkup(<FriendRequestRow language="fr" request={request()} bucket="received" now={NOW} caption={null} handlers={rowHandlers} />),
      renderToStaticMarkup(<FriendRequestRow language="fr" request={request({ senderId: 'u-me', receiverId: 'u-ada', sender: wirePerson({ id: 'u-me' }), receiver: wirePerson() })} bucket="sent" now={NOW} caption={null} handlers={rowHandlers} />),
      renderToStaticMarkup(<BlockedPersonRow language="fr" person={ada} onUnblock={noop} />),
    ];
    rows.forEach((html) => {
      expect(html).toContain('Ada Lovelace');
      expect(html).not.toContain('data-presence');
    });
  });
});

describe('le geste qu’une ligne de recherche offre — `ConnectionActionView`', () => {
  test('inconnu : « Ajouter », qui nomme la personne', () => {
    const html = action({ kind: 'none' });
    expect(html).toContain('data-connection="none"');
    expect(html).toContain('aria-label="Ajouter Ada Lovelace"');
    expect(html).toContain('Ajouter');
  });

  test('demande envoyée : « En attente », dont le geste ANNULE et le dit', () => {
    const html = action({ kind: 'pendingSent', request: request() });
    expect(html).toContain('En attente');
    expect(html).toContain('aria-label="Annuler la demande envoyée à Ada Lovelace"');
  });

  test('demande reçue : refuser et accepter, deux boutons nommés', () => {
    const html = action({ kind: 'pendingReceived', request: request() });
    expect(html).toContain('aria-label="Refuser la demande de Ada Lovelace"');
    expect(html).toContain('aria-label="Accepter la demande de Ada Lovelace"');
  });

  test('contact, bloqué : un état qui se LIT et aucun bouton ; soi-même : rien', () => {
    expect(action({ kind: 'friend' })).toContain('Contact');
    expect(action({ kind: 'friend' })).not.toContain('<button');
    expect(action({ kind: 'blocked' })).toContain('Bloqué');
    expect(action({ kind: 'blocked' })).not.toContain('<button');
    expect(action({ kind: 'self' })).toBe('');
  });
});

describe('l’en-tête de la vue Amis (#21317)', () => {
  test('un retour nommé vers les conversations, le titre « Amis », et aucun onglet', () => {
    const html = renderToStaticMarkup(<DiscoverHeader language="fr" />);
    expect(html).toContain('aria-label="Revenir aux conversations"');
    expect(html).toMatch(/<h1[^>]*>Amis<\/h1>/);
    expect(html).not.toContain('role="tab"');
    expect(html).not.toContain('role="tablist"');
  });

  test('au repos, l’en-tête porte le retour, le titre, « Cercles » puis ⋯ ; « Bloqués » est derrière (#22495, G1)', () => {
    const html = renderToStaticMarkup(<DiscoverHeader language="fr" />);
    expect(html).toContain('data-friends-more');
    expect(html).toMatch(/<button[^>]*aria-label="Plus"[^>]*>/);
    expect(html).not.toContain('data-friends-list=');
    expect(html).not.toContain('Bloqués');
    expect(html).toMatch(/<button[^>]*aria-label="Cercles"[^>]*>/);
    expect(html.indexOf('data-friends-circles')).toBeGreaterThan(-1);
    expect(html.indexOf('data-friends-circles')).toBeLessThan(html.indexOf('data-friends-more'));
  });

  test('« Mes amis » porte son propre titre et revient à la vue Amis', () => {
    const html = renderToStaticMarkup(<DiscoverHeader language="fr" title="Mes amis" />);
    expect(html).toMatch(/<h1[^>]*>Mes amis<\/h1>/);
    expect(html.match(/<a [^>]*data-discover-back[^>]*>/)?.[0] ?? '').toContain('href="/discover"');
    expect(html).not.toContain('data-friends-more');
  });

  test('depuis une liste à part, le titre est le sien et le retour ramène à la vue Amis', () => {
    const html = renderToStaticMarkup(<DiscoverHeader language="fr" view="blocked" />);
    expect(html).toMatch(/<h1[^>]*>Bloqués<\/h1>/);
    const back = html.match(/<a [^>]*data-discover-back[^>]*>/)?.[0] ?? '';
    expect(back).toContain('href="/discover"');
    expect(back).toContain('aria-label="Revenir aux amis"');
    expect(html).not.toContain('data-friends-more');
    expect(html).not.toContain('data-friends-circles');
  });
});

describe('une section et une suggestion de la vue Amis (#21317)', () => {
  test('une section est une région nommée par son titre', () => {
    const html = renderToStaticMarkup(
      <FriendsSection name="received" title="À répondre">
        <ul />
      </FriendsSection>,
    );
    expect(html).toMatch(/<section[^>]*data-friends-section="received"[^>]*aria-labelledby="friends-section-received"/);
    expect(html).toMatch(/id="friends-section-received"[\s\S]*role="heading" aria-level="2"[\s\S]*À répondre/);
  });

  test('son titre est l’en-tête de section du kit, compté comme sur iOS ; « Suggestions » ne compte pas', () => {
    const counted = renderToStaticMarkup(
      <FriendsSection name="received" title="À répondre" count={3}>
        <ul />
      </FriendsSection>,
    );
    expect(counted).toContain('data-kit-section-title');
    expect(counted).toMatch(/data-kit-section-count="">3</);
    const uncounted = renderToStaticMarkup(
      <FriendsSection name="suggestions" title="Suggestions">
        <ul />
      </FriendsSection>,
    );
    expect(uncounted).toContain('data-kit-section-title');
    expect(uncounted).not.toContain('data-kit-section-count');
  });

  const suggestion = (relationship: Relationship) =>
    renderToStaticMarkup(
      <SuggestionPersonRow language="fr" person={ada} reason="3 amis en commun" relationship={relationship} handlers={handlers} onMessage={noop} onDismiss={noop} onOpenProfile={noop} writingId={null} />,
    );

  test('une suggestion dit sa raison et offre Ajouter, Écrire et écarter, trois gestes nommés', () => {
    const html = suggestion({ kind: 'none' });
    expect(html).toContain('3 amis en commun');
    expect(html).toContain('aria-label="Ajouter Ada Lovelace"');
    expect(html).toContain('aria-label="Écrire à Ada Lovelace"');
    expect(html).toContain('aria-label="Ne plus suggérer Ada Lovelace"');
    expect(html).not.toContain('data-presence');
  });

  test('« Écrire » précède « Ajouter », poussés au bord de fin comme sur iOS : le geste primaire tombe sous le pouce', () => {
    const html = suggestion({ kind: 'none' });
    expect(html.indexOf('data-suggestion-message')).toBeLessThan(html.indexOf('aria-label="Ajouter Ada Lovelace"'));
    const button = html.lastIndexOf('<button', html.indexOf('data-suggestion-message'));
    const gestures = html.slice(html.lastIndexOf('<span class="', button), button);
    expect(gestures).toContain('justify-end');
    expect(gestures).not.toContain('ps-14');
  });

  test('une fois ajoutée, elle reste à sa place et dit « En attente »', () => {
    const html = suggestion({ kind: 'pendingSent', request: request() });
    expect(html).toContain('data-relationship="pendingSent"');
    expect(html).toContain('En attente');
    expect(html).not.toContain('aria-label="Ajouter Ada Lovelace"');
  });
});

describe('la carte de verre des suggestions et des demandes (#21354)', () => {
  const LOOK = {
    languages: ['fr', 'pt', 'wo'],
    countryCode: 'SN',
    bannerUrl: 'https://cdn.meeshy.me/b.jpg',
    accentColor: '#E91E63',
    profileDecor: { avatarRing: null, banner: null, bannerFrame: null },
  };
  const row = (look?: typeof LOOK) =>
    renderToStaticMarkup(
      <SuggestionPersonRow language="fr" person={ada} reason="3 amis en commun" look={look} relationship={{ kind: 'none' }} handlers={handlers} onMessage={noop} onDismiss={noop} onOpenProfile={noop} writingId={null} />,
    );

  test('une suggestion : verre teinté par l’accent servi, bannière, drapeau nommé, deux puces et « +1 », la raison toujours là', () => {
    const html = row(LOOK);
    const card = html.match(/<li [^>]*data-suggestion="[^"]+"[^>]*>/)?.[0] ?? '';
    expect(card).toContain('friend-glass');
    expect(card).toContain('--friend-accent:#E91E63');
    expect(html).toContain('glass-tone glass glass-card friend-glass__pane');
    expect(html).toContain('data-friend-banner="photo"');
    expect(html).toMatch(/role="img" data-person-country="SN" aria-label="Sénégal"/);
    expect([...html.matchAll(/data-person-language="(\w+)"/g)].map((m) => m[1])).toEqual(['fr', 'pt']);
    expect(html).toContain('data-person-languages-more="1"');
    expect(html).toContain('3 amis en commun');
    expect(html).not.toContain('data-presence');
  });

  test('sans carte servie, la suggestion garde le verre à l’accent de la personne, sans en-tête ni marque', () => {
    const html = row();
    expect(html).toContain('glass-tone glass glass-card friend-glass__pane');
    expect(html).toMatch(/--friend-accent:#[0-9A-F]{6}/i);
    expect(html).not.toContain('data-friend-banner');
    expect(html).not.toContain('data-person-marks');
  });

  test('une demande reçue ou envoyée : la ligne PLATE d’un ami, sans verre ni rien que sa charge ne serve (#22118)', () => {
    const received = renderToStaticMarkup(<FriendRequestRow language="fr" request={request()} bucket="received" now={NOW} caption={null} handlers={rowHandlers} />);
    const sent = renderToStaticMarkup(
      <FriendRequestRow language="fr" request={request({ senderId: 'u-me', receiverId: 'u-grace', sender: wirePerson({ id: 'u-me' }), receiver: wirePerson({ id: 'u-grace', displayName: 'Grace Hopper' }) })} bucket="sent" now={NOW} caption={null} handlers={rowHandlers} />,
    );
    [received, sent].forEach((html) => {
      expect(html).toMatch(/^<li [^>]*data-request=/);
      expect(html).not.toContain('data-friend-glass');
      expect(html).not.toContain('friend-glass__pane');
      expect(html).not.toContain('data-friend-banner');
      expect(html).not.toContain('data-person-marks');
      expect(html).not.toContain('data-presence');
    });
  });
});

describe('les lignes de demandes et de bloqués', () => {
  test('une demande reçue sans message ne redit pas l’intention (le panneau la porte), et porte son heure', () => {
    const html = renderToStaticMarkup(<FriendRequestRow language="fr" request={request()} bucket="received" now={NOW} caption={null} handlers={rowHandlers} />);
    expect(html).not.toContain('Souhaite entrer en contact avec vous');
    expect(html).not.toContain('data-request-message');
    expect(html).toMatch(/datetime="2026-09-13T09:00:00.000Z"/i);
    const withMessage = renderToStaticMarkup(<FriendRequestRow language="fr" request={request({ message: 'On se connaît !' })} bucket="received" now={NOW} caption={null} handlers={rowHandlers} />);
    expect(withMessage).toContain('On se connaît !');
    expect(withMessage).not.toContain('Souhaite entrer en contact');
  });

  test('une demande envoyée montre le DESTINATAIRE et son annulation nommée', () => {
    const sent = request({ senderId: 'u-me', receiverId: 'u-grace', sender: wirePerson({ id: 'u-me', displayName: 'Moi' }), receiver: wirePerson({ id: 'u-grace', displayName: 'Grace Hopper' }) });
    const html = renderToStaticMarkup(<FriendRequestRow language="fr" request={sent} bucket="sent" now={NOW} caption={null} handlers={rowHandlers} />);
    expect(html).toContain('Grace Hopper');
    expect(html).not.toContain('>Moi<');
    expect(html).toContain('aria-label="Annuler la demande envoyée à Grace Hopper"');
  });

  test('débloquer nomme la personne', () => {
    expect(renderToStaticMarkup(<BlockedPersonRow language="fr" person={ada} onUnblock={noop} />)).toContain('aria-label="Débloquer Ada Lovelace"');
  });
});

describe('inviter par e-mail', () => {
  const card = (status: Parameters<typeof InviteCard>[0]['status']) =>
    renderToStaticMarkup(<InviteCard language="fr" email="" sentTo="ada@example.org" status={status} onEmailChange={noop} onSubmit={noop} />);

  test('l’envoi réussi se dit en statut ; un refus se dit en alerte, sous le champ', () => {
    expect(card('sent')).toMatch(/role="status"[^>]*>Invitation envoyée à ada@example.org</);
    expect(card('conflict')).toMatch(/role="alert"[^>]*>Cette personne est déjà sur Meeshy/);
    expect(card('invalid')).toContain('aria-invalid="true"');
    expect(card('idle')).not.toContain('data-discover-invite-feedback');
  });

  test('« Envoyer » reste inerte tant qu’aucune adresse n’est saisie', () => {
    expect(card('idle')).toMatch(/disabled=""[^>]*data-discover-invite-send|data-discover-invite-send[^>]*disabled=""/);
  });
});

describe('hors ligne (#6419)', () => {
  test('sur un cache non vide, la liste reste et le dit', () => {
    expect(renderToStaticMarkup(<DiscoverOfflineNotice language="fr" cold={false} />)).toContain('Tu vois la liste du dernier chargement.');
  });

  test('à cache FROID, l’annonce ne promet aucune liste déjà chargée', () => {
    const html = renderToStaticMarkup(<DiscoverOfflineNotice language="fr" cold />);
    expect(html).toContain('role="status"');
    expect(html).toContain('La liste se chargera dès le retour du réseau.');
    expect(html).not.toContain('dernier chargement');
  });
});
