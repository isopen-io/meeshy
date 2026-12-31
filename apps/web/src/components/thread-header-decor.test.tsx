import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import type { Conversation } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { decoratedSpill } from '@/components/avatar-ring';

import { ThreadHeader } from './thread-header';

/**
 * L'EN-TÊTE DU FIL GARDE LA PLACE DES BADGES D'UN PAIR DÉCORÉ (#20532) — l'écran rogne à son bord haut : à 8 px sous lui,
 * la batterie et le 👀 posés hors du cadre y perdaient leur tête. Le retrait tient dès le premier rendu, sans attendre le
 * dessin ; sous une encoche, la place y est déjà.
 */

await loadInterfaceCatalog('fr');

const FILET: ServedProfileDecorItem = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };
const AVATAR = 44;
const ROW_TOP = 8;

const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
} as unknown as AuthenticatedSession;

const before = sessionStore.getState().session;
beforeEach(() => sessionStore.setState({ session: ACCOUNT }));
afterEach(() => sessionStore.setState({ session: before }));

const person = (id: string, ring?: ServedProfileDecorItem) => ({
  id: `p-${id}`,
  userId: `u-${id}`,
  type: 'user',
  displayName: id,
  role: 'member',
  isActive: true,
  joinedAt: new Date('2026-01-01'),
  user: { id: `u-${id}`, username: id, displayName: id },
  ...(ring === undefined ? {} : { profileDecor: { avatarRing: ring, banner: null } }),
});

const conversation = (type: 'direct' | 'group', ring?: ServedProfileDecorItem) =>
  ({
    id: `c-${type}`,
    type,
    title: 'Nour',
    status: 'active',
    visibility: 'private',
    isActive: true,
    memberCount: 2,
    participants: [person('nour', ring), person('moi')],
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    unreadCount: 0,
  }) as unknown as Conversation;

const rowOf = (type: 'direct' | 'group', ring?: ServedProfileDecorItem): string =>
  renderToStaticMarkup(
    <ThreadHeader
      title="Nour"
      accent="#0ea5e9"
      conversation={conversation(type, ring)}
      viewerId="u-moi"
      group={type === 'group'}
      otherUnread={0}
      expanded={false}
      onToggleExpanded={() => undefined}
      onOpenDetails={() => undefined}
      readingMenuRows={[]}
      onSelectReadingMode={() => undefined}
    />,
  ).match(/<div class="thread-column[^>]*>/)![0];

describe('l’en-tête du fil', () => {
  test('sans cadre, et pour un groupe : la rangée d’avant, sans style ajouté', () => {
    expect(rowOf('direct')).not.toContain('style=');
    expect(rowOf('group', FILET)).not.toContain('style=');
  });

  test('un pair décoré : le bord haut de l’écran passe au-dessus de ses badges, encoche comprise', () => {
    const top = rowOf('direct', FILET).match(/padding-top:max\((\d+)px, ?calc\((\d+)px - var\(--safe-top\)\)\)/);
    expect(top?.[1]).toBe(String(ROW_TOP));
    expect(Number(top?.[2])).toBeGreaterThanOrEqual(decoratedSpill(AVATAR, AVATAR / 2));
  });
});
