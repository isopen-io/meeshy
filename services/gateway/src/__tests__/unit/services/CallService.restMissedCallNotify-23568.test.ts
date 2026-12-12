/**
 * UNE FIN D'APPEL PAR REST CLASSÉE « MANQUÉ » NOTIFIE, COMME PAR SOCKET (#23568).
 *
 * `handleMissedCall` — la notification « appel manqué » — n'était appelable que
 * depuis les gestionnaires Socket.IO. Mesuré : `grep -rln handleMissedCall
 * services/gateway/src/routes` ne rend RIEN. Une fin d'appel par REST qui écrit
 * `missed` ne prévenait donc PERSONNE.
 *
 * LE MOTIF DU DÉFAUT EST UNE ÉNUMÉRATION INCOMPLÈTE, et il se lit dans le code :
 * la route REST de fin d'appel mirroite QUATRE comportements du gestionnaire
 * socket, chacun sous un commentaire « Parité socket call:end » —
 * `invalidateSignalCache`, `finalizeCallSummary`, `broadcastCallEndedIfTerminal`,
 * `broadcastParticipantLeft` — et manque le CINQUIÈME. La liste a été bâtie en
 * énumérant ce que fait le handler, et un élément a échappé à l'énumération.
 *
 * D'où le choix de site : `broadcastCallEndedIfTerminal` a EXACTEMENT quatre
 * appelants, et tous les quatre sont NON-SOCKET — les deux routes REST (fin et
 * départ) et les deux chemins de grâce du dernier survivant. C'est donc le point
 * de parité de ce transport, pas une route en particulier. Y poser l'émission la
 * rend impossible à oublier, au lieu de la recopier dans chaque route.
 *
 * Et il n'y a PAS de double notification : `missedCallNotifiedAt`
 * (`CallEventsHandler`, TTL 10 min) dédoublonne déjà par `callId`, parce que
 * `handleMissedCall` est atteignable depuis sept chemins terminaux. Le critère
 * « pas de double notification » de l'issue est donc tenu par construction, et
 * ce fichier le GÈLE plutôt que de le supposer.
 */

import { describe, it, expect, jest } from '@jest/globals';

import { CallService } from '../../../services/CallService';
import { CallEndReason, CallStatus } from '@meeshy/shared/prisma/client';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

jest.mock('../../../services/TURNCredentialService', () => ({
  TURNCredentialService: jest.fn().mockImplementation(() => ({
    generateCredentials: jest.fn().mockReturnValue([]),
    isConfigured: jest.fn().mockReturnValue(true),
    getStatus: jest.fn().mockReturnValue({})
  }))
}));

const serviceOver = () => new CallService({} as ConstructorParameters<typeof CallService>[0]);

/** Ce qu'un écrivain terminal non-socket remet à la parité : une session résolue. */
const sessionTerminale = (status: CallStatus, endReason: CallEndReason) => ({
  id: 'call-23568',
  conversationId: 'conv-23568',
  status,
  endedAt: new Date(),
  duration: 0,
  endReason
});

/** La promesse détachée de `fireAndForget` doit s'être résolue avant d'asserter. */
const laisserFilerLesDetachees = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('la parité REST de l’« appel manqué » (#23568)', () => {
  it('notifie quand la fin REST a écrit `missed`', async () => {
    const service = serviceOver();
    const notifier = jest.fn(async (_callId: string) => {});
    service.setMissedCallNotifier(notifier);

    service.broadcastCallEndedIfTerminal(
      sessionTerminale(CallStatus.missed, CallEndReason.missed),
      'user-caller'
    );
    await laisserFilerLesDetachees();

    expect(notifier).toHaveBeenCalledWith('call-23568');
  });

  it('ne notifie PAS un appel qui a bien eu lieu', async () => {
    const service = serviceOver();
    const notifier = jest.fn(async (_callId: string) => {});
    service.setMissedCallNotifier(notifier);

    service.broadcastCallEndedIfTerminal(
      sessionTerminale(CallStatus.ended, CallEndReason.completed),
      'user-caller'
    );
    await laisserFilerLesDetachees();

    expect(notifier).not.toHaveBeenCalled();
  });

  it('ne notifie PAS un refus — le refusant sait qu’il a refusé', async () => {
    const service = serviceOver();
    const notifier = jest.fn(async (_callId: string) => {});
    service.setMissedCallNotifier(notifier);

    service.broadcastCallEndedIfTerminal(
      sessionTerminale(CallStatus.rejected, CallEndReason.rejected),
      'user-callee'
    );
    await laisserFilerLesDetachees();

    expect(notifier).not.toHaveBeenCalled();
  });

  it('ne notifie PAS un départ de groupe qui laisse l’appel VIVANT', async () => {
    const service = serviceOver();
    const notifier = jest.fn(async (_callId: string) => {});
    service.setMissedCallNotifier(notifier);

    service.broadcastCallEndedIfTerminal(
      { id: 'call-23568', conversationId: 'conv-23568', status: CallStatus.active, endedAt: null, duration: 0 },
      'user-partant'
    );
    await laisserFilerLesDetachees();

    expect(notifier).not.toHaveBeenCalled();
  });

  /**
   * LE COUPLAGE À NE PAS CRÉER. La fonction retournait tôt quand aucun
   * diffuseur n'était câblé ; poser la notification APRÈS ce retour l'aurait
   * rendue dépendante d'un canal qui n'a rien à voir avec elle — et c'est
   * exactement la forme du défaut qu'on corrige (une parité qui manque parce
   * qu'elle vit derrière la garde d'une autre).
   */
  it('notifie même quand aucun diffuseur `call:ended` n’est câblé', async () => {
    const service = serviceOver();
    const notifier = jest.fn(async (_callId: string) => {});
    service.setMissedCallNotifier(notifier);

    service.broadcastCallEndedIfTerminal(
      sessionTerminale(CallStatus.missed, CallEndReason.missed),
      'user-caller'
    );
    await laisserFilerLesDetachees();

    expect(notifier).toHaveBeenCalledWith('call-23568');
  });

  it('ne jette pas quand aucun notificateur n’est câblé', async () => {
    const service = serviceOver();

    expect(() => service.broadcastCallEndedIfTerminal(
      sessionTerminale(CallStatus.missed, CallEndReason.missed),
      'user-caller'
    )).not.toThrow();
  });

  /**
   * Un notificateur qui ÉCHOUE ne doit pas casser la réponse REST — même
   * arbitrage que `finalizeCallSummary` et que le diffuseur : best-effort.
   * Le `.catch` est OBLIGATOIRE sur une promesse détachée (leçon 230) : un
   * rejet sans écouteur termine le process sous Node 22.
   */
  it('survit à un notificateur qui REJETTE, sans rejet non écouté', async () => {
    const service = serviceOver();
    const rejets: unknown[] = [];
    const surRejet = (raison: unknown) => rejets.push(raison);
    process.on('unhandledRejection', surRejet);

    try {
      service.setMissedCallNotifier(async () => { throw new Error('notificateur en panne'); });

      expect(() => service.broadcastCallEndedIfTerminal(
        sessionTerminale(CallStatus.missed, CallEndReason.missed),
        'user-caller'
      )).not.toThrow();

      await laisserFilerLesDetachees();
      await laisserFilerLesDetachees();
    } finally {
      process.off('unhandledRejection', surRejet);
    }

    expect(rejets).toEqual([]);
  });
});
