/**
 * LE PUSH « JE NE ME SENS PAS BIEN » (#18749) — push SEUL (aucune ligne `Notification` : rien du
 * malaise ne survit à l'état), texte d'écran verrouillé NEUTRE dans la langue du destinataire,
 * « {nom} a besoin de toi » / « Ouvre Meeshy », sans aucun mot de santé ; type, catégorie et fil
 * neutres et opaques ; `time-sensitive` SANS traverser « Ne pas déranger » ; la levée remplace la
 * bannière par le même fil.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { CIRCLE_SIGNAL_PUSH_CATEGORY, loggableCollapseId } from '../../../../services/notifications/push-header';
import { unwellPusherOf, type UnwellPushSend } from '../../../../services/unwell/unwellPush';
import { table } from '../../../helpers/messaging-circle-world';

const PERSONNE = '6800000000000000000000e1';
const SANG = '6800000000000000000000b1';

function monde(reader: Record<string, string | null> = { systemLanguage: 'fr' }, delivered: Awaited<ReturnType<UnwellPushSend>> = [{ success: true }]) {
  const sent: Array<Parameters<UnwellPushSend>[0]> = [];
  const langs = { regionalLanguage: null, customDestinationLanguage: null, deviceLocale: null };
  const prisma = {
    user: table([
      { id: PERSONNE, username: 'awa', displayName: 'Awa', systemLanguage: 'en', ...langs },
      { id: SANG, username: 'sang', displayName: null, ...langs, ...reader },
    ]),
  };
  const push = unwellPusherOf({ prisma: prisma as never, send: async (options) => {
    sent.push(options);
    return delivered;
  } });
  return { push, sent };
}

describe('le push du malaise déclaré', () => {
  it('la déclaration : « Awa a besoin de toi » / « Ouvre Meeshy », catégorie et type neutres, time-sensitive sans percer Ne pas déranger', async () => {
    const m = monde();
    expect(await m.push({ readerId: SANG, emitterId: PERSONNE, kind: 'declared' })).toBe(true);
    const thread = m.sent[0]!.payload.collapseId!;
    expect(m.sent).toEqual([{
      userId: SANG,
      bypassDnd: false,
      types: ['apns', 'fcm'],
      payload: {
        title: 'Awa a besoin de toi',
        body: 'Ouvre Meeshy',
        category: CIRCLE_SIGNAL_PUSH_CATEGORY,
        interruptionLevel: 'time-sensitive',
        collapseId: thread,
        threadId: thread,
        ttlMs: 12 * 3_600_000,
        data: { type: 'circle_signal', userId: PERSONNE },
      },
    }]);
    expect(CIRCLE_SIGNAL_PUSH_CATEGORY).toBe('MEESHY_CIRCLE_SIGNAL');
  });

  it('dans la langue du destinataire, au rang qu\'il a configuré', async () => {
    const m = monde({ systemLanguage: null, regionalLanguage: 'en' });
    await m.push({ readerId: SANG, emitterId: PERSONNE, kind: 'declared' });
    expect(m.sent[0]?.payload).toMatchObject({ title: 'Awa needs you', body: 'Open Meeshy' });
  });

  it('le fil est OPAQUE et STABLE : ni l\'identifiant de l\'émetteur, ni un mot de santé, le même d\'un push à l\'autre', async () => {
    const m = monde();
    await m.push({ readerId: SANG, emitterId: PERSONNE, kind: 'declared' });
    await m.push({ readerId: SANG, emitterId: PERSONNE, kind: 'lifted' });
    const [first, second] = m.sent.map((s) => s.payload.collapseId!);
    expect(first).toBe(second);
    expect(first.toLowerCase()).not.toContain(PERSONNE);
    expect(first).not.toMatch(/unwell|malaise|health|sant/i);
    expect(first.length).toBeLessThanOrEqual(64);
  });

  it('la levée : neutre, même fil, sans percer, et elle passe Ne pas déranger pour remplacer la bannière', async () => {
    const m = monde({ systemLanguage: 'en' });
    await m.push({ readerId: SANG, emitterId: PERSONNE, kind: 'lifted' });
    expect(m.sent[0]).toMatchObject({ bypassDnd: true, payload: { title: 'Signal lifted', body: 'Awa', data: { type: 'circle_signal_cleared', userId: PERSONNE } } });
    expect(m.sent[0]?.payload.interruptionLevel).toBeUndefined();
  });

  it('un push que les préférences du destinataire retiennent (Ne pas déranger, push coupé) n\'est PAS livré : la levée, qui perce Ne pas déranger, ne partira pas vers une bannière qui n\'existe pas', async () => {
    const retenu = monde({ systemLanguage: 'fr' }, []);
    expect(await retenu.push({ readerId: SANG, emitterId: PERSONNE, kind: 'declared' })).toBe(false);
    const refuse = monde({ systemLanguage: 'fr' }, [{ success: false }, { success: false }]);
    expect(await refuse.push({ readerId: SANG, emitterId: PERSONNE, kind: 'declared' })).toBe(false);
    const unAppareil = monde({ systemLanguage: 'fr' }, [{ success: false }, { success: true }]);
    expect(await unAppareil.push({ readerId: SANG, emitterId: PERSONNE, kind: 'declared' })).toBe(true);
  });

  it('un destinataire inconnu ne reçoit rien', async () => {
    const m = monde();
    expect(await m.push({ readerId: '6800000000000000000000ff', emitterId: PERSONNE, kind: 'declared' })).toBe(false);
    expect(m.sent).toEqual([]);
  });

  it('le transport ne journalise jamais le fil d\'un signal de cercle', () => {
    expect(loggableCollapseId({ collapseId: 'cs-0123', data: { type: 'circle_signal' } })).toBeUndefined();
    expect(loggableCollapseId({ collapseId: 'cs-0123', data: { type: 'circle_signal_cleared' } })).toBeUndefined();
  });
});
