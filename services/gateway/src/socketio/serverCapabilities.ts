import { SERVER_CAPABILITIES, type AuthenticatedEventData } from '@meeshy/shared/types/socketio-events';
import { UNVERIFIED_SOLE_INSTANCE, type SoleInstanceWitness } from '../services/gatewayInstanceCensus';

/**
 * Ce que la passerelle annonce tenir pour la socket qui vient de s'authentifier (#26650).
 *
 * `auto-delivery` promet que tout `message:new` livré par la socket est déjà marqué remis. La remise automatique
 * (`autoDeliveryReceipt.ts`) lit une table de connexions LOCALE au processus : à deux passerelles, un destinataire
 * servi par l'autre n'y figure pas et perdrait son « remis » si son client se taisait. Le jeton n'est donc annoncé que
 * par une instance attestée unique (`gatewayInstanceCensus.ts`) ; sans attestation, le champ est absent et le client
 * envoie son accusé, comme avant.
 */
let witness: SoleInstanceWitness = UNVERIFIED_SOLE_INSTANCE;

export function setSoleInstanceWitness(next: SoleInstanceWitness | undefined): void {
  witness = next ?? UNVERIFIED_SOLE_INSTANCE;
}

export function announcedCapabilities(): Pick<AuthenticatedEventData, 'capabilities'> {
  return witness.isSoleInstance() ? { capabilities: [SERVER_CAPABILITIES.autoDelivery] } : {};
}
