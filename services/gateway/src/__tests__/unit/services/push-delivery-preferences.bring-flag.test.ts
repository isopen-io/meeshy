/**
 * #14472 — le contournement de Ne pas déranger du Bring tient à un drapeau
 * serveur explicite (`bypassDeliveryPreferences` sur `SendPushOptions`), posé
 * par les deux builders Bring seulement, et non au type de données. Une ligne
 * `Notification` typée `bring`, repoussée par `reproducedNotificationPush`
 * avec `type: String(row.type)` (#14420), ne doit donc plus hériter du
 * contournement : elle reste soumise aux préférences.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { NotificationPreference } from '@meeshy/shared/types/preferences';

import { buildBringRingPushes, buildBringStoppedPushes } from '../../../services/bring/bringPush';
import { reproducedPushData } from '../../../services/notifications/reproducedNotificationPush';
import { applyUserPreferences } from '../../../services/push-delivery-preferences';
import type { PushNotificationPayload } from '../../../services/PushNotificationService';

const USER = '507f1f77bcf86cd799439011';
const FROM = '507f1f77bcf86cd799439012';
/** 23 h UTC, dans la fenêtre 22 h → 08 h évaluée à décalage 0. */
const NOW = new Date('2026-07-20T23:00:00.000Z');
const SENT = new Date('2026-07-20T22:00:00.000Z');
const EXPIRES = new Date(SENT.getTime() + 120_000);

const DND: Partial<NotificationPreference> = {
  dndEnabled: true,
  dndStartTime: '22:00',
  dndEndTime: '08:00',
  dndDays: [],
  dndUtcOffsetMinutes: 0,
};

/** Toutes les préférences qui coupent une notification ordinaire. */
const EVERYTHING_OFF: Partial<NotificationPreference> = {
  ...DND,
  pushEnabled: false,
  soundEnabled: false,
  groupNotifications: false,
  notificationBadgeEnabled: false,
};

function prismaWith(notification: Partial<NotificationPreference>): PrismaClient {
  return {
    user: { findUnique: async () => ({ deviceTimeZone: null }) },
    userPreferences: { findUnique: async () => ({ notification }) },
  } as unknown as PrismaClient;
}

const ringPushes = () =>
  buildBringRingPushes({
    bringId: 'b'.repeat(24),
    toUserId: USER,
    fromUserId: FROM,
    fromName: 'Awa',
    fromAvatar: null,
    sentAt: SENT,
    expiresAt: EXPIRES,
    language: 'fr',
    criticalAlerts: false,
    message: null,
  });

const stoppedPushes = () =>
  buildBringStoppedPushes({ bringId: 'b'.repeat(24), toUserId: USER, reason: 'recipient', language: 'fr' });

const bringPayload = (type: 'bring' | 'bring_stopped'): PushNotificationPayload => ({
  title: 't',
  body: 'b',
  data: { type, bringId: 'b'.repeat(24) },
});

describe('le drapeau serveur du Bring (#14472)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('les producteurs', () => {
    it('les deux builders posent le drapeau sur leurs 4 pushes, sans le mettre dans la charge', () => {
      const pushes = [...ringPushes(), ...stoppedPushes()];

      expect(pushes).toHaveLength(4);
      expect(pushes.map((push) => push.payload.data?.type)).toEqual([
        'bring',
        'bring',
        'bring_stopped',
        'bring_stopped',
      ]);
      for (const push of pushes) {
        expect(push.bypassDeliveryPreferences).toBe(true);
        expect(push.bypassDnd).toBe(true);
        expect(push.payload.data).not.toHaveProperty('bypassDeliveryPreferences');
      }
    });
  });

  describe('le drapeau gouverne le contournement', () => {
    it('les 4 pushes des builders partent tels quels malgré tout coupé', async () => {
      for (const push of [...ringPushes(), ...stoppedPushes()]) {
        expect(await applyUserPreferences(prismaWith(EVERYTHING_OFF), push)).toBe(push.payload);
      }
    });

    it('un push drapeau gardé : ni son, ni badge, ni regroupement ne sont retouchés', async () => {
      const payload: PushNotificationPayload = {
        title: 't',
        body: 'b',
        badge: 5,
        threadId: 'conv-1',
        apnsThreadId: 'conv-1',
        data: { type: 'bring', bringId: 'b'.repeat(24) },
      };

      expect(
        await applyUserPreferences(prismaWith(EVERYTHING_OFF), { userId: USER, payload, bypassDeliveryPreferences: true }),
      ).toBe(payload);
    });

    it('le drapeau seul contourne, quel que soit le type de données', async () => {
      const payload: PushNotificationPayload = {
        title: 't',
        body: 'b',
        badge: 5,
        threadId: 'conv-1',
        data: { type: 'new_message' },
      };

      expect(
        await applyUserPreferences(prismaWith(EVERYTHING_OFF), { userId: USER, payload, bypassDeliveryPreferences: true }),
      ).toBe(payload);
    });
  });

  describe('sans drapeau, le type ne suffit plus', () => {
    it('bring + pushEnabled:false est retenu', async () => {
      expect(
        await applyUserPreferences(prismaWith({ pushEnabled: false }), { userId: USER, payload: bringPayload('bring') }),
      ).toBeNull();
    });

    it('un drapeau explicite à false se comporte comme un drapeau absent', async () => {
      expect(
        await applyUserPreferences(prismaWith({ pushEnabled: false }), {
          userId: USER,
          payload: bringPayload('bring'),
          bypassDeliveryPreferences: false,
        }),
      ).toBeNull();
    });

    it('bring_stopped en Ne pas déranger, sans bypassDnd, est retenu', async () => {
      expect(
        await applyUserPreferences(prismaWith(DND), { userId: USER, payload: bringPayload('bring_stopped') }),
      ).toBeNull();
    });

    it('bring + soundEnabled:false est livré muet, badge et regroupement appliqués', async () => {
      const payload: PushNotificationPayload = {
        title: 't',
        body: 'b',
        badge: 5,
        threadId: 'conv-1',
        apnsThreadId: 'conv-1',
        data: { type: 'bring', bringId: 'b'.repeat(24) },
      };

      const delivered = await applyUserPreferences(
        prismaWith({ pushEnabled: true, dndEnabled: false, soundEnabled: false, groupNotifications: false, notificationBadgeEnabled: false }),
        { userId: USER, payload },
      );

      expect(delivered).not.toBeNull();
      expect(delivered?.muted).toBe(true);
      expect(delivered?.badge).toBe(0);
      expect(delivered).not.toHaveProperty('threadId');
      expect(delivered).not.toHaveProperty('apnsThreadId');
    });

    it('une ligne Notification typée bring, reproduite sans drapeau, reste soumise à Ne pas déranger', async () => {
      const data = reproducedPushData({
        row: {
          id: 'notif-bring',
          type: 'bring',
          actor: null,
          context: { conversationId: 'conv-1', messageId: 'msg-1' },
        },
        showSenderName: true,
      });
      expect(data.type).toBe('bring');

      expect(
        await applyUserPreferences(prismaWith(DND), {
          userId: USER,
          payload: { title: 't', body: 'b', data: { ...data } },
        }),
      ).toBeNull();
    });
  });

  describe('garde-fou SOS', () => {
    it('les types sos_* sans drapeau restent hors préférences', async () => {
      for (const type of ['sos_alert', 'sos_ended', 'sos_ack', 'sos_emergency_number']) {
        const payload: PushNotificationPayload = { title: 't', body: 'b', data: { type } };
        expect(await applyUserPreferences(prismaWith(EVERYTHING_OFF), { userId: USER, payload })).toBe(payload);
      }
    });
  });
});
