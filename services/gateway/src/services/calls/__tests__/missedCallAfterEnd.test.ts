/**
 * #23583 — UNE SEULE FONCTION DÉCIDE « fin `missed` ⇒ notification », pour
 * TOUS les transports.
 *
 * La décision vivait en SEPT exemplaires : six recopies dans
 * `CallEventsHandler` (sous trois orthographes de garde — `'missed'`,
 * `CallStatus.missed`, et un `as string`) et une dans `CallService`, posée par
 * #23568 pour les écrivains terminaux non-socket. Une règle qu'il faut retaper
 * à chaque site est une règle qu'un site finira par ne pas avoir : c'est
 * exactement ce que #23568 venait de corriger, un transport à la fois.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { CallStatus } from '@meeshy/shared/prisma/client';

import {
  endNeedsMissedCallNotice,
  notifyMissedCallAfterEnd,
  notifyMissedCallAfterEndDetached,
} from '../missedCallAfterEnd';

const CALL = 'call-23583';

describe('endNeedsMissedCallNotice — la décision, et le seul endroit où elle s’écrit', () => {
  it('ne vaut que pour `missed`, quelle qu’en soit l’orthographe reçue', () => {
    expect(endNeedsMissedCallNotice(CallStatus.missed)).toBe(true);
    expect(endNeedsMissedCallNotice('missed')).toBe(true);
  });

  it('ne vaut pour AUCUN autre statut terminal, ni pour l’absence de statut', () => {
    for (const status of [CallStatus.ended, CallStatus.declined, CallStatus.active, CallStatus.ringing]) {
      expect(endNeedsMissedCallNotice(status)).toBe(false);
    }
    expect(endNeedsMissedCallNotice(undefined)).toBe(false);
    expect(endNeedsMissedCallNotice(null)).toBe(false);
    expect(endNeedsMissedCallNotice('')).toBe(false);
  });
});

describe('notifyMissedCallAfterEnd — le chemin ATTENDU', () => {
  it('prévient quand la fin est classée `missed`', async () => {
    const notify = jest.fn(async (_callId: string) => {});

    await notifyMissedCallAfterEnd({ notify, label: 'ringing timeout' }, { callId: CALL, status: 'missed' });

    expect(notify).toHaveBeenCalledWith(CALL);
  });

  it('ne prévient PAS sur une autre fin, et ne prévient pas sans producteur câblé', async () => {
    const notify = jest.fn(async (_callId: string) => {});

    await notifyMissedCallAfterEnd({ notify, label: 'x' }, { callId: CALL, status: CallStatus.ended });
    expect(notify).not.toHaveBeenCalled();

    await notifyMissedCallAfterEnd({ notify: null, label: 'x' }, { callId: CALL, status: 'missed' });
    expect(notify).not.toHaveBeenCalled();
  });

  it('NE REJETTE JAMAIS — un producteur en panne ne casse pas l’écriture déjà commise', async () => {
    const rejette = jest.fn(async (_callId: string) => {
      throw new Error('notifier down');
    });
    await expect(
      notifyMissedCallAfterEnd({ notify: rejette, label: 'x' }, { callId: CALL, status: 'missed' }),
    ).resolves.toBeUndefined();

    const jette = jest.fn((_callId: string): void => {
      throw new Error('synchronous');
    });
    await expect(
      notifyMissedCallAfterEnd({ notify: jette, label: 'x' }, { callId: CALL, status: 'missed' }),
    ).resolves.toBeUndefined();
  });
});

describe('notifyMissedCallAfterEndDetached — le chemin DÉTACHÉ', () => {
  it('prévient sans être attendu, et rend la main immédiatement', async () => {
    let appele = false;
    const notify = jest.fn(async (_callId: string) => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      appele = true;
    });

    notifyMissedCallAfterEndDetached({ notify, label: 'disconnect-grace leave' }, { callId: CALL, status: 'missed' });

    // Le producteur a été APPELÉ, et son travail n'est pas fini : c'est tout
    // ce que « détaché » veut dire. L'attente passe par un TIMER et non par
    // `setImmediate` — la phase « check » précède la phase « timers » du tour
    // suivant, donc un `setImmediate` rendrait ce témoin faux pour la forme
    // d'une phase de boucle (mesuré).
    expect(appele).toBe(false);
    expect(notify).toHaveBeenCalledWith(CALL);
    await new Promise((resolve) => setTimeout(resolve, 1));
    expect(appele).toBe(true);
  });

  it('un producteur qui REJETTE ne laisse aucun rejet non géré (leçon 230)', async () => {
    const rejets: unknown[] = [];
    const onUnhandled = (reason: unknown): void => rejets.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      notifyMissedCallAfterEndDetached(
        { notify: async () => { throw new Error('notifier down'); }, label: 'x' },
        { callId: CALL, status: 'missed' },
      );
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
    expect(rejets).toEqual([]);
  });

  it('ne prévient pas sur une autre fin', () => {
    const notify = jest.fn(async (_callId: string) => {});
    notifyMissedCallAfterEndDetached({ notify, label: 'x' }, { callId: CALL, status: CallStatus.ended });
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('les DEUX transports convergent sur le MÊME producteur (#23583)', () => {
  it('REST puis socket remettent le MÊME `callId` au MÊME producteur', async () => {
    const notify = jest.fn(async (_callId: string) => {});

    await notifyMissedCallAfterEnd({ notify, label: 'non-socket terminal end' }, { callId: CALL, status: 'missed' });
    notifyMissedCallAfterEndDetached({ notify, label: 'end' }, { callId: CALL, status: CallStatus.missed });

    // CE QUE CE TÉMOIN PROUVE, ET CE QU'IL NE PROUVE PAS. Il prouve la
    // CONVERGENCE : les deux transports — l'attendu et le détaché, les deux
    // orthographes de statut comprises — appellent le même producteur avec le
    // même identifiant. Le DÉDOUBLONNAGE, lui, n'est pas ici : il vit chez le
    // producteur (`CallEventsHandler.missedCallNotifiedAt`, TTL 10 min par
    // `callId`), parce que `handleMissedCall` est atteignable depuis sept
    // chemins terminaux. C'est précisément parce que les deux convergent qu'UN
    // seul dédoublonnage les couvre — et c'est cette implication, pas le
    // compteur, que ce fichier garde.
    expect(notify.mock.calls).toEqual([[CALL], [CALL]]);
  });
});
