/**
 * « Jeu » (#9490) — la préférence serveur `notification.gameEnabled` gouverne les quatre
 * types de notification du jeu, et eux seuls ; absente d'un document antérieur, elle vaut « reçu ».
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { NOTIFICATION_PREFERENCE_DEFAULTS, type NotificationPreference } from '@meeshy/shared/types/preferences';
import { GAME_NOTIFICATION_TYPES } from '@meeshy/shared/utils/game/notifications';
import { isNotificationTypeEnabledByPreference } from '../type-preference';

const prefs = (over: Partial<NotificationPreference>): NotificationPreference => ({ ...NOTIFICATION_PREFERENCE_DEFAULTS, ...over });

describe('notification.gameEnabled', () => {
  it('coupée, elle ferme les cinq types du jeu', () => {
    for (const type of GAME_NOTIFICATION_TYPES) expect(isNotificationTypeEnabledByPreference(prefs({ gameEnabled: false }), type)).toBe(false);
  });

  it('ne ferme rien d’autre : ni les messages, ni les réactions, ni le retour d’un contact', () => {
    const off = prefs({ gameEnabled: false });
    for (const type of ['new_message', 'message_reaction', 'contact_recently_active'] as const) {
      expect(isNotificationTypeEnabledByPreference(off, type)).toBe(true);
    }
  });

  it('activée par défaut, et ABSENTE d’un document antérieur : reçu', () => {
    for (const type of GAME_NOTIFICATION_TYPES) {
      expect(isNotificationTypeEnabledByPreference(prefs({}), type)).toBe(true);
      const legacy = { ...prefs({}), gameEnabled: undefined } as unknown as NotificationPreference;
      expect(isNotificationTypeEnabledByPreference(legacy, type)).toBe(true);
    }
  });
});

/**
 * Les exploits du Jeu — rang atteint, palier de Flamme, haut fait — sont des
 * notifications du JEU : « Jeu » coupé ne reçoit rien (décision porteur du
 * 2026-11-10, #17368). Ils passaient par le `default: return true` : l'utilisateur
 * qui avait coupé le Jeu recevait encore leur ligne ET leur push (#18910).
 */
describe('notification.gameEnabled — les exploits du Jeu (#17368, #18910)', () => {
  const EXPLOITS = ['level_up', 'streak_milestone', 'achievement_unlocked', 'badge_earned'] as const;

  it('coupée, elle ferme le rang atteint, le palier de Flamme et le haut fait', () => {
    for (const type of EXPLOITS) expect(isNotificationTypeEnabledByPreference(prefs({ gameEnabled: false }), type)).toBe(false);
  });

  it('activée, ou ABSENTE d’un document antérieur : les exploits sont reçus', () => {
    const legacy = { ...prefs({}), gameEnabled: undefined } as unknown as NotificationPreference;
    for (const type of EXPLOITS) {
      expect(isNotificationTypeEnabledByPreference(prefs({ gameEnabled: true }), type)).toBe(true);
      expect(isNotificationTypeEnabledByPreference(legacy, type)).toBe(true);
    }
  });

  it('ne ferme toujours ni les messages ni les mentions', () => {
    const off = prefs({ gameEnabled: false });
    for (const type of ['new_message', 'user_mentioned', 'message_reply'] as const) {
      expect(isNotificationTypeEnabledByPreference(off, type)).toBe(true);
    }
  });
});

describe('notification.gamePhotoEnabled (#10175, D8)', () => {
  it('coupée, elle ferme le seul push photo', () => {
    const off = prefs({ gamePhotoEnabled: false });
    expect(isNotificationTypeEnabledByPreference(off, 'game_photo_moment')).toBe(false);
    for (const type of GAME_NOTIFICATION_TYPES.filter((t) => t !== 'game_photo_moment')) expect(isNotificationTypeEnabledByPreference(off, type)).toBe(true);
  });

  it('ABSENTE d’un document antérieur : reçu ; « Jeu » coupé la ferme aussi', () => {
    const legacy = { ...prefs({}), gamePhotoEnabled: undefined } as unknown as NotificationPreference;
    expect(isNotificationTypeEnabledByPreference(legacy, 'game_photo_moment')).toBe(true);
    expect(isNotificationTypeEnabledByPreference(prefs({ gameEnabled: false, gamePhotoEnabled: true }), 'game_photo_moment')).toBe(false);
  });
});
