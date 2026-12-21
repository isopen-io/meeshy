import { describe, expect, it } from 'vitest';
import {
  LOCATION_ASK_NOTIFICATION_CATEGORY,
  LOCATION_ASK_NOTIFICATION_TYPE,
  LOCATION_ASK_ANSWERED_NOTIFICATION_TYPE,
} from '../types/location-ask';
import { parseSharedLocationIncludes, SHARED_LOCATION_SNAPSHOT_INCLUDES } from '../types/shared-location-constants';
import { NotificationTypeEnum as NotificationType } from '../types/notification';
import { NOTIFICATION_PREFERENCE_DEFAULTS } from '../types/preferences';
import { isNotificationTypeEnabled } from '../types/notification-preferences';
import { notificationTypeEnum } from '../utils/notification-type-enum';
import { notificationString } from '../utils/notification-strings';

describe('« Tu es où ? » — les notifications et la carte (#23174)', () => {
  it('deux types, reconnus partout, sous la catégorie à boutons que l’iPhone déclare', () => {
    expect(LOCATION_ASK_NOTIFICATION_TYPE).toBe('location_ask');
    expect(LOCATION_ASK_ANSWERED_NOTIFICATION_TYPE).toBe('location_ask_answered');
    expect(LOCATION_ASK_NOTIFICATION_CATEGORY).toBe('MEESHY_LOCATION_ASK');
    expect(NotificationType.LOCATION_ASK).toBe('location_ask');
    expect(NotificationType.LOCATION_ASK_ANSWERED).toBe('location_ask_answered');
    expect(notificationTypeEnum.safeParse('location_ask').success).toBe(true);
    expect(notificationTypeEnum.safeParse('location_ask_answered').success).toBe(true);
  });

  it('gouvernées par « partages de position », reçues par défaut', () => {
    const off = { ...NOTIFICATION_PREFERENCE_DEFAULTS, locationShareEnabled: false };
    for (const type of ['location_ask', 'location_ask_answered'] as const) {
      expect(isNotificationTypeEnabled(NOTIFICATION_PREFERENCE_DEFAULTS, type)).toBe(true);
      expect(isNotificationTypeEnabled(off, type)).toBe(false);
    }
  });

  it('les gabarits existent dans les huit langues et ne portent aucune coordonnée', () => {
    const keys = ['location.askAction', 'location.askBody', 'location.askYesAction', 'location.askYesBody', 'location.askNoAction', 'location.askNoBody'] as const;
    for (const lang of ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar', 'zh-Hans']) {
      for (const key of keys) {
        const text = notificationString(lang, key);
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toMatch(/\{|latitude|longitude|\d/);
      }
    }
  });

  it('`include=known` ajoute la dernière position connue ; un ancien client sans le mot ne reçoit rien de plus', () => {
    expect(SHARED_LOCATION_SNAPSHOT_INCLUDES).toContain('known');
    expect(parseSharedLocationIncludes('known')).toEqual({ blood: false, ended: false, known: true, forgotten: false });
    expect(parseSharedLocationIncludes('blood,ended')).toEqual({ blood: true, ended: true, known: false, forgotten: false });
    expect(parseSharedLocationIncludes(undefined)).toEqual({ blood: false, ended: false, known: false, forgotten: false });
  });
});
