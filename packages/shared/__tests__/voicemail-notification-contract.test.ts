import { describe, expect, it } from 'vitest';
import { NotificationTypeEnum as NotificationType } from '../types/notification';
import { NOTIFICATION_PREFERENCE_DEFAULTS } from '../types/preferences';
import { isNotificationTypeEnabled } from '../types/notification-preferences';
import { notificationTypeEnum } from '../utils/notification-type-enum';
import { notificationBannerFraming } from '../utils/notification-banner';
import type { Notification } from '../types/notification';

describe('la notification d’une messagerie d’appel manqué (#21180)', () => {
  it('un type reconnu partout, rangé avec les messages de sa conversation, gouverné par « Messagerie »', () => {
    expect(NotificationType.VOICEMAIL).toBe('voicemail');
    expect(notificationTypeEnum.safeParse('voicemail').success).toBe(true);
    const off = { ...NOTIFICATION_PREFERENCE_DEFAULTS, voicemailEnabled: false };
    expect(isNotificationTypeEnabled(off, 'voicemail')).toBe(false);
    expect(isNotificationTypeEnabled(NOTIFICATION_PREFERENCE_DEFAULTS, 'voicemail')).toBe(true);
    expect(notificationBannerFraming({ type: 'voicemail' } as unknown as Notification)).toBe('conversation');
  });
});
