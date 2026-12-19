/**
 * LE RELAIS DES POINTS DE POSITION EN DIRECT CHIFFRÉS (#24660, lot 2).
 *
 * Un point est un `SenderKeyMessage` libsignal : UN corps pour tous les
 * appareils destinataires, chiffré sous une distribution renouvelée par époque.
 * Il ne passe jamais par la session par paire, et c'est délibéré : un point
 * par paire non remis ferait avancer le compteur de chaîne de l'appareil, et
 * libsignal refuse un saut de plus de 25 000 messages — la session serait
 * perdue (mesuré par l'audit du lot 2). La clé de chaque époque voyage, elle,
 * par un signal RANGÉ ordinaire (`E2EESignalRelay`).
 *
 * La passerelle n'en lit rien. Elle juge l'écriture comme tout signal
 * (`admitSignalWriter` : membre, régime, fil fermé, blocage), confronte la
 * liste adressée à l'annuaire (Sesame), puis émet le corps vers la room de
 * chaque appareil admis qui déclare `live-location-v1`. Elle ne range rien, ne
 * réveille personne et ne sert aucun identifiant : rien ne se relit ni ne
 * s'accuse. Un appareil hors ligne reçoit le point suivant.
 *
 * Modèle de menace : serveur compromis. Il voit qui partage avec qui, la
 * cadence et la taille (fixe, clair rempli à 512 octets) ; il peut retarder ou
 * jeter un point, jamais en forger un (signature XEdDSA de la distribution) ni
 * en lire la position.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { readCapabilities } from '@meeshy/shared/types/e2ee-directory';
import {
  E2EE_LIVE_LOCATION_CAPABILITY,
  type E2EELiveLocationPointRequest,
  type E2EELiveLocationPointResponse,
  type E2EELiveLocationPointServed,
  type E2EELiveLocationRecipient,
} from '@meeshy/shared/types/e2ee-live-location-relay';
import { createE2EEEnvelopeRelay, type RelayPrisma } from './E2EEEnvelopeRelay';
import { deliverLiveLocationPoints } from './envelope-delivery';
import { admitSignalWriter } from './signal-conversation-admission';
import { isBlockedBetween } from '../../utils/blocking';

export type LiveLocationPointDelivery = {
  readonly recipient: E2EELiveLocationRecipient;
  readonly point: E2EELiveLocationPointServed;
};

export type LiveLocationRelayPrisma = RelayPrisma & Pick<PrismaClient, 'conversation'>;

export type E2EELiveLocationRelayDeps = {
  readonly prisma: LiveLocationRelayPrisma;
  readonly deliver?: (deliveries: readonly LiveLocationPointDelivery[]) => void;
  /** L'un des deux comptes a-t-il bloqué l'autre ? (`isBlockedBetween` en production.) */
  readonly blockedBetween?: (userIdA: string, userIdB: string) => Promise<boolean>;
  readonly now?: () => Date;
};

export type LiveLocationRelayInput = {
  readonly conversationId: string;
  readonly senderUserId: string;
  readonly sessionId: string | null;
  readonly request: E2EELiveLocationPointRequest;
};

const generationKey = (device: { readonly userId: string; readonly deviceId: number; readonly registrationId: number }): string =>
  `${device.userId}:${device.deviceId}:${device.registrationId}`;

export class E2EELiveLocationRelay {
  private readonly prisma: LiveLocationRelayPrisma;
  private readonly deliver: (deliveries: readonly LiveLocationPointDelivery[]) => void;
  private readonly blockedBetween: (userIdA: string, userIdB: string) => Promise<boolean>;
  private readonly now: () => Date;

  constructor(deps: E2EELiveLocationRelayDeps) {
    this.prisma = deps.prisma;
    this.deliver = deps.deliver ?? deliverLiveLocationPoints;
    this.blockedBetween = deps.blockedBetween ?? ((a, b) => isBlockedBetween(deps.prisma as PrismaClient, a, b));
    this.now = deps.now ?? (() => new Date());
  }

  async relay(input: LiveLocationRelayInput): Promise<E2EELiveLocationPointResponse> {
    const { conversationId, senderUserId, request } = input;
    await admitSignalWriter({ prisma: this.prisma, blockedBetween: this.blockedBetween }, { conversationId, senderUserId });
    await createE2EEEnvelopeRelay({ prisma: this.prisma }).admitRecipients({
      conversationId,
      senderUserId,
      sessionId: input.sessionId,
      senderDeviceId: request.senderDeviceId,
      recipients: request.recipients,
      unapprovedOwnDevices: request.unapprovedOwnDevices,
    });
    const capable = await this.capableGenerations(request.recipients);
    const served: E2EELiveLocationPointServed = {
      conversationId,
      senderUserId,
      senderDeviceId: request.senderDeviceId,
      body: request.body,
      relayedAt: this.now().toISOString(),
    };
    this.deliver(
      request.recipients
        .filter((target) => capable.has(generationKey(target)))
        .map((target) => ({ recipient: { userId: target.userId, deviceId: target.deviceId, registrationId: target.registrationId }, point: served })),
    );
    return { recipients: request.recipients.length };
  }

  /** Les générations actives qui ont DÉCLARÉ savoir lire un point : un client antérieur n'en reçoit aucun. */
  private async capableGenerations(recipients: readonly E2EELiveLocationRecipient[]): Promise<ReadonlySet<string>> {
    const userIds = [...new Set(recipients.map((target) => target.userId))];
    const devices = await this.prisma.e2EEDevice.findMany({
      where: { userId: { in: userIds }, retiredAt: null },
      select: { userId: true, deviceId: true, registrationId: true, capabilities: true },
    });
    return new Set(
      devices.filter((device) => readCapabilities(device.capabilities).includes(E2EE_LIVE_LOCATION_CAPABILITY)).map(generationKey),
    );
  }
}

export const createE2EELiveLocationRelay = (deps: E2EELiveLocationRelayDeps): E2EELiveLocationRelay => new E2EELiveLocationRelay(deps);
