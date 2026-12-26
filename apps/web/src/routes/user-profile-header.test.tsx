import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { PublicProfile } from '@/lib/api/public-profile';
import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { AuthorStoryRing } from '@/lib/view/author-story-ring';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileHero } from './user-profile-header';

/**
 * **L'AVATAR DU HÉROS D'UNE FICHE D'AUTRUI** (#24836, jumelle web de #24679) —
 * toucher ouvre la story non vue, sinon la photo en plein écran ; l'appui long
 * offre stories, photo, écrire — jamais « Voir le profil », on y est déjà.
 * Identité grisée (fiche bloquée) : aucun toucher, aucun menu.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
});

const profileOf = (overrides: Partial<PublicProfile> = {}): PublicProfile => ({
  id: 'u-grace',
  username: 'grace',
  displayName: 'Grace Hopper',
  avatar: 'https://static.test/grace.webp',
  banner: null,
  bio: null,
  createdAt: null,
  ...overrides,
});

const UNSEEN: AuthorStoryRing = { entryStoryId: 'story-grace-1', unseen: true };
const SEEN: AuthorStoryRing = { entryStoryId: 'story-grace-1', unseen: false };

const hero = (overrides: {
  readonly profile?: PublicProfile;
  readonly storyRing?: AuthorStoryRing;
  readonly canWrite?: boolean;
  readonly isMuted?: boolean;
  readonly isDirect?: boolean;
  readonly onWrite?: () => void;
} = {}) => (
  <ProfileHero
    profile={overrides.profile ?? profileOf()}
    name="Grace Hopper"
    accent="#4F46E5"
    presence={null}
    {...(overrides.storyRing === undefined ? {} : { storyRing: overrides.storyRing })}
    {...(overrides.canWrite === undefined ? {} : { canWrite: overrides.canWrite })}
    {...(overrides.isMuted === undefined ? {} : { isMuted: overrides.isMuted })}
    {...(overrides.isDirect === undefined ? {} : { isDirect: overrides.isDirect })}
    {...(overrides.onWrite === undefined ? {} : { onWrite: overrides.onWrite })}
  />
);

const entriesOf = (host: ParentNode): string[] =>
  [...host.querySelectorAll<HTMLElement>('[data-avatar-menu-entry]')].map((node) => node.dataset.avatarMenuEntry ?? '');

const contextMenuOn = (target: Element) =>
  act(() => {
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
  });

const avatarTarget = (host: ParentNode): Element => {
  const target = host.querySelector('[data-avatar-menu-trigger] a, [data-avatar-menu-trigger] button, [data-profile-open-image="avatar"], a[href^="/story/"]');
  if (target === null) throw new Error('avatar du héros introuvable');
  return target;
};

describe('le toucher du héros', () => {
  test('story NON VUE : l’avatar mène à la story, pas à la photo', async () => {
    const host = await mounter.mount(hero({ storyRing: UNSEEN }));
    await mounter.settle();

    expect(host.querySelector('a[href="/story/story-grace-1"]')).not.toBeNull();
    expect(host.querySelector('[data-profile-open-image="avatar"]')).toBeNull();
  });

  test('story NON VUE sans photo servie : l’avatar mène quand même à la story', async () => {
    const host = await mounter.mount(hero({ profile: profileOf({ avatar: null }), storyRing: UNSEEN }));
    await mounter.settle();

    expect(host.querySelector('a[href="/story/story-grace-1"]')).not.toBeNull();
  });

  test('stories toutes vues : l’avatar ouvre la photo en plein écran', async () => {
    const host = await mounter.mount(hero({ storyRing: SEEN }));
    await mounter.settle();

    expect(host.querySelector('[data-profile-open-image="avatar"]')).not.toBeNull();
    expect(host.querySelector('a[href^="/story/"]')).toBeNull();
  });

  test('sans story : l’avatar ouvre la photo, comme avant', async () => {
    const host = await mounter.mount(hero());
    await mounter.settle();

    expect(host.querySelector('[data-profile-open-image="avatar"]')).not.toBeNull();
  });
});

describe('l’appui long du héros', () => {
  test('stories, photo puis écrire — jamais « Voir le profil »', async () => {
    const host = await mounter.mount(hero({ storyRing: UNSEEN, canWrite: true }));
    await mounter.settle();
    contextMenuOn(avatarTarget(host));

    expect(entriesOf(host)).toEqual(['story', 'photo', 'write']);
  });

  test('depuis la conversation DIRECTE avec elle, « écrire » se tait', async () => {
    const host = await mounter.mount(hero({ storyRing: SEEN, canWrite: true, isDirect: true }));
    await mounter.settle();
    contextMenuOn(avatarTarget(host));

    expect(entriesOf(host)).toEqual(['story', 'photo']);
  });

  test('sans droit d’écriture, pas d’entrée « écrire »', async () => {
    const host = await mounter.mount(hero({ storyRing: SEEN, canWrite: false }));
    await mounter.settle();
    contextMenuOn(avatarTarget(host));

    expect(entriesOf(host)).toEqual(['story', 'photo']);
  });

  test('« écrire » appelle l’hôte de la fiche', async () => {
    const writes: string[] = [];
    const host = await mounter.mount(hero({ storyRing: SEEN, canWrite: true, onWrite: () => writes.push('write') }));
    await mounter.settle();
    contextMenuOn(avatarTarget(host));
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-avatar-menu-entry="write"]')?.click();
    });

    expect(writes).toEqual(['write']);
  });
});

describe('identité grisée (fiche bloquée)', () => {
  test('ni toucher ni menu : l’avatar reste un visage', async () => {
    const host = await mounter.mount(hero({ storyRing: UNSEEN, canWrite: true, isMuted: true }));
    await mounter.settle();

    expect(host.querySelector('a[href^="/story/"]')).toBeNull();
    expect(host.querySelector('[data-profile-open-image="avatar"]')).toBeNull();
    expect(host.querySelector('[data-avatar-menu-trigger]')).toBeNull();
    contextMenuOn(host.querySelector('.avatar-root') ?? host);
    expect(entriesOf(host)).toEqual([]);
  });
});
