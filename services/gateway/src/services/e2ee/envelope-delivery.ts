/**
 * La distribution en temps réel d'une enveloppe à SON appareil (#3706, spec
 * § 4.3) : `e2ee:envelope` vers la room de la GÉNÉRATION destinataire
 * (`deviceRoomOf`), où seule la socket liée à la session de cet appareil est
 * entrée. Un appareil hors ligne relira ses enveloppes par `GET /e2ee/envelopes` ;
 * une émission perdue ne perd donc rien.
 *
 * Le serveur Socket.IO est résolu PARESSEUSEMENT (il naît après les routes),
 * comme `setEngagementEmitIOProvider`.
 */
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { E2EEServedEnvelope } from '@meeshy/shared/types/e2ee-directory';
import type {
  E2EEOwnDeviceEnrolledEventData,
  E2EEOwnDeviceRetiredEventData,
  ServedDeviceVerification,
} from '@meeshy/shared/types/e2ee-device-trust';
import type { E2EELiveLocationPointServed } from '@meeshy/shared/types/e2ee-live-location-relay';
import type { EnvelopeDelivery } from './E2EEEnvelopeRelay';
import type { LiveLocationPointDelivery } from './E2EELiveLocationRelay';
import { deviceRoomOf } from './device-room';

/**
 * Ce qui part vers la room d'une GÉNÉRATION d'appareil : son enveloppe (#3706), un message
 * de comparaison et les annonces de mes autres appareils (#19156). Le serveur Socket.IO
 * typé par le contrat (`MeeshyIOServer`) satisfait chacune de ces signatures.
 */
export type EnvelopeEmitter = {
  to(room: string): {
    emit(event: typeof SERVER_EVENTS.E2EE_ENVELOPE, envelope: E2EEServedEnvelope): unknown;
    emit(event: typeof SERVER_EVENTS.E2EE_VERIFICATION, data: ServedDeviceVerification): unknown;
    emit(event: typeof SERVER_EVENTS.E2EE_OWN_DEVICE_ENROLLED, data: E2EEOwnDeviceEnrolledEventData): unknown;
    emit(event: typeof SERVER_EVENTS.E2EE_OWN_DEVICE_RETIRED, data: E2EEOwnDeviceRetiredEventData): unknown;
    emit(event: typeof SERVER_EVENTS.E2EE_LIVE_LOCATION_POINT, data: E2EELiveLocationPointServed): unknown;
  };
  in(room: string): {
    fetchSockets(): Promise<readonly { join(room: string): unknown; readonly data?: unknown }[]>;
    socketsLeave(room: string): unknown;
  };
};

let resolveIO: () => EnvelopeEmitter | null | undefined = () => null;

export function setE2EEEnvelopeIOProvider(provider: () => EnvelopeEmitter | null | undefined): void {
  resolveIO = provider;
}

export const currentE2EEIO = (): EnvelopeEmitter | null | undefined => resolveIO();

export function deliverEnvelopes(deliveries: readonly EnvelopeDelivery[]): void {
  const io = resolveIO();
  if (!io) return;
  deliveries.forEach(({ recipient, envelope }) => {
    io.to(deviceRoomOf(recipient)).emit(SERVER_EVENTS.E2EE_ENVELOPE, envelope);
  });
}

/**
 * Un point de position chiffré (#24660) vers la room de chaque génération
 * capable : rien n'est rangé, donc une émission perdue perd ce point-là, et le
 * suivant le remplace.
 */
export function deliverLiveLocationPoints(deliveries: readonly LiveLocationPointDelivery[]): void {
  const io = resolveIO();
  if (!io) return;
  deliveries.forEach(({ recipient, point }) => {
    io.to(deviceRoomOf(recipient)).emit(SERVER_EVENTS.E2EE_LIVE_LOCATION_POINT, point);
  });
}
