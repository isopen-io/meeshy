import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { RELATION_LINKS_QUERY_KEY } from '@/lib/api/friends-keys';
import { appQueryClient } from '@/lib/api/query-client';
import { STATUS_MOODS_QUERY_KEY, type StatusMoodPost } from '@/lib/api/stories';
import { BATTERY_STATES_QUERY_KEY } from '@/lib/battery/battery-live';
import { loadBatteryCatalog } from '@/lib/i18n-battery-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { BUILTIN_RING_PACKS } from '@/lib/profile-decor/catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import type { ConversationFlags } from '@/lib/api/preferences';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import type { Conversation, Participant } from '@/lib/api/types';
import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';

import { AuthorAvatar } from './author-avatar';
import { Avatar } from './avatar';
import { LensRow } from './lens-row';
import { PeerAvatar } from './peer-avatar';
import { ThreadHeader } from './thread-header';

/**
 * **PARTOUT OÙ UN AVATAR S'AFFICHE, HUMEUR, BATTERIE, PRÉSENCE ET CERCLE SE POSENT PAR-DESSUS** (#25388, demande porteur
 * du 2026-12-21). Deux moitiés : l'avatar d'une personne PORTE ce que la passerelle a servi à ce lecteur (sans que
 * l'hôte ait à s'en souvenir), et ce qu'il porte se peint AU-DESSUS de l'anneau et de la décoration, dans une couche
 * que rien d'extérieur ne fait passer dessous.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

const ADA = 'a'.repeat(24);
const filet = BUILTIN_RING_PACKS[0]!.items[0]!;
const masque = BUILTIN_RING_PACKS.find((pack) => pack.slug === 'cadres-illustres')!.items.find((item) => item.key === 'masque-felin')!;

/**
 * La connexion temps réel des fixtures s'ouvre UNE fois par processus, au premier changement de session, après un
 * `import()` qui résout à son rythme ; sa première authentification relit « Mes cercles » (`catchUpFirstAuthentication`),
 * et sous fixtures la relecture sert `[]`. Ouverte au milieu d'un témoin, elle effaçait le lien servi une fois sur
 * trois (#25633) : on l'ouvre donc avant le premier témoin, et sa relecture ne tombe sur aucun cache servi.
 */
const openFixturesRealtime = async () => {
  const { watchLiveSocket } = await import('@/lib/api/realtime');
  await new Promise<void>((resolve) => {
    const stop = watchLiveSocket(() => {
      queueMicrotask(() => stop());
      resolve();
      return () => undefined;
    });
    sessionStore.setState({ session: { status: 'anonymous' } });
  });
};

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadBatteryCatalog('fr');
  await loadNotificationRowCatalog('fr');
  await openFixturesRealtime();
  appQueryClient.clear();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
  sessionStore.setState({ session: { status: 'anonymous' } });
});

const moodPost = (authorId: string, emoji: string): StatusMoodPost => ({ id: `post-${authorId}`, authorId, moodEmoji: emoji });

const serve = ({ who = ADA, circle = true, battery = true, mood }: { readonly who?: string; readonly circle?: boolean; readonly battery?: boolean; readonly mood?: string }) => {
  if (circle) appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [{ userId: who, effectiveLevel: 'CLOSE', grantedByMe: 'CLOSE' }]);
  if (battery) {
    appQueryClient.setQueryData(BATTERY_STATES_QUERY_KEY, {
      [who]: { userId: who, phase: 'low', level: 18, charging: false, lowPower: false, measuredAt: new Date().toISOString(), receivedAt: Date.now() },
    });
  }
  if (mood !== undefined) appQueryClient.setQueryData(STATUS_MOODS_QUERY_KEY, [moodPost(who, mood)]);
};

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
/** Attend qu'un marqueur paraisse : un catalogue ou un chunk arrive à son rythme, jamais en un tour fixe. */
const until = async (host: Element, mark: string) => {
  for (let i = 0; i < 300 && host.querySelector(mark) === null; i += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};

describe('l’avatar d’une personne porte ce qui lui a été servi (#25388)', () => {
  test('PeerAvatar pose le cercle, la batterie et l’humeur servis, sans que l’hôte les passe', async () => {
    serve({ mood: '🌙' });
    const host = await mounter.mount(<PeerAvatar presenceKey={ADA} initials="AD" color="#6366f1" size={44} name="Ada" />);
    await settle();

    expect(host.querySelector('[data-avatar-circle]')?.getAttribute('data-avatar-circle')).toBe('CLOSE');
    expect(host.querySelector('[data-avatar-battery]')).not.toBe(null);
    expect(host.querySelector('[data-mood]')?.getAttribute('data-mood')).toBe('🌙');
    expect(host.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain('Ada');
  });

  test('une humeur choisie par l’hôte prime sur celle du corpus', async () => {
    serve({ mood: '🌙' });
    const host = await mounter.mount(<PeerAvatar presenceKey={ADA} initials="AD" color="#6366f1" size={44} mood="🎉" />);
    await settle();

    expect(host.querySelector('[data-mood]')?.getAttribute('data-mood')).toBe('🎉');
  });

  test('rien de servi, rien de peint : ni cercle, ni batterie, ni humeur', async () => {
    const host = await mounter.mount(<PeerAvatar presenceKey={ADA} initials="AD" color="#6366f1" size={44} />);
    await settle();

    expect(['[data-avatar-circle]', '[data-avatar-battery]', '[data-mood]'].filter((mark) => host.querySelector(mark) !== null)).toEqual([]);
  });

  test('l’hôte qui peint lui-même l’humeur (le rail) garde le cercle et la batterie de la personne, sans présence', async () => {
    serve({ mood: '🌙' });
    const host = await mounter.mount(<PeerAvatar presenceKey={undefined} personKey={ADA} withMood={false} initials="AD" color="#6366f1" size={56} />);
    await settle();

    expect(host.querySelector('[data-avatar-circle]')).not.toBe(null);
    expect(host.querySelector('[data-avatar-battery]')).not.toBe(null);
    expect(host.querySelector('[data-mood]')).toBe(null);
    expect(host.querySelector('[data-presence]')).toBe(null);
  });
});

/** Les enfants directs d'un nœud, dans l'ordre où ils se peignent à z-index égal. */
const childrenOf = (node: Element | null): readonly Element[] => Array.from(node?.children ?? []);

describe('ce que porte l’avatar se peint par-dessus l’anneau et la décoration (#25388)', () => {
  const worn = {
    presence: 'online',
    battery: { tone: 'low', level: 64, charging: false, spoken: 'Batterie faible, 64 %' },
    circle: { level: 'CLOSE', icon: '🔥', spoken: 'Proche' },
  } as const;

  test('sous un contour, la couche des badges est la DERNIÈRE de la boîte, au-dessus de tout, dans une boîte isolée', async () => {
    const host = await mounter.mount(<Avatar initials="AD" color="#6366f1" size={44} name="Ada" ring={filet} {...worn} />);
    const box = host.querySelector<HTMLElement>('[data-avatar-ring]');
    const layers = childrenOf(box);
    const badges = layers.at(-1);

    expect(badges?.hasAttribute('data-avatar-adornments')).toBe(true);
    expect(box?.style.isolation).toBe('isolate');
    expect(Number((badges as HTMLElement | undefined)?.style.zIndex)).toBeGreaterThan(Math.max(0, ...layers.slice(0, -1).map((layer) => Number((layer as HTMLElement).style.zIndex || 0))));
    expect(['[data-presence]', '[data-avatar-circle]', '[data-avatar-battery]'].filter((mark) => badges?.querySelector(mark) === null)).toEqual([]);
  });

  test('sous un cadre illustré, la couche des badges passe au-dessus du film de devant', async () => {
    const host = await mounter.mount(<Avatar initials="AD" color="#6366f1" size={44} name="Ada" ring={masque} {...worn} mood="🌙" />);
    const box = host.querySelector<HTMLElement>('[data-avatar-ring]');
    const front = box?.querySelector<HTMLElement>(':scope > [data-ring-decor="front"]');
    const badges = box?.querySelector<HTMLElement>(':scope > [data-avatar-adornments]');

    expect(childrenOf(box).at(-1)).toBe(badges ?? undefined);
    expect(box?.style.isolation).toBe('isolate');
    if (front !== null && front !== undefined) expect(Number(badges?.style.zIndex)).toBeGreaterThan(Number(front.style.zIndex));
    expect(badges?.querySelector('[data-mood="🌙"]')).not.toBe(null);
  });

  test('le contour AUTOUR d’un profil (`ringOutset`) : le visage garde sa taille, ses badges passent au-dessus du film de devant, sur l’empreinte', async () => {
    const host = await mounter.mount(<Avatar initials="AD" color="#6366f1" size={90} name="Ada" ring={masque} ringOutset ringRoom={20} {...worn} mood="🌙" />);
    const box = host.querySelector<HTMLElement>('[data-avatar-ring]');
    const badges = box?.querySelector<HTMLElement>(':scope > [data-avatar-adornments]');
    const front = box?.querySelector<HTMLElement>(':scope > [data-ring-decor="front"]');
    const boxSide = Number.parseFloat(box?.style.width ?? '0');

    expect(childrenOf(box).at(-1)).toBe(badges ?? undefined);
    if (front !== null && front !== undefined) expect(Number(badges?.style.zIndex)).toBeGreaterThan(Number(front.style.zIndex));
    expect(Number.parseFloat(badges?.style.inset ?? 'NaN')).toBeCloseTo((boxSide - 90) / 2, 3);
    expect(host.querySelector<HTMLElement>('.avatar-root')?.style.width).toBe('90px');
    expect(host.querySelectorAll('[data-mood]')).toHaveLength(1);
    expect(badges?.querySelector('[data-mood="🌙"]')).not.toBe(null);
  });

  test('sous un anneau de story, sans contour, les badges suivent l’anneau dans la racine de l’avatar', async () => {
    const host = await mounter.mount(<Avatar initials="AD" color="#6366f1" size={44} name="Ada" storyRing={{ entryStoryId: 'p1', unseen: true }} {...worn} />);
    const root = host.querySelector('.avatar-root');
    const order = childrenOf(root).map((node) => (node.hasAttribute('data-story-ring') ? 'ring' : node.hasAttribute('data-presence') || node.hasAttribute('data-avatar-circle') || node.hasAttribute('data-avatar-battery') ? 'badge' : 'face'));

    expect(order.indexOf('ring')).toBeGreaterThan(-1);
    expect(order.lastIndexOf('ring')).toBeLessThan(order.indexOf('badge'));
    expect(order.filter((kind) => kind === 'badge')).toHaveLength(3);
  });
});

const NOUR = 'b'.repeat(24);
const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
} as unknown as AuthenticatedSession;

const participant = (userId: string, username: string, name: string): Participant =>
  ({
    id: `p-${username}`,
    conversationId: 'c-direct',
    userId,
    type: 'user',
    displayName: name,
    role: 'member',
    language: 'fr',
    isActive: true,
    isOnline: false,
    joinedAt: new Date('2026-01-01'),
    user: { id: userId, username, displayName: name },
  }) as Participant;

const DIRECT = {
  id: 'c-direct',
  type: 'direct',
  title: 'Nour Haddad',
  status: 'active',
  visibility: 'private',
  isActive: true,
  memberCount: 2,
  participants: [participant(NOUR, 'nour', 'Nour Haddad'), participant('u-moi', 'moi', 'Moi Même')],
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  unreadCount: 0,
  lastMessageAt: new Date('2026-10-12T09:00:00.000Z'),
} as unknown as Conversation;

describe('les avatars les plus vus portent le cercle du pair (#25388)', () => {
  test('la ligne d’un direct dans la liste', async () => {
    sessionStore.setState({ session: ACCOUNT });
    serve({ who: NOUR });
    const host = await mounter.mount(
      <LensRow conversation={DIRECT} languages={['fr']} viewerId="u-moi" flags={{ isPinned: false, isMuted: false, isArchived: false } as ConversationFlags} unreadCount={0} onRowAction={() => {}} />,
    );
    await settle();

    expect(host.querySelector('[data-avatar-circle]')?.getAttribute('data-avatar-circle')).toBe('CLOSE');
    expect(host.querySelector('[data-avatar-battery]')).not.toBe(null);
  });

  test('l’en-tête d’un direct', async () => {
    sessionStore.setState({ session: ACCOUNT });
    serve({ who: NOUR });
    const host = await mounter.mount(
      <ThreadHeader
        title="Nour Haddad"
        accent="#0ea5e9"
        conversation={DIRECT}
        viewerId="u-moi"
        group={false}
        otherUnread={0}
        expanded={false}
        onToggleExpanded={() => {}}
        onOpenDetails={() => {}}
        readingMenuRows={[]}
        onSelectReadingMode={() => {}}
      />,
    );
    await until(host, '[data-avatar-circle]');

    expect(host.querySelector('[data-avatar-circle]')?.getAttribute('data-avatar-circle')).toBe('CLOSE');
    expect(host.querySelector('[data-avatar-battery]')).not.toBe(null);
  });

  test('l’auteur d’un message porte son cercle et son humeur servie', async () => {
    serve({ who: NOUR, mood: '☕' });
    const host = await mounter.mount(<AuthorAvatar authorId={NOUR} initials="NH" color="#0ea5e9" size={32} name="Nour Haddad" />);
    await settle();

    expect(host.querySelector('[data-avatar-circle]')?.getAttribute('data-avatar-circle')).toBe('CLOSE');
    expect(host.querySelector('[data-mood]')?.getAttribute('data-mood')).toBe('☕');
  });
});
