import { beforeAll, describe, expect, test } from 'bun:test';

import type { InCommon } from '@/lib/api/in-common';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { inCommonDigestOf } from '@/lib/profile/in-common';
import { kitMount } from '@/test-support/kit-mount';
import type { ReactNode } from 'react';

import { ProfileConversationsSection } from './user-profile-conversations';

import { ProfileInCommonSection } from './user-profile-in-common';

/**
 * « EN COMMUN » SUR LA VITRINE D'UN AUTRE (#19343) — dessiné par le kit, gardé partie par partie : une partie que le
 * cercle commun ferme n'est ni rendue ni comptée, « rien en commun » ne se dit jamais sur une ignorance, et le vide a
 * une sortie.
 */

const { mount } = kitMount();

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});

const none: InCommon = { communities: null, friends: null, media: null };
const club = (id: string, memberCount: number | null = 12) => ({ id, identifier: id, name: `Club ${id}`, avatar: null, isPrivate: false, memberCount });
const friend = (id: string, displayName: string) => ({ id, username: id, displayName, avatar: null });

const view = (served: InCommon | null, conversations: number | null = 0, children: ReactNode = null) =>
  mount(
    <ProfileInCommonSection language="fr" digest={inCommonDigestOf({ conversations, served })}>
      {children}
    </ProfileInCommonSection>,
  );

const conversations = ({ loading, failed }: { readonly loading: boolean; readonly failed: boolean }) => (
  <ProfileConversationsSection language="fr" conversations={[]} viewerId="me" loading={loading} failed={failed} onRetry={() => undefined} />
);

describe('ProfileInCommonSection', () => {
  test('les parties ouvertes se montrent : résumé, une carte par communauté, la pile des amis', () => {
    const container = view(
      {
        ...none,
        communities: { state: 'open', total: 2, items: [club('a'), club('b', null)] },
        friends: { state: 'open', total: 12, items: [friend('mina', 'Mina Diallo'), friend('kwame', 'Kwame')] },
      },
      6,
    );
    expect(container.querySelector('[data-in-common-summary]')?.textContent).toBe('6 conversations · 2 communautés · 12 amis');
    const cards = Array.from(container.querySelectorAll('[data-in-common-community]'));
    expect(cards.map((card) => card.getAttribute('data-in-common-community'))).toEqual(['a', 'b']);
    expect(cards[0]?.textContent).toContain('12 membres');
    expect(cards[1]?.textContent).not.toContain('membres');
    expect(container.querySelector('[data-in-common-friends]')?.textContent).toContain('Mina, Kwame et 10 autres');
  });

  test('une partie fermée n’est ni rendue ni comptée', () => {
    const container = view(
      { communities: { state: 'locked', circle: 'COMMUNITY' }, friends: { state: 'locked', circle: 'FRIEND' }, media: { state: 'locked', circle: 'ACQUAINTANCE' } },
      3,
    );
    expect(container.querySelector('[data-in-common-communities]')).toBeNull();
    expect(container.querySelector('[data-in-common-friends]')).toBeNull();
    expect(container.querySelector('[data-in-common-media]')).toBeNull();
    expect(container.querySelector('[data-in-common-summary]')?.textContent).toBe('3 conversations');
  });

  test('rien en commun : la phrase seule, écrire vit au bouton « Parler » de la Vitrine', () => {
    const container = view(none, 0);
    expect(container.querySelector('[data-in-common-empty]')).not.toBeNull();
    expect(container.querySelector('[data-in-common-first-message]')).toBeNull();
  });

  test('tant que rien n’est connu, ni vide ni chiffre : un chargement annoncé', () => {
    const container = view(null, 2);
    expect(container.querySelector('[data-in-common-empty]')).toBeNull();
    expect(container.querySelector('[data-in-common-summary]')).toBeNull();
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  test('le chargement scintille par les squelettes du kit : une ligne, puis une carte (#21806)', () => {
    const container = view(null, 2);
    const busy = container.querySelector('[data-in-common] [aria-busy="true"]');
    expect([...(busy?.querySelectorAll('[data-kit-skeleton]') ?? [])].map((node) => node.getAttribute('data-shape'))).toEqual(['line', 'card']);
    expect(busy?.querySelector('.sr-only')?.textContent).not.toBe('');
  });

  test('conversations en échec et rien d’autre en commun : « Réessayer », jamais « rien en commun »', () => {
    const container = view(none, null, conversations({ loading: false, failed: true }));
    expect(container.querySelector('[data-profile-conversations-retry]')).not.toBeNull();
    expect(container.textContent).not.toContain('Vous n’avez encore rien en commun');
    expect(container.querySelector('[data-in-common-empty]')).toBeNull();
  });

  test('pendant le chargement des conversations, un seul état d’attente', () => {
    const container = view(none, null, conversations({ loading: true, failed: false }));
    expect(container.querySelectorAll('[data-in-common] [aria-busy="true"]').length).toBe(1);
  });

  test('un compte de 1 se dit au singulier', () => {
    const container = view({ ...none, communities: { state: 'open', total: 1, items: [club('a')] }, friends: { state: 'open', total: 1, items: [friend('mina', 'Mina')] } }, 1);
    expect(container.querySelector('[data-in-common-summary]')?.textContent).toBe('1 conversation · 1 communauté · 1 ami');
  });

  test('les photos partagées s’ouvrent sur leur conversation', () => {
    const container = view(
      { ...none, media: { state: 'open', total: 5, items: [{ id: 'm1', kind: 'image', conversationId: 'c1', src: '/t/1.jpg', name: 'plage.jpg' }] } },
      1,
    );
    const media = container.querySelector('[data-in-common-media]');
    expect(media).not.toBeNull();
    expect(media?.querySelector('img')?.getAttribute('alt')).toBe('');
  });
});
