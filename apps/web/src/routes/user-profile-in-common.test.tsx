import { beforeAll, describe, expect, test } from 'bun:test';

import type { InCommon } from '@/lib/api/in-common';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { inCommonDigestOf } from '@/lib/profile/in-common';
import { kitMount } from '@/test-support/kit-mount';
import { act, type ReactNode } from 'react';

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
    <ProfileInCommonSection language="fr" userId="u1" digest={inCommonDigestOf({ conversations, served })}>
      {children}
    </ProfileInCommonSection>,
  );

/** Les sections à la demande se posent au tour suivant. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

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

  test('les photos partagées s’ouvrent sur leur conversation', async () => {
    await import('./user-profile-shared-media');
    const container = view(
      { ...none, media: { state: 'open', total: 5, items: [{ id: 'm1', kind: 'image', conversationId: 'c1', src: '/t/1.jpg', name: 'plage.jpg' }] } },
      1,
    );
    await settle();
    const media = container.querySelector('[data-in-common-media]');
    expect(media).not.toBeNull();
    expect(media?.querySelector('img')?.getAttribute('alt')).toBe('');
  });

  test('« Notre histoire » relie ses étapes et vient avant les médias partagés (#20538)', async () => {
    await Promise.all([import('./user-profile-history'), import('./user-profile-shared-media')]);
    const at = (month: number, day: number) => new Date(new Date().getFullYear(), month, day, 12).getTime();
    const container = view(
      {
        ...none,
        media: { state: 'open', total: 1, items: [{ id: 'm1', kind: 'image', conversationId: 'c1', src: '/t/1.jpg', name: '' }] },
        history: [{ kind: 'first-message', at: at(0, 3) }, { kind: 'level', level: 'FRIEND', at: at(1, 6) }, { kind: 'messages-milestone', count: 1000, at: at(1, 9) }],
      },
      1,
    );
    await settle();
    const history = container.querySelector('[data-in-common-history]');
    const steps = [...(history?.querySelectorAll('[role="listitem"]') ?? [])].map((step) => step.textContent?.replace(/\s/gu, ' ') ?? '');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain('Premier message3 janv.');
    expect(steps[1]).toContain('Ami');
    expect(steps[2]).toContain('1 000 messages');
    const media = container.querySelector('[data-in-common-media]');
    expect(history !== null && media !== null && Boolean(history.compareDocumentPosition(media) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  test('sans histoire servie, ou réduite à une étape, aucun bloc', () => {
    expect(view(none, 1).querySelector('[data-in-common-history]')).toBeNull();
    expect(inCommonDigestOf({ conversations: 1, served: { ...none, history: [{ kind: 'first-message', at: 0 }] } })?.history).toEqual([]);
  });
});
