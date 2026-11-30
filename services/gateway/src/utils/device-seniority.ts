/**
 * **L'ancienneté d'un appareil est celle de SA SESSION SERVEUR** (#21178,
 * #21181) — la loi UNIQUE que lisent le changement de mot de passe (48 h) et la
 * fermeture des autres sessions (72 h).
 *
 * ## Rien de ce que le client déclare ne l'élargit
 *
 * La mesure part du `createdAt` de la ligne `UserSession` nommée par le `sid`
 * du JWT : une date que le SERVEUR a posée, et que le rafraîchissement comme
 * l'adoption prolongent sur la MÊME ligne (`/refresh` garde le `sid`,
 * `adoptProvenSession` met à jour la ligne). Aucune concordance d'agent, de
 * modèle ou de pays n'y entre : recopier l'agent et le modèle de l'iPhone de
 * la victime ferait sinon hériter un voleur de son ancienneté. Une nouvelle
 * connexion repart donc de zéro, même sur le téléphone habituel du titulaire,
 * qui dispose alors de « Demander à l'équipe » (#21182).
 *
 * ## Aucune remise à zéro tirée d'autres sessions
 *
 * Une révocation valable pour tout le compte TUE les autres sessions, et toute
 * nouvelle connexion repart de zéro par construction : il n'y a rien à
 * remettre à zéro. Seule la session qui appelle survit, et son ancienneté est
 * légitime. Un plafond « dernière révocation du compte » a été essayé puis
 * retiré : un attaquant de 50 h changeait le mot de passe, la session plus
 * ancienne du titulaire survivait (règle des 72 h) puis se voyait remise à
 * zéro, et le titulaire ne pouvait plus fermer l'attaquant.
 */
import { DEVICE_SENIORITY_DELAYS_MS } from '@meeshy/shared/types/device-seniority';

export type DeviceSeniority = {
  readonly startedAt: Date;
  readonly canChangePasswordAt: Date;
  readonly canRevokeOthersAt: Date;
};

export function deviceSeniority(sessionCreatedAt: Date): DeviceSeniority {
  return {
    startedAt: sessionCreatedAt,
    canChangePasswordAt: new Date(sessionCreatedAt.getTime() + DEVICE_SENIORITY_DELAYS_MS.changePassword),
    canRevokeOthersAt: new Date(sessionCreatedAt.getTime() + DEVICE_SENIORITY_DELAYS_MS.revokeOthers),
  };
}
