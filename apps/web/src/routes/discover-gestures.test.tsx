import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { decodeFriendRequest, decodePerson, type FriendRequestRecord, type PersonSummary } from '@/lib/api/friend-requests';
import type { Relationship } from '@/lib/discover/view';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { knownPerson } from '@/lib/profile/known-people';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FriendRequestRow } from './friend-request-row';
import {
  BlockedPersonRow,
  ConnectionAction,
  DiscoverError,
  DiscoverSearchField,
  DiscoverSkeleton,
  InviteCard,
  PersonResultRow,
  SuggestionPersonRow,
  type ConnectionHandlers,
  type SuggestionLook,
} from './discover-parts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;
const handlers: ConnectionHandlers = { onAdd: noop, onCancel: noop, onAccept: noop, onReject: noop };
const NOW = new Date('2026-09-13T12:00:00.000Z');

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => mounter.unmountAll());

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const wire = (overrides: Readonly<Record<string, unknown>> = {}) => ({ id: 'u-ada', username: 'ada', displayName: 'Ada Lovelace', avatar: null, ...overrides });
const ada = decodePerson(wire()) as PersonSummary;
const request = (): FriendRequestRecord =>
  decodeFriendRequest({
    id: 'f-ada',
    senderId: 'u-ada',
    receiverId: 'u-me',
    status: 'pending',
    message: null,
    createdAt: '2026-09-13T09:00:00.000Z',
    sender: wire(),
    receiver: wire({ id: 'u-me', username: 'moi', displayName: 'Moi' }),
  }) as FriendRequestRecord;

const suggestion = (props: { readonly reason: string | null; readonly onOpenProfile?: (username: string) => void; readonly writingId?: string | null; readonly relationship?: Relationship; readonly look?: SuggestionLook }) => (
  <ul>
    <SuggestionPersonRow
      language="fr"
      person={ada}
      reason={props.reason}
      relationship={props.relationship ?? { kind: 'none' }}
      handlers={handlers}
      onMessage={noop}
      onDismiss={noop}
      onOpenProfile={props.onOpenProfile ?? noop}
      writingId={props.writingId ?? null}
      {...(props.look === undefined ? {} : { look: props.look })}
    />
  </ul>
);

describe('toute l’identité d’une ligne ouvre le profil, comme iOS', () => {
  test('résultat de recherche : un seul bouton nommé « nom, @pseudo », et l’avatar n’y fait pas un second arrêt', async () => {
    const opened: string[] = [];
    const host = await mounter.mount(
      <ul>
        <PersonResultRow language="fr" person={ada} relationship={{ kind: 'none' }} handlers={handlers} onOpenProfile={(u) => opened.push(u)} />
      </ul>,
    );
    const identity = host.querySelector<HTMLButtonElement>('button[data-person-open]');
    expect(identity?.getAttribute('aria-label')).toBe('Ada Lovelace, @ada');
    expect(identity?.querySelector('[data-person-name]')?.textContent).toBe('Ada Lovelace');
    expect(identity?.querySelectorAll('a, button').length).toBe(0);
    expect(identity?.querySelector('[data-connection]')).toBeNull();
    expect(identity?.className).toContain('btn-press');
    await mounter.click(identity ?? null);
    expect(opened).toEqual(['ada']);
    expect(knownPerson('ada')).toMatchObject({ id: ada.id, displayName: 'Ada Lovelace' });
  });

  test('suggestion : le bouton d’identité dit « nom, raison », sans englober Ajouter ni l’écart', async () => {
    const opened: string[] = [];
    const host = await mounter.mount(suggestion({ reason: '3 amis en commun', onOpenProfile: (u) => opened.push(u) }));
    const identity = host.querySelector<HTMLButtonElement>('button[data-person-open]');
    expect(identity?.getAttribute('aria-label')).toBe('Ada Lovelace, 3 amis en commun');
    expect(identity?.querySelector('[data-suggestion-dismiss]')).toBeNull();
    await mounter.click(host.querySelector<HTMLElement>('[data-person-open] [data-person-name]'));
    expect(opened).toEqual(['ada']);
  });

  test('suggestion habillée : le nom du bouton dit aussi le pays et les langues que la ligne montre', async () => {
    const look: SuggestionLook = { languages: ['fr', 'en'], countryCode: 'FR', bannerUrl: null, accentColor: null, profileDecor: { avatarRing: null, banner: null, bannerFrame: null } };
    const host = await mounter.mount(suggestion({ reason: '3 amis en commun', look }));
    const identity = host.querySelector<HTMLButtonElement>('button[data-person-open]');
    expect(identity?.querySelector('[data-person-marks]')).not.toBeNull();
    expect(identity?.getAttribute('aria-label')).toBe('Ada Lovelace, 3 amis en commun, France, français, anglais');
  });
});

describe('la carte de suggestion n’a qu’une ligne secondaire, comme iOS', () => {
  test('avec une raison : la raison, sans le @pseudo', () => {
    const html = renderToStaticMarkup(suggestion({ reason: '3 amis en commun' }));
    expect(html).toContain('3 amis en commun');
    expect(html).not.toContain('data-person-handle');
  });

  test('sans raison : le @pseudo', () => {
    expect(renderToStaticMarkup(suggestion({ reason: null }))).toContain('data-person-handle');
  });
});

describe('« Écrire » d’une suggestion est le disque du kit, et montre que le tap est pris', () => {
  test('un bouton de verre nommé, au repos', () => {
    const html = renderToStaticMarkup(suggestion({ reason: null }));
    const button = html.match(/<button[^>]*data-suggestion-message[^>]*>/)?.[0] ?? '';
    expect(button).toContain('data-kit-btn-glass');
    expect(button).toContain('aria-label="Écrire à Ada Lovelace"');
    expect(button).not.toContain('aria-busy');
  });

  test('pendant l’ouverture de la conversation, il est occupé', () => {
    const html = renderToStaticMarkup(suggestion({ reason: null, writingId: 'u-ada' }));
    expect(html.match(/<button[^>]*data-suggestion-message[^>]*>/)?.[0]).toContain('aria-busy="true"');
  });
});

describe('la bascule optimiste d’une relation rebondit', () => {
  test('Ajouter → En attente rejoue le rebond du kit', async () => {
    const render = (relationship: Relationship) => <ConnectionAction language="fr" person={ada} name="Ada Lovelace" relationship={relationship} handlers={handlers} />;
    const host = await mounter.mount(render({ kind: 'none' }));
    expect(host.querySelector('.kit-toggle-pop')).toBeNull();
    await mounter.rerender(host, render({ kind: 'pendingSent', request: request() }));
    expect(host.querySelector('.kit-toggle-pop [data-connection="pendingSent"]')).not.toBeNull();
  });
});

describe('chaque bouton de la vue Amis a un état d’appui', () => {
  const pressed = (html: string, marker: string) => html.match(new RegExp(`<button[^>]*${marker}[^>]*>`))?.[0] ?? '';

  test('Refuser, Accepter, En attente, Ajouter, Annuler, Débloquer, Envoyer, effacer', () => {
    const received = renderToStaticMarkup(<FriendRequestRow language="fr" request={request()} bucket="received" now={NOW} caption={null} handlers={{ onAccept: noop, onReject: noop, onCancel: noop }} />);
    expect(pressed(received, 'data-request-reject')).toContain('btn-press');
    expect(pressed(received, 'data-request-accept')).toContain('btn-press');
    const pending = renderToStaticMarkup(<ConnectionAction language="fr" person={ada} name="Ada" relationship={{ kind: 'pendingSent', request: request() }} handlers={handlers} />);
    expect(pressed(pending, 'data-connection="pendingSent"')).toContain('btn-press');
    const none = renderToStaticMarkup(<ConnectionAction language="fr" person={ada} name="Ada" relationship={{ kind: 'none' }} handlers={handlers} />);
    expect(pressed(none, 'data-connection="none"')).toContain('btn-press');
    const sent = renderToStaticMarkup(<FriendRequestRow language="fr" request={request()} bucket="sent" now={NOW} caption={null} handlers={{ onAccept: noop, onReject: noop, onCancel: noop }} />);
    expect(pressed(sent, 'data-request-cancel')).toContain('btn-press');
    const blocked = renderToStaticMarkup(<ul><BlockedPersonRow language="fr" person={ada} onUnblock={noop} /></ul>);
    expect(pressed(blocked, 'data-unblock')).toContain('btn-press');
    const invite = renderToStaticMarkup(<InviteCard language="fr" email="a@b.c" sentTo="" status="idle" onEmailChange={noop} onSubmit={noop} />);
    expect(pressed(invite, 'data-discover-invite-send')).toContain('btn-press');
    const field = renderToStaticMarkup(<DiscoverSearchField language="fr" value="ad" onChange={noop} />);
    expect(pressed(field, 'data-discover-search-clear')).toContain('btn-press');
  });
});

describe('les états froids de la vue Amis viennent du kit', () => {
  test('l’erreur est le bloc d’état du kit, gardant ses points d’accroche, et « Réessayer » montre qu’il travaille', () => {
    const html = renderToStaticMarkup(<DiscoverError language="fr" online onRetry={noop} retrying />);
    expect(html).toContain('data-discover-error');
    expect(html).toContain('data-kit-state-block');
    expect(html).toContain('data-discover-retry');
    expect(html).toContain('aria-busy="true"');
  });

  test('le squelette est fait des rangées fantômes du kit', () => {
    const html = renderToStaticMarkup(<DiscoverSkeleton />);
    expect(html).toContain('data-discover-skeleton');
    expect(html).toContain('data-kit-person-skeleton');
  });
});
