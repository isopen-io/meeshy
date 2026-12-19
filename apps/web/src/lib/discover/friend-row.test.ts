import { describe, expect, test } from 'bun:test';

import type { ConversationEngagementSnapshot } from '@meeshy/shared/types/engagement-scale';

import { orbitReach } from '@/lib/view/listening-orbit';

import { directsByPeer, friendDetailOf, friendFlameDays, friendPresenceWordOf, friendRowLayoutOf, friendSpeechOf, hasFriendDetail } from './friend-row';

/** La ligne d'un ami (#22495, A4, A6, A7, A9) : ce qu'elle montre et ce qu'elle dit. */

const snapshot = (overrides: Partial<ConversationEngagementSnapshot>): ConversationEngagementSnapshot =>
  ({ conversationId: 'c1', totalPoints: 40, todayPoints: 0, streakDays: 0, day: null, ...overrides }) as ConversationEngagementSnapshot;

describe('la flamme (A4)', () => {
  test('une série en cours donne son nombre de jours', () => {
    expect(friendFlameDays(snapshot({ streakDays: 12, day: '2026-12-06', todayPoints: 3 }), '2026-12-06')).toBe(12);
  });

  test('un geste d’hier tient encore la série', () => {
    expect(friendFlameDays(snapshot({ streakDays: 4, day: '2026-12-05' }), '2026-12-06')).toBe(4);
  });

  test('un dernier geste d’avant-hier éteint la flamme', () => {
    expect(friendFlameDays(snapshot({ streakDays: 9, day: '2026-12-04' }), '2026-12-06')).toBeNull();
  });

  test('sans instantané, sans série : aucune flamme', () => {
    expect(friendFlameDays(undefined, '2026-12-06')).toBeNull();
    expect(friendFlameDays(snapshot({ streakDays: 0, day: '2026-12-06' }), '2026-12-06')).toBeNull();
  });
});

describe('le direct de chaque ami', () => {
  const direct = (id: string, peer: string, lastMessageAt: string) => ({ id, type: 'direct', participants: [{ userId: 'me' }, { userId: peer }], lastMessageAt });

  test('le plus récent direct avec chaque personne ; un groupe n’en est pas un', () => {
    const byPeer = directsByPeer(
      [direct('old', 'ada', '2026-12-01T10:00:00Z'), direct('new', 'ada', '2026-12-05T10:00:00Z'), { id: 'g', type: 'group', participants: [{ userId: 'me' }, { userId: 'bob' }] }],
      'me',
    );
    expect(byPeer.get('ada')?.id).toBe('new');
    expect(byPeer.has('bob')).toBe(false);
    expect(byPeer.has('me')).toBe(false);
  });
});

describe('le détail (A6)', () => {
  test('cercle · distance d’un Sang · vu il y a, hors ligne', () => {
    expect(friendDetailOf({ level: 'BLOOD', distance: 'à 3,2 km', presence: 'offline', seen: 'Vu il y a 12 min' })).toEqual({ circle: 'BLOOD', distance: 'à 3,2 km', seen: 'Vu il y a 12 min' });
  });

  test('la distance ne se montre que pour un Sang', () => {
    expect(friendDetailOf({ level: 'CLOSE', distance: 'à 3,2 km', presence: 'offline', seen: null }).distance).toBeNull();
  });

  test('en ligne, pas de « Vu il y a »', () => {
    expect(friendDetailOf({ level: 'FRIEND', distance: null, presence: 'online', seen: 'Vu il y a 2 min' }).seen).toBeNull();
  });

  test('le cercle seul ne fait pas de ligne de détail : l’avatar le porte (#24048)', () => {
    expect(hasFriendDetail(friendDetailOf({ level: 'FRIEND', distance: null, presence: 'online', seen: null }))).toBe(false);
    expect(hasFriendDetail(friendDetailOf({ level: 'FRIEND', distance: null, presence: 'offline', seen: 'Vu il y a 12 min' }))).toBe(true);
  });

  test('Public ou sans lien servi : pas de cercle, et rien à montrer', () => {
    const detail = friendDetailOf({ level: 'PUBLIC', distance: null, presence: 'online', seen: null });
    expect(detail.circle).toBeNull();
    expect(hasFriendDetail(detail)).toBe(false);
  });
});

describe('la présence (A7)', () => {
  test('en ligne et absent se disent ; hors ligne, rien', () => {
    expect(friendPresenceWordOf('online')).toBe('online');
    expect(friendPresenceWordOf('away')).toBe('away');
    expect(friendPresenceWordOf('idle')).toBe('away');
    expect(friendPresenceWordOf('offline')).toBeNull();
  });
});

describe('la phrase lue (A9)', () => {
  test('dans l’ordre : nom, cercle, présence, flamme, distance, batterie, écoute', () => {
    expect(
      friendSpeechOf({
        listening: 'En ce moment : Flowers · Spotify',
        battery: 'batterie à 12 %',
        distance: 'à 3,2 km',
        flame: 'Flamme de 12 jours',
        presence: 'en ligne',
        circle: 'cercle Sang',
        name: 'Inès Benali',
      }),
    ).toBe('Inès Benali, cercle Sang, en ligne, Flamme de 12 jours, à 3,2 km, batterie à 12 %, En ce moment : Flowers · Spotify');
  });

  test('seulement ce qui est montré', () => {
    expect(friendSpeechOf({ name: 'Yuki Chen', circle: 'cercle Connaissance', seen: 'Vu hier à 18:02' })).toBe('Yuki Chen, cercle Connaissance, Vu hier à 18:02');
  });
});

describe('la place de la ligne autour de l’avatar (A3, iso `FriendRowLayout` iOS)', () => {
  const reach = orbitReach(44);

  test('le nom ne bouge pas quand l’orbite paraît : même bord, même écart, avec ou sans écoute', () => {
    const still = friendRowLayoutOf({ reach, listening: false });
    const playing = friendRowLayoutOf({ reach, listening: true });
    expect(playing.leading).toBe(still.leading);
    expect(playing.gap).toBe(still.gap);
  });

  test('l’écart tient la portée de l’orbite et un souffle : l’orbite ne chevauche pas le nom', () => {
    const { gap, leading } = friendRowLayoutOf({ reach, listening: true });
    expect(reach).toBe(15);
    expect(gap).toBe(19);
    expect(gap).toBeGreaterThan(reach);
    expect(leading).toBeGreaterThan(reach);
  });

  test('seuls le haut et le bas s’ouvrent pendant une écoute, pour épargner la ligne voisine', () => {
    expect(friendRowLayoutOf({ reach, listening: false }).block).toBe(8);
    expect(friendRowLayoutOf({ reach, listening: true }).block).toBe(17);
    expect(friendRowLayoutOf({ reach, listening: true }).block).toBeGreaterThan(reach);
  });
});
