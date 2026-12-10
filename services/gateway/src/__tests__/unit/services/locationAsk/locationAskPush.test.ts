/**
 * Les notifications de « Tu es où ? » (#23174) : la demande porte la catégorie à boutons Oui / Non
 * et les clés que l'iPhone lit (`askId`, `userId`) ; la réponse nomme qui a répondu. Jamais une
 * coordonnée, ni dans le texte, ni dans les clés poussées.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { locationAskNotifierOf } from '../../../../services/locationAsk/locationAskPush';
import { pushCategoryForNotificationType } from '../../../../services/notifications/push-header';
import { metadataPushFields } from '../../../../services/notifications/push-metadata-fields';
import { isNotificationTypeEnabledByPreference } from '../../../../services/notifications/type-preference';
import { table } from '../../../helpers/messaging-circle-world';

const MINA = '6500000000000000000000a1';
const AWA = '6500000000000000000000f1';
const ASK_ID = 'a'.repeat(32);
const T0 = Date.parse('2026-12-10T18:00:00.000Z');

function notifier() {
  const created: Array<Record<string, unknown>> = [];
  const users = table([
    { id: MINA, username: 'mina', displayName: 'Mina', avatar: null, systemLanguage: 'fr' },
    { id: AWA, username: 'awa', displayName: 'Awa', avatar: 'a.png', systemLanguage: 'en' },
  ]);
  const notify = locationAskNotifierOf({
    prisma: { user: users } as never,
    notifications: { createNotification: async (input: Record<string, unknown>) => { created.push(input); return null; } } as never,
    now: () => T0,
  });
  return { notify, created };
}

describe('les notifications de « Tu es où ? »', () => {
  it('la demande nomme le demandeur, dans la langue du destinataire, et expire avec elle', async () => {
    const n = notifier();
    await n.notify({ kind: 'ask', recipientId: MINA, asker: { id: AWA, username: 'awa', displayName: 'Awa', avatar: 'a.png' }, askId: ASK_ID });

    expect(n.created).toEqual([expect.objectContaining({
      userId: MINA,
      type: 'location_ask',
      priority: 'high',
      title: 'Awa te demande où tu es',
      metadata: { action: 'view_profile', userId: AWA, askId: ASK_ID },
      collapseId: `location-ask-${AWA}`,
      expiresAt: new Date(T0 + 15 * 60 * 1000),
    })]);
  });

  it.each([['yes', 'Mina sent you their location'], ['no', 'Mina didn’t share their location']] as const)('la réponse « %s » au demandeur', async (answer, title) => {
    const n = notifier();
    await n.notify({ kind: 'answer', recipientId: AWA, answererId: MINA, answer });
    expect(n.created).toEqual([expect.objectContaining({ userId: AWA, type: 'location_ask_answered', title, metadata: { action: 'view_profile', userId: MINA, answer } })]);
    expect(JSON.stringify(n.created)).not.toMatch(/latitude|longitude|48\.8/);
  });

  it('la catégorie à boutons, les clés poussées et la préférence « partages de position »', () => {
    expect(pushCategoryForNotificationType('location_ask')).toBe('MEESHY_LOCATION_ASK');
    expect(pushCategoryForNotificationType('location_ask_answered')).toBeUndefined();
    expect(metadataPushFields({ type: 'location_ask', metadata: { action: 'view_profile', userId: AWA, askId: ASK_ID, latitude: 1 }, showPreview: false })).toEqual({ askId: ASK_ID, userId: AWA });
    expect(metadataPushFields({ type: 'location_ask_answered', metadata: { userId: MINA, answer: 'yes' }, showPreview: true })).toEqual({ userId: MINA });
    expect(isNotificationTypeEnabledByPreference({ locationShareEnabled: false } as never, 'location_ask')).toBe(false);
    expect(isNotificationTypeEnabledByPreference({} as never, 'location_ask_answered')).toBe(true);
  });
});
