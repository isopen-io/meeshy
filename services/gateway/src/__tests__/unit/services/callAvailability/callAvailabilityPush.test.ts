/**
 * LE PUSH « DISPO POUR UN APPEL » (#18743) — push SEUL (aucune ligne `Notification`), composé et traduit
 * par le serveur dans la langue du destinataire, la fin dite à l'heure du LECTEUR ; un tap ouvre la
 * conversation directe (`data.userId`) ; la fin manuelle remplace la bannière par le même fil.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { CALL_AVAILABILITY_PUSH_CATEGORY } from '../../../../services/notifications/push-header';
import { callAvailabilityPusherOf, type CallAvailabilityPushSend } from '../../../../services/callAvailability/callAvailabilityPush';
import { table } from '../../../helpers/messaging-circle-world';

const PERSONNE = '6900000000000000000000e1';
const AMI = '6900000000000000000000f1';
const T0 = Date.parse('2026-12-04T16:29:40.000Z');
const UNTIL = '2026-12-04T17:29:40.000Z';

function monde(reader: Record<string, string | null> = { systemLanguage: 'fr', deviceTimeZone: 'Europe/Paris' }, delivered: Awaited<ReturnType<CallAvailabilityPushSend>> = [{ success: true }]) {
  const sent: Array<Parameters<CallAvailabilityPushSend>[0]> = [];
  const langs = { regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null };
  const prisma = {
    user: table([
      { id: PERSONNE, username: 'awa', displayName: 'Awa', systemLanguage: 'en', ...langs },
      { id: AMI, username: 'ami', displayName: null, deviceTimeZone: null, ...langs, ...reader },
    ]),
  };
  const push = callAvailabilityPusherOf({
    prisma: prisma as never,
    now: () => T0,
    send: async (options) => {
      sent.push(options);
      return delivered;
    },
  });
  return { push, sent };
}

describe('le push « dispo pour un appel »', () => {
  it('la pose : « Awa est dispo pour un appel » / « Jusqu’à 18:30 » à l’heure du lecteur, tap vers la conversation directe', async () => {
    const m = monde();
    expect(await m.push({ readerId: AMI, emitterId: PERSONNE, kind: 'available', until: UNTIL })).toBe(true);
    const thread = m.sent[0]!.payload.collapseId!;
    expect(m.sent).toEqual([{
      userId: AMI,
      bypassDnd: false,
      types: ['apns', 'fcm'],
      payload: {
        title: 'Awa est dispo pour un appel',
        body: 'Jusqu’à 18:30',
        category: CALL_AVAILABILITY_PUSH_CATEGORY,
        collapseId: thread,
        threadId: thread,
        ttlMs: 60 * 60_000,
        data: { type: 'call_availability', userId: PERSONNE },
      },
    }]);
    expect(thread.toLowerCase()).not.toContain(PERSONNE);
  });

  it('dans la langue et le fuseau du destinataire', async () => {
    const m = monde({ systemLanguage: null, regionalLanguage: 'en', deviceTimeZone: 'America/New_York' });
    await m.push({ readerId: AMI, emitterId: PERSONNE, kind: 'available', until: UNTIL });
    expect(m.sent[0]?.payload).toMatchObject({ title: 'Awa is free for a call' });
    expect(m.sent[0]?.payload.body).toContain('12:30');
  });

  it('sans fuseau connu du lecteur, aucune heure n’est inventée', async () => {
    const m = monde({ systemLanguage: 'fr', deviceTimeZone: null });
    await m.push({ readerId: AMI, emitterId: PERSONNE, kind: 'available', until: UNTIL });
    expect(m.sent[0]?.payload.body).toBe('C’est le bon moment pour appeler');
  });

  it('la fin : même fil, type call_availability_ended', async () => {
    const m = monde();
    await m.push({ readerId: AMI, emitterId: PERSONNE, kind: 'available', until: UNTIL });
    await m.push({ readerId: AMI, emitterId: PERSONNE, kind: 'ended', until: UNTIL });
    expect(m.sent[1]?.payload).toMatchObject({ title: 'Awa n’est plus dispo pour un appel', collapseId: m.sent[0]?.payload.collapseId, data: { type: 'call_availability_ended', userId: PERSONNE } });
  });

  it('livré seulement si un appareil l’a reçu ; un destinataire inconnu ne reçoit rien', async () => {
    expect(await monde(undefined, []).push({ readerId: AMI, emitterId: PERSONNE, kind: 'available', until: UNTIL })).toBe(false);
    expect(await monde(undefined, [{ success: false }, { success: true }]).push({ readerId: AMI, emitterId: PERSONNE, kind: 'available', until: UNTIL })).toBe(true);
    const m = monde();
    expect(await m.push({ readerId: '6900000000000000000000ff', emitterId: PERSONNE, kind: 'available', until: UNTIL })).toBe(false);
    expect(m.sent).toEqual([]);
  });
});
