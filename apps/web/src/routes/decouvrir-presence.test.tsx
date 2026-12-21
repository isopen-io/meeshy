import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { UserPresenceStatus } from '@meeshy/shared/utils/user-presence';

import { PersonSearchRow } from '@/components/global-search-results';
import { apiDeps } from '@/lib/api/deps';
import type { FriendActionDeps } from '@/lib/api/friend-actions';
import { appQueryClient } from '@/lib/api/query-client';
import { NotificationRow } from '@/components/notification-row';
import type { PersonSummary } from '@/lib/api/friend-requests';
import { presenceStore, type LivePresence } from '@/lib/api/presence-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';
import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import type { NotificationRecord } from '@/lib/notifications/record';
import { usePresencesOfUsers } from '@/lib/view/use-presence';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SuggestionPersonRow } from './discover-parts';
import { MyFriendsBody } from './my-friends';

/**
 * LA LOI DE VISIBILITÉ DE LA PRÉSENCE, TENUE PAR DÉCOUVRIR ET LA CLOCHE
 * (#21983, consigne porteur) — aucune pastille que le serveur ne sert pas :
 * la cloche et « Mes amis » ne lisent que la présence servie, et un Ami servi
 * sans `lastActiveAt` est « en ligne » ou rien ; une suggestion et un résultat
 * de recherche n'en peignent aucune, même quand la carte vivante la connaît.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const noop = () => undefined;
const deps: FriendActionDeps = { ...apiDeps, queryClient: appQueryClient, isOnline: () => true, viewerId: () => null };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadMyFriendsCatalog('fr'), loadNotificationRowCatalog('fr')]);
});

afterEach(() => {
  mounter.unmountAll();
  presenceStore.getState().clear();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const ada: PersonSummary = { id: 'u-ada', username: 'ada', displayName: 'Ada Lovelace', avatar: null };
const servedOnline: LivePresence = { isOnline: true, lastActiveAt: new Date().toISOString() };

const joined: NotificationRecord = {
  id: 'n-ada',
  type: 'contact_joined',
  title: 'Ada est sur Meeshy !',
  content: '',
  actor: { id: 'u-ada', username: 'ada', displayName: 'Ada Lovelace', avatar: null },
  context: {},
  metadata: {},
  state: { isRead: true, createdAt: new Date().toISOString() },
};

const bellRow = () => (
  <ul>
    <NotificationRow notification={joined} language="fr" now={new Date()} onOpen={noop} onMarkRead={noop} onDelete={noop} />
  </ul>
);

function FriendProbe() {
  const presences: readonly UserPresenceStatus[] = usePresencesOfUsers(['u-ada']);
  return (
    <MyFriendsBody
      language="fr"
      body="list"
      friends={[{ person: ada, level: 'FRIEND' }]}
      presences={presences}
      query=""
      searching={false}
      onRetry={noop}
      onWrite={noop}
      writingId={null}
      viewerId={null}
      now={new Date()}
      frame={{ current: null }}
      deps={deps}
      announce={noop}
    />
  );
}

describe('la cloche ne peint que la présence servie', () => {
  test('un acteur sans présence servie n’a aucun point', async () => {
    const host = await mounter.mount(bellRow());
    expect(host.querySelector('[data-presence]')).toBeNull();
  });

  test('servi en ligne, son point paraît : la rangée lit bien la carte servie', async () => {
    presenceStore.getState().put('u-ada', servedOnline);
    const host = await mounter.mount(bellRow());
    expect(host.querySelector('[data-presence="online"]')).not.toBeNull();
  });
});

describe('« Mes amis » : un Ami est en ligne ou rien', () => {
  test('servi hors ligne, sans activité : aucun mot, aucun point', async () => {
    presenceStore.getState().put('u-ada', { isOnline: false, lastActiveAt: null });
    const host = await mounter.mount(<FriendProbe />);
    expect(host.querySelector('[data-my-friend="u-ada"]')?.getAttribute('data-presence-word')).toBe('none');
    expect(host.querySelector('[data-presence]')).toBeNull();
  });

  test('servi en ligne, sans activité : « en ligne », jamais « récemment »', async () => {
    presenceStore.getState().put('u-ada', { isOnline: true, lastActiveAt: null });
    const host = await mounter.mount(<FriendProbe />);
    expect(host.querySelector('[data-my-friend="u-ada"]')?.getAttribute('data-presence-word')).toBe('online');
  });

  test('jamais servi : aucun mot', async () => {
    const host = await mounter.mount(<FriendProbe />);
    expect(host.querySelector('[data-my-friend="u-ada"]')?.getAttribute('data-presence-word')).toBe('none');
  });
});

describe('une suggestion et un résultat de recherche ne peignent aucune pastille', () => {
  test('même quand la carte vivante connaît la personne', async () => {
    presenceStore.getState().put('u-ada', servedOnline);
    const host = await mounter.mount(
      <ul>
        <SuggestionPersonRow language="fr" person={ada} reason={null} relationship={{ kind: 'none' }} handlers={{ onAdd: noop, onCancel: noop, onAccept: noop, onReject: noop }} onMessage={noop} onDismiss={noop} onOpenProfile={noop} writingId={null} />
        <PersonSearchRow person={ada} />
      </ul>,
    );
    expect(host.querySelector('[data-suggestion="u-ada"]')).not.toBeNull();
    expect(host.querySelector('[data-search-person="u-ada"]')).not.toBeNull();
    expect(host.querySelector('[data-presence]')).toBeNull();
  });
});
