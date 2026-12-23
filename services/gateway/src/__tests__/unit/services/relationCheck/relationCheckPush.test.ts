/**
 * Les notifications de « Tu vas bien ? » et « Dispo pour un appel ? » (#25268) : la demande porte
 * sa catégorie à boutons et les clés que l'iPhone lit (`askId`, `userId`, `checkKind`) ; la réponse
 * nomme qui a répondu et ce qu'il a dit ; un Bring arrêté dit « Ton Bring a été arrêté ».
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { relationCheckNotifierOf } from '../../../../services/relationCheck/relationCheckPush';
import { pushCategoryForNotificationType } from '../../../../services/notifications/push-header';
import { metadataPushFields } from '../../../../services/notifications/push-metadata-fields';
import { isNotificationTypeEnabledByPreference } from '../../../../services/notifications/type-preference';
import { table } from '../../../helpers/messaging-circle-world';

const MINA = '6500000000000000000000a1';
const AWA = '6500000000000000000000f1';
const ASK_ID = 'b'.repeat(32);
const T0 = Date.parse('2026-12-20T18:00:00.000Z');

function notifier(askerLanguage = 'en') {
  const created: Array<Record<string, unknown>> = [];
  const users = table([
    { id: MINA, username: 'mina', displayName: 'Mina', avatar: null, systemLanguage: 'fr' },
    { id: AWA, username: 'awa', displayName: 'Awa', avatar: 'a.png', systemLanguage: askerLanguage },
  ]);
  const notify = relationCheckNotifierOf({
    prisma: { user: users } as never,
    notifications: { createNotification: async (input: Record<string, unknown>) => { created.push(input); return null; } } as never,
    now: () => T0,
  });
  return { notify, created };
}

describe('les notifications de « Tu vas bien ? » et « Dispo pour un appel ? »', () => {
  it.each([
    ['wellbeing', 'wellbeing_ask', 'Awa te demande si tu vas bien'],
    ['call', 'call_ask', 'Awa te demande si tu es dispo pour un appel'],
  ] as const)('la demande %s nomme le demandeur, dans la langue du destinataire, et expire avec elle', async (check, type, title) => {
    const n = notifier();
    await n.notify({ kind: 'ask', check, recipientId: MINA, askerId: AWA, askId: ASK_ID });

    expect(n.created).toEqual([expect.objectContaining({
      userId: MINA,
      type,
      priority: 'high',
      title,
      metadata: { action: 'view_profile', userId: AWA, kind: check, askId: ASK_ID, via: 'ask' },
      collapseId: `${type.replace(/_/g, '-')}-${AWA}`,
      expiresAt: new Date(T0 + 60 * 60 * 1000),
    })]);
  });

  it.each([
    ['wellbeing', 'fine', 'ask', 'wellbeing_answered', 'Mina is okay', 'That’s their answer to your question', 'normal'],
    ['wellbeing', 'fine', 'bring', 'wellbeing_answered', 'Mina is okay', 'Your Bring was stopped', 'normal'],
    ['call', 'available', 'ask', 'call_ask_answered', 'Mina is free for a call', 'Tap to call', 'high'],
    ['call', 'not-now', 'ask', 'call_ask_answered', 'Mina isn’t free right now', 'Try again a little later', 'normal'],
  ] as const)('la réponse %s « %s » par %s revient au demandeur', async (check, answer, via, type, title, content, priority) => {
    const n = notifier();
    await n.notify({ kind: 'answer', check, recipientId: AWA, answererId: MINA, answer, via });

    expect(n.created).toEqual([expect.objectContaining({
      userId: AWA,
      type,
      priority,
      title,
      content,
      metadata: { action: 'view_profile', userId: MINA, kind: check, answer, via },
      expiresAt: new Date(T0 + 2 * 60 * 60 * 1000),
    })]);
  });

  it.each([
    ['fr', 'Mina va bien', 'C’est sa réponse à ton Bring'],
    ['en', 'Mina is okay', 'That’s their answer to your Bring'],
    ['es', 'Mina está bien', 'Es su respuesta a tu Bring'],
    ['pt', 'Mina está bem', 'É a resposta ao seu Bring'],
    ['de', 'Mina geht es gut', 'Das ist die Antwort auf deinen Bring'],
    ['it', 'Mina sta bene', 'È la risposta al tuo Bring'],
    ['ar', 'Mina بخير', 'هذا هو الرد على Bring الخاص بك'],
    ['zh-Hans', 'Mina 一切安好', '这是对你的 Bring 的回复'],
  ])('#26024 — « Je vais bien » répondu au Bring, dans la langue de celui qui sonne (%s)', async (lang, title, content) => {
    const n = notifier(lang);
    await n.notify({ kind: 'answer', check: 'wellbeing', recipientId: AWA, answererId: MINA, answer: 'fine', via: 'bring', bringReply: 'ok' });

    expect(n.created).toEqual([expect.objectContaining({ userId: AWA, type: 'wellbeing_answered', title, content })]);
  });

  it('sans service de notification ou sans destinataire, rien ne part', async () => {
    const silent = relationCheckNotifierOf({ prisma: { user: table([]) } as never, notifications: null });
    await expect(silent({ kind: 'ask', check: 'call', recipientId: MINA, askerId: AWA, askId: ASK_ID })).resolves.toBeUndefined();

    const n = notifier();
    await n.notify({ kind: 'ask', check: 'call', recipientId: '6500000000000000000000ff', askerId: AWA, askId: ASK_ID });
    expect(n.created).toEqual([]);
  });

  it('les catégories à boutons, les clés poussées (la réponse sous l’aperçu) et la préférence du Bring (la demande seule)', () => {
    expect(pushCategoryForNotificationType('wellbeing_ask')).toBe('MEESHY_WELLBEING_ASK');
    expect(pushCategoryForNotificationType('call_ask')).toBe('MEESHY_CALL_ASK');
    expect(pushCategoryForNotificationType('wellbeing_answered')).toBeUndefined();
    expect(pushCategoryForNotificationType('call_ask_answered')).toBeUndefined();

    expect(metadataPushFields({ type: 'call_ask', metadata: { action: 'view_profile', userId: AWA, kind: 'call', askId: ASK_ID, via: 'ask' }, showPreview: false }))
      .toEqual({ askId: ASK_ID, userId: AWA, checkKind: 'call' });
    expect(metadataPushFields({ type: 'wellbeing_answered', metadata: { userId: MINA, kind: 'wellbeing', answer: 'fine', via: 'bring', askId: ASK_ID }, showPreview: true }))
      .toEqual({ userId: MINA, checkKind: 'wellbeing', checkAnswer: 'fine', checkVia: 'bring' });
    expect(metadataPushFields({ type: 'call_ask_answered', metadata: { userId: MINA, kind: 'call', answer: 'not-now', via: 'ask' }, showPreview: false }))
      .toEqual({ userId: MINA, checkKind: 'call', checkVia: 'ask' });

    expect(isNotificationTypeEnabledByPreference({ bringEnabled: false } as never, 'wellbeing_ask')).toBe(false);
    expect(isNotificationTypeEnabledByPreference({ bringEnabled: false } as never, 'wellbeing_answered')).toBe(true);
    expect(isNotificationTypeEnabledByPreference({ bringEnabled: false } as never, 'call_ask')).toBe(true);
    expect(isNotificationTypeEnabledByPreference({} as never, 'call_ask_answered')).toBe(true);
  });
});
