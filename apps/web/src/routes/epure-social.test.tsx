import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadCommunityMembershipCatalog } from '@/lib/i18n-community-membership-catalog';
import { loadSoundsMineCatalog } from '@/lib/i18n-sounds-mine-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { NOTIFICATION_CATEGORIES } from '@/lib/notifications/categories';
import type { CommunityMember } from '@/lib/api/community-members';

import { BookmarksEmpty } from './bookmarks';
import { CallsEmpty, CallsSearchRow } from './calls-parts';
import { KeypadStatusView } from './calls-keypad-parts';
import { CommunitiesEmpty, CommunityConversationsEmpty, CommunityConversationsSection, PrivacyToggle } from './communities-parts';
import { CommunityStats } from './community-detail-parts';
import { MemberRow } from './community-members-parts';
import { CommunityPostsEmpty } from './community-posts';
import { DiscoverEmpty, DiscoverHeader } from './discover-parts';
import { FriendRequestRow } from './friend-request-row';
import { FeedEmpty } from './feed';
import { NotificationCategoryRail, NotificationsEmpty } from './notifications';
import { LanguagesSection } from './profile-sections';
import { ReelsEmpty } from './reels';
import { SoundsMineEmpty } from './sounds-mine';
import { StarredMessagesEmpty } from './starred-messages';
import { StoriesEmpty } from './stories';
import { MyStoriesEmpty } from './stories-mine';
import { ProfilePostsEmpty } from './user-profile-states';
import { ProfileRelationSection, ProfileSafetySection } from './user-profile-sections';
import { ProfileTabs } from '@/components/profile-tabs';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/notifications' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadCirclesCatalog('fr');
  await loadCommunityMembershipCatalog('fr');
  await loadSoundsMineCatalog('fr');
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(unmountAll);

/** Ce que l'œil lit : le texte `sr-only` (la note d'un (i) replié) en est ôté. */
const seen = (html: string): string =>
  html
    .replace(/<(p|span|div)\b[^>]*\bsr-only\b[^>]*>[^<]*<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** Ce que le lecteur d'écran entend : tout le texte, repliés compris. */
const heard = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const CATALOG_DIR = new URL('../lib/interface-catalogs/', import.meta.url).pathname;
const catalogSources = readdirSync(CATALOG_DIR)
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
  .map((name) => ({ name, source: readFileSync(CATALOG_DIR + name, 'utf8') }));
const filesDeclaring = (key: string): number => catalogSources.filter(({ source }) => source.includes(`'${key}':`)).length;

/**
 * ÉPURE 1/3 (#18196, #17584) — découvrir, profil, appels et états vides.
 * Un état vide TIENT EN UNE LIGNE : le titre, plus l'action s'il en existe une.
 * Ce qui quitte l'écran n'est pas perdu : il passe derrière un (i) nommé par sa
 * question, ou il disparaît avec sa clé, des SEPT langues.
 */
describe('les clés sans lecteur disparaissent des sept langues', () => {
  const REMOVED = [
    'notifications.empty.subtitle',
    'discover.requests.intent',
    'discover.requests.empty.received.subtitle',
    'discover.requests.empty.sent.subtitle',
    'discover.blocked.empty.subtitle',
    'calls.empty.subtitle',
    'calls.empty.missed.subtitle',
    'keypad.prompt.subtitle',
    'community.list.empty.subtitle',
    'community.posts.empty.body',
    'userProfile.conversations.emptyBody',
    'userProfile.posts.emptyBody',
    'hashtag.empty.body',
    'feed.empty.subtitle',
    'storiesMine.empty.subtitle',
    'reels.empty.hint',
    'comments.empty.hint',
    'story.views.empty.subtitle',
    'viewerEngagement.empty.subtitle',
    'community.detail.stats.members',
    'profile.language.primary.subtitle',
  ];
  for (const key of REMOVED) {
    test(`« ${key} » n’existe plus dans aucun catalogue`, () => {
      expect(filesDeclaring(key)).toBe(0);
    });
  }

  const ADDED = [
    'circles.intro',
    'circles.empty.question',
    'profile.language.intro',
    'community.create.privacy.question',
    'bookmarks.empty.question',
    'starred.messages.empty.question',
    'stories.empty.question',
    'soundsMine.empty.question',
    'calls.search.placeholder',
    'action.more',
  ];
  for (const key of ADDED) {
    test(`« ${key} » est écrite dans les sept langues`, () => {
      expect(filesDeclaring(key)).toBe(7);
    });
  }
});

describe('/notifications : trois pastilles et « Plus »', () => {
  const noop = () => undefined;
  const pills = (html: string): number => (html.match(/data-category="/g) ?? []).length;

  test('au repos : Toutes, Non lues, Messages, et « Plus »', () => {
    const html = renderToStaticMarkup(<NotificationCategoryRail language="fr" selected="all" onSelect={noop} />);
    expect(pills(html)).toBe(3);
    expect(seen(html)).toBe('Toutes Non lues Messages Plus');
    expect(html).toContain('aria-expanded="false"');
  });

  test('la catégorie active, rangée, reste lue sur la pastille « Plus »', () => {
    const html = renderToStaticMarkup(<NotificationCategoryRail language="fr" selected="mentions" onSelect={noop} />);
    expect(seen(html)).toContain('Mentions');
    expect(seen(html)).not.toContain('Plus');
    expect(html).toContain('aria-label="Plus : Mentions"');
  });

  test('ce nom se dit avec la ponctuation de chaque langue, jamais l’espace française devant les deux-points', async () => {
    await loadInterfaceCatalog('en');
    await loadInterfaceCatalog('ar');
    const en = renderToStaticMarkup(<NotificationCategoryRail language="en" selected="mentions" onSelect={noop} />);
    const ar = renderToStaticMarkup(<NotificationCategoryRail language="ar" selected="mentions" onSelect={noop} />);
    expect(en).toContain('aria-label="More: Mentions"');
    expect(ar).not.toContain(' : ');
  });

  test('« Plus » rend atteintes les neuf autres catégories, et choisir en referme la liste', async () => {
    const chosen: string[] = [];
    const host = await mount(<NotificationCategoryRail language="fr" selected="all" onSelect={(category) => chosen.push(category)} />);
    const more = host.querySelector<HTMLButtonElement>('[data-category-more]');
    if (more === null) throw new Error('« Plus » absent');
    const { act } = await import('react');
    act(() => more.click());
    expect(host.querySelectorAll('[data-category]').length).toBe(NOTIFICATION_CATEGORIES.length);
    const calls = host.querySelector<HTMLButtonElement>('[data-category="calls"]');
    if (calls === null) throw new Error('« Appels » inatteignable');
    act(() => calls.click());
    expect(chosen).toEqual(['calls']);
    expect(host.querySelectorAll('[data-category]').length).toBe(3);
  });
});

describe('un état vide tient en une ligne', () => {
  test('notifications : le titre, plus sa sortie (#25786)', () => {
    const text = seen(renderToStaticMarkup(<NotificationsEmpty language="fr" category="all" onExit={() => undefined} />));
    expect(text).toBe('Aucune notification Actualiser');
  });

  test('appels : le titre seul, sous « Tous » comme sous « Manqués »', () => {
    expect(seen(renderToStaticMarkup(<CallsEmpty language="fr" filter="all" />)).split(' ').length).toBeLessThanOrEqual(4);
    expect(seen(renderToStaticMarkup(<CallsEmpty language="fr" filter="missed" />)).split(' ').length).toBeLessThanOrEqual(4);
  });

  test('clavier d’appel : ni sous-titre redit, ni consigne', () => {
    const html = renderToStaticMarkup(<KeypadStatusView language="fr" status="idle" onRetry={() => undefined} />);
    expect(html).not.toContain('<p');
    const none = renderToStaticMarkup(<KeypadStatusView language="fr" status="none" onRetry={() => undefined} />);
    expect(none.match(/<p /g)?.length).toBe(1);
  });

  test('découvrir : DiscoverEmpty sans sous-titre ne rend que le titre', () => {
    const html = renderToStaticMarkup(<DiscoverEmpty data="blocked" glyph={null} title="Aucune personne bloquée" />);
    expect(html.match(/<p /g)?.length).toBe(1);
  });

  test('communautés, conversations, publications, flux, réels, stories : une ligne', () => {
    const one = (html: string): void => expect(html.match(/<p\b/g)?.length ?? 0).toBeLessThanOrEqual(1);
    one(renderToStaticMarkup(<CommunityConversationsEmpty language="fr" />));
    one(renderToStaticMarkup(<CommunityPostsEmpty language="fr" />));
    one(renderToStaticMarkup(<FeedEmpty />));
    one(renderToStaticMarkup(<ReelsEmpty language="fr" />));
    one(renderToStaticMarkup(<MyStoriesEmpty language="fr" />));
    expect(seen(renderToStaticMarkup(<CommunitiesEmpty language="fr" />))).not.toContain('Rejoignez ou créez');
  });

  test('les conversations d’une communauté se disent « Aucune conversation »', () => {
    expect(seen(renderToStaticMarkup(<CommunityConversationsEmpty language="fr" />))).toBe('Aucune conversation');
  });

  test('profil : la liste vide de publications ne dit que son titre ; filtrée, elle ne dit que ce qui manque et rend son geste', () => {
    const all = renderToStaticMarkup(<ProfilePostsEmpty language="fr" filter="all" onClear={() => undefined} />);
    expect(all.match(/<p\b/g)?.length).toBe(1);
    const reels = renderToStaticMarkup(<ProfilePostsEmpty language="fr" filter="reels" onClear={() => undefined} />);
    expect(reels.match(/<p\b/g)?.length).toBe(1);
  });
});

describe('l’explication d’un état vide passe derrière un (i) nommé par sa QUESTION', () => {
  const cases: ReadonlyArray<readonly [string, () => string, string, RegExp]> = [
    ['enregistrés', () => renderToStaticMarkup(<BookmarksEmpty />), 'Comment enregistrer une publication ?', /signet/],
    ['favoris', () => renderToStaticMarkup(<StarredMessagesEmpty />), 'Comment ajouter un favori ?', /Appuyez longuement/],
    ['sons', () => renderToStaticMarkup(<SoundsMineEmpty language="fr" />), 'D’où viennent mes sons ?', /extraits de vos vidéos/],
    ['stories', () => renderToStaticMarkup(<StoriesEmpty language="fr" />), 'Combien de temps dure une story ?', /vingt heures/],
  ];
  for (const [name, render, question, note] of cases) {
    test(`${name} : le (i) porte la question, la note reste lue mais n’est pas vue`, () => {
      const html = render();
      expect(html).toContain(`aria-label="${question}"`);
      expect(html).toContain('aria-expanded="false"');
      expect(heard(html)).toMatch(note);
      expect(seen(html)).not.toMatch(note);
    });
  }

  test('l’action de l’état vide reste visible (enregistrés, favoris, stories)', () => {
    expect(seen(renderToStaticMarkup(<BookmarksEmpty />))).toContain('Ouvrir le Flux');
    expect(seen(renderToStaticMarkup(<StarredMessagesEmpty />))).toContain('Ouvrir les conversations');
    expect(seen(renderToStaticMarkup(<StoriesEmpty language="fr" />))).toMatch(/Créer|story/i);
  });

  test('sons : le titre est le mot du lexique', () => {
    expect(seen(renderToStaticMarkup(<SoundsMineEmpty language="fr" />))).toBe('Aucun son');
  });
});

describe('/discover', () => {
  const header = renderToStaticMarkup(<DiscoverHeader language="fr" />);

  test('l’en-tête au repos ne dit que son titre : la liste à part se range derrière ⋯ (#21317, #21589, #21983)', () => {
    expect(seen(header)).toBe('Amis');
    expect(header).not.toContain('Bloqués');
    expect(header).not.toContain('role="tab');
  });

  test('une demande reçue montre le message du demandeur, et rien quand il n’en a pas laissé', () => {
    const base = {
      id: 'r1',
      senderId: 'u-ada',
      receiverId: 'u-me',
      status: 'pending',
      createdAt: '2026-11-14T09:00:00.000Z',
      sender: { id: 'u-ada', username: 'ada', displayName: 'Ada', avatar: null },
      receiver: null,
    } as const;
    const withMessage = renderToStaticMarkup(
      <FriendRequestRow language="fr" request={{ ...base, message: 'Salut, c’est Ada' }} bucket="received" now={new Date('2026-11-14T10:00:00.000Z')} caption={null} handlers={{ onAccept: () => undefined, onReject: () => undefined, onCancel: () => undefined }} />,
    );
    const without = renderToStaticMarkup(
      <FriendRequestRow language="fr" request={{ ...base, message: null }} bucket="received" now={new Date('2026-11-14T10:00:00.000Z')} caption={null} handlers={{ onAccept: () => undefined, onReject: () => undefined, onCancel: () => undefined }} />,
    );
    expect(seen(withMessage)).toContain('Salut, c’est Ada');
    expect(without).not.toContain('data-request-message');
    expect(seen(without)).not.toContain('Souhaite entrer en contact');
  });
});

describe('/calls : la recherche tient en un mot', () => {
  test('le champ affiche « Rechercher », son nom accessible garde la précision', () => {
    const html = renderToStaticMarkup(
      <ul>
        <CallsSearchRow language="fr" search={{ value: '', onChange: () => undefined }} />
      </ul>,
    );
    expect(html).toContain('placeholder="Rechercher"');
    expect(html).toContain('aria-label="Rechercher un nom"');
  });
});

describe('une communauté', () => {
  test('la confidentialité se nomme, et « Qui peut rejoindre ? » ouvre l’explication', () => {
    const html = renderToStaticMarkup(<PrivacyToggle language="fr" isPrivate onToggle={() => undefined} />);
    expect(html).toContain('aria-label="Qui peut rejoindre ?"');
    expect(seen(html)).toBe('Communauté privée');
    expect(heard(html)).toContain('Seuls les membres invités');
    expect(html).toContain('aria-describedby="community-privacy-caption"');
    expect(html).toContain('id="community-privacy-caption"');
  });

  test('la section d’un onglet actif ne redit pas son nom', () => {
    const html = renderToStaticMarkup(<CommunityConversationsSection>{null}</CommunityConversationsSection>);
    expect(html).not.toContain('<h2');
    expect(seen(html)).toBe('');
  });

  test('le nombre de membres passe dans la carte des compteurs, une seule fois', () => {
    const html = renderToStaticMarkup(
      <CommunityStats language="fr" community={{ id: 'c1', identifier: 'c1', name: 'C', description: null, avatar: null, banner: null, isPrivate: false, createdBy: null, memberCount: 1284, conversationCount: 2 }} />,
    );
    expect(seen(html).replace(/ | /g, ' ')).toBe('1 284 Membres 2 Conversations');
  });

  test('un membre garde son rôle pour le lecteur d’écran, plus pour l’œil — la section le porte', () => {
    const member: CommunityMember = { id: 'row-1', userId: 'u-bob', role: 'moderator', name: 'Bob Diallo', username: 'bob', avatar: null, online: false };
    const html = renderToStaticMarkup(
      <ul>
        <MemberRow
          language="fr"
          member={member}
          isViewer={false}
          gestures={{ roles: [], canRemove: false }}
          expanded={false}
          pending={false}
          onToggle={() => undefined}
          onRole={() => undefined}
          onRemove={() => undefined}
          first
        />
      </ul>,
    );
    expect(heard(html)).toContain('Modérateur');
    expect(seen(html)).toContain('Bob Diallo');
    expect(seen(html)).not.toContain('Modérateur');
  });
});

describe('/me et /u : les repères restent, le reste se range', () => {
  test('le bloc Langues dit au repos ce qu’il fait, une seule fois pour les trois rangs', () => {
    const html = renderToStaticMarkup(
      <LanguagesSection language="fr" systemLanguage="fr" regionalLanguage="en" customDestinationLanguage={null} disabled={false} onOpen={() => undefined} onClear={() => undefined} />,
    );
    expect(seen(html)).toContain('Le contenu est traduit dans la première de ces langues qui est disponible.');
    expect(html).not.toContain('Le contenu sera traduit dans cette langue');
  });

  test('les onglets du profil sont entiers : pas d’icône, pas de troncature', () => {
    const html = renderToStaticMarkup(<ProfileTabs language="fr" tabs={['details', 'conversations', 'posts']} active="details" onChange={() => undefined} idBase="t" />);
    expect(seen(html)).toContain('Conversations');
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('truncate');
  });

  const relation = (actions: readonly ('add' | 'write' | 'block' | 'report')[]) => (
    <ProfileRelationSection
      language="fr"
      relation={{ kind: 'none' }}
      actions={actions}
      name="Ada"
      signedIn
      online
      busy={false}
      onAction={() => undefined}
    />
  );

  test('au repos : Ajouter et Écrire ; Bloquer et Signaler ne s’y glissent pas — ils ferment la face, visibles', () => {
    const html = renderToStaticMarkup(relation(['add', 'write', 'block', 'report']));
    expect(html).toContain('data-profile-action="add"');
    expect(html).toContain('data-profile-action="write"');
    expect(html).not.toContain('data-profile-action="block"');
    expect(html).not.toContain('data-profile-action="report"');
    expect(html).not.toContain('data-profile-more');
    const safety = renderToStaticMarkup(
      <ProfileSafetySection language="fr" kinds={['block', 'report']} name="Ada" disabled={false} onAction={() => undefined} />,
    );
    expect(safety).toContain('data-profile-action="block"');
    expect(safety).toContain('data-profile-action="report"');
  });

  test('sans geste rare, aucun ⋯', () => {
    expect(renderToStaticMarkup(relation(['add', 'write']))).not.toContain('data-profile-more');
  });
});

describe('le filet des onglets du profil glisse d’un onglet à l’autre (#18331)', () => {
  const renderTabs = (active: 'details' | 'conversations' | 'posts') => (
    <ProfileTabs language="fr" tabs={['details', 'conversations', 'posts']} active={active} onChange={() => undefined} idBase="glissant" />
  );

  const indicator = (host: ParentNode): HTMLElement => {
    const node = host.querySelector<HTMLElement>('[data-profile-tab-indicator]');
    if (node === null) throw new Error('indicateur de l’onglet actif absent');
    return node;
  };

  test('un seul indicateur, positionné par translateX selon l’onglet actif ; aria-selected inchangé', async () => {
    const host = await mount(renderTabs('details'));
    expect(host.querySelectorAll('[data-profile-tab-indicator]')).toHaveLength(1);
    expect(indicator(host).closest('[role="tab"]')).toBeNull();
    expect(indicator(host).style.transform).toBe('translateX(0%)');
    expect(indicator(host).style.transition.includes('transform') || indicator(host).classList.contains('transition-transform')).toBe(true);
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-profile-tab')).toBe('details');

    await rerender(host, renderTabs('posts'));
    expect(host.querySelectorAll('[data-profile-tab-indicator]')).toHaveLength(1);
    expect(indicator(host).style.transform).toBe('translateX(200%)');
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-profile-tab')).toBe('posts');

    await rerender(host, renderTabs('conversations'));
    expect(host.querySelectorAll('[data-profile-tab-indicator]')).toHaveLength(1);
    expect(indicator(host).style.transform).toBe('translateX(100%)');
    expect([...host.querySelectorAll('[role="tab"]')].map((node) => node.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
  });
});
