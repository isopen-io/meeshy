/**
 * LES PUSHS DU SOS (#14148, #21115) — l'alerte sonne comme le Bring (catégorie de livraison à part,
 * Ne pas déranger traversé), `critical` quand Critical Alerts est accordé ; la fin remplace l'alerte ;
 * l'accusé et le numéro d'urgence ne sonnent pas chez une personne en SOS DISCRET. Jamais la position.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { applyUserPreferences } from '../../../../services/push-delivery-preferences';
import { SOS_PUSH_CATEGORY, sosPusherOf, type SosPushSend } from '../../../../services/sos/sosPush';
import { table } from '../../../helpers/messaging-circle-world';

const PERSONNE = '6800000000000000000000e1';
const SANG = '6800000000000000000000b1';

function monde(options: { readonly critical?: boolean; readonly delivered?: Awaited<ReturnType<SosPushSend>> } = {}) {
  const sent: Array<Parameters<SosPushSend>[0]> = [];
  const langs = { regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null };
  const prisma = {
    user: table([
      { id: PERSONNE, username: 'awa', displayName: 'Awa', systemLanguage: 'fr', ...langs },
      { id: SANG, username: 'jacques', displayName: 'Jacques', systemLanguage: 'en', ...langs },
    ]),
  };
  const push = sosPusherOf({
    prisma: prisma as never,
    criticalAlerts: options.critical === true,
    send: async (sendOptions) => {
      sent.push(sendOptions);
      return options.delivered ?? [{ success: true }];
    },
  });
  return { push, sent };
}

describe('les pushs du SOS', () => {
  it('l’alerte : dans la langue du lecteur, la sonnerie d’urgence, time-sensitive, Ne pas déranger traversé, sans position', async () => {
    const m = monde();
    expect(await m.push({ toUserId: SANG, emitterId: PERSONNE, kind: 'alert', discreet: false })).toBe(true);
    const [sent] = m.sent;
    expect(sent).toMatchObject({
      userId: SANG,
      bypassDnd: true,
      types: ['apns', 'fcm'],
      payload: {
        title: '🆘 SOS from Awa',
        body: 'Awa needs help — open Meeshy to see where',
        sound: 'Ringtone.caf',
        interruptionLevel: 'time-sensitive',
        category: SOS_PUSH_CATEGORY,
        data: { type: 'sos_alert', userId: PERSONNE, discreet: 'false' },
      },
    });
    expect(sent!.payload.collapseId).toMatch(/^sos-/);
    expect(sent!.payload.collapseId).not.toContain(PERSONNE);
    expect(JSON.stringify(sent)).not.toMatch(/latitude|longitude/);
  });

  it('avec Critical Alerts accordé, l’alerte est critique au volume plein', async () => {
    const m = monde({ critical: true });
    await m.push({ toUserId: SANG, emitterId: PERSONNE, kind: 'alert', discreet: false });
    expect(m.sent[0]!.payload).toMatchObject({ interruptionLevel: 'critical', criticalSound: { volume: 1 } });
  });

  it('la fin remplace l’alerte (même fil), sans sonner', async () => {
    const m = monde();
    await m.push({ toUserId: SANG, emitterId: PERSONNE, kind: 'alert', discreet: false });
    await m.push({ toUserId: SANG, emitterId: PERSONNE, kind: 'ended', discreet: false });
    expect(m.sent[1]!.payload).toMatchObject({ interruptionLevel: 'passive', data: { type: 'sos_ended' } });
    expect(m.sent[1]!.payload.collapseId).toBe(m.sent[0]!.payload.collapseId);
  });

  it('l’accusé chez la personne dit qui arrive ; en SOS discret, rien ne part chez elle', async () => {
    const m = monde();
    await m.push({ toUserId: PERSONNE, emitterId: PERSONNE, kind: 'ack', discreet: false, ack: { userId: SANG, kind: 'coming' } });
    expect(m.sent[0]!.payload).toMatchObject({ title: 'Jacques arrive', interruptionLevel: 'time-sensitive', data: { type: 'sos_ack', userId: SANG, kind: 'coming' } });
    expect(await m.push({ toUserId: PERSONNE, emitterId: PERSONNE, kind: 'emergency', discreet: true })).toBe(false);
    expect(await m.push({ toUserId: PERSONNE, emitterId: PERSONNE, kind: 'ack', discreet: true, ack: { userId: SANG, kind: 'seen' } })).toBe(false);
    expect(m.sent).toHaveLength(1);
    await m.push({ toUserId: PERSONNE, emitterId: PERSONNE, kind: 'emergency', discreet: false });
    expect(m.sent[1]!.payload).toMatchObject({ title: 'Personne n’a encore répondu', interruptionLevel: 'time-sensitive' });
  });

  it('rien de livré, rien de compté', async () => {
    const m = monde({ delivered: [] });
    expect(await m.push({ toUserId: SANG, emitterId: PERSONNE, kind: 'alert', discreet: false })).toBe(false);
  });

  it('aucune préférence ne retient un SOS : push coupé et Ne pas déranger comme pour le Bring', async () => {
    const prisma = { userPreferences: { findUnique: async () => ({ notification: { pushEnabled: false, soundEnabled: false } }) } };
    for (const type of ['sos_alert', 'sos_ended', 'sos_ack', 'sos_emergency_number']) {
      const payload = { title: 't', body: 'b', data: { type } };
      expect(await applyUserPreferences(prisma as never, { userId: SANG, payload })).toBe(payload);
    }
  });
});
