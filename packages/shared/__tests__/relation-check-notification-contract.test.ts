import { describe, expect, it } from 'vitest';
import {
  CALL_ASK_NOTIFICATION_CATEGORY,
  RELATION_CHECK_NOTIFICATION_TYPES,
  WELLBEING_ASK_NOTIFICATION_CATEGORY,
  isRelationCheckAnswerOf,
  relationCheckAnswerBodySchema,
  relationCheckAskBodySchema,
} from '../types/relation-check';
import { NotificationTypeEnum as NotificationType } from '../types/notification';
import { NOTIFICATION_PREFERENCE_DEFAULTS } from '../types/preferences';
import { isNotificationTypeEnabled } from '../types/notification-preferences';
import { notificationTypeEnum } from '../utils/notification-type-enum';
import { notificationString } from '../utils/notification-strings';

const TYPES = ['wellbeing_ask', 'wellbeing_answered', 'call_ask', 'call_ask_answered'] as const;

describe('« Tu vas bien ? » et « Dispo pour un appel ? » — le contrat (#25268)', () => {
  it('quatre types, reconnus partout, sous deux catégories à boutons', () => {
    expect(RELATION_CHECK_NOTIFICATION_TYPES).toEqual({
      wellbeing: { ask: 'wellbeing_ask', answered: 'wellbeing_answered' },
      call: { ask: 'call_ask', answered: 'call_ask_answered' },
    });
    expect(WELLBEING_ASK_NOTIFICATION_CATEGORY).toBe('MEESHY_WELLBEING_ASK');
    expect(CALL_ASK_NOTIFICATION_CATEGORY).toBe('MEESHY_CALL_ASK');
    expect([NotificationType.WELLBEING_ASK, NotificationType.WELLBEING_ANSWERED, NotificationType.CALL_ASK, NotificationType.CALL_ASK_ANSWERED]).toEqual([...TYPES]);
    for (const type of TYPES) expect(notificationTypeEnum.safeParse(type).success).toBe(true);
  });

  it('« Tu vas bien ? » suit le réglage du Bring, sa réponse est toujours reçue ; « Dispo pour un appel ? » est toujours reçu', () => {
    const bringOff = { ...NOTIFICATION_PREFERENCE_DEFAULTS, bringEnabled: false };
    for (const type of TYPES) expect(isNotificationTypeEnabled(NOTIFICATION_PREFERENCE_DEFAULTS, type)).toBe(true);
    expect(isNotificationTypeEnabled(bringOff, 'wellbeing_ask')).toBe(false);
    expect(isNotificationTypeEnabled(bringOff, 'wellbeing_answered')).toBe(true);
    expect(isNotificationTypeEnabled(bringOff, 'call_ask')).toBe(true);
  });

  it('une réponse appartient au type de sa demande', () => {
    expect(isRelationCheckAnswerOf('wellbeing', 'fine')).toBe(true);
    expect(isRelationCheckAnswerOf('wellbeing', 'available')).toBe(false);
    expect(isRelationCheckAnswerOf('call', 'available')).toBe(true);
    expect(isRelationCheckAnswerOf('call', 'not-now')).toBe(true);
    expect(isRelationCheckAnswerOf('call', 'fine')).toBe(false);
  });

  it('les corps montants sont stricts', () => {
    expect(relationCheckAskBodySchema.safeParse({ kind: 'call' }).success).toBe(true);
    expect(relationCheckAskBodySchema.safeParse({ kind: 'location' }).success).toBe(false);
    expect(relationCheckAskBodySchema.safeParse({ kind: 'call', extra: 1 }).success).toBe(false);
    expect(relationCheckAnswerBodySchema.safeParse({ answer: 'not-now' }).success).toBe(true);
    expect(relationCheckAnswerBodySchema.safeParse({ answer: 'maybe' }).success).toBe(false);
  });

  it('les gabarits existent dans les huit langues', () => {
    const keys = [
      'check.wellbeingAskAction', 'check.wellbeingAskBody', 'check.fineAction', 'check.fineAskBody', 'check.fineBringBody', 'check.fineBringReplyBody',
      'check.callAskAction', 'check.callAskBody', 'check.availableAction', 'check.availableBody', 'check.notNowAction', 'check.notNowBody',
      'check.actionFine', 'check.actionAvailable', 'check.actionCall', 'check.actionNotNow',
    ] as const;
    for (const lang of ['fr', 'en', 'es', 'pt', 'de', 'it', 'ar', 'zh-Hans']) {
      for (const key of keys) expect(notificationString(lang, key).length).toBeGreaterThan(0);
    }
    expect(notificationString('en', 'check.actionFine')).toBe('I’m okay');
  });
});
