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
 * ## Une révocation de sécurité valable pour TOUT le compte remet tout à zéro
 *
 * Changement ou réinitialisation du mot de passe, « fermer toutes les autres »,
 * lien « ce n'était pas moi » de l'e-mail, fermeture par l'équipe : ces gestes
 * retirent la confiance au compte entier. L'ancienneté de CHAQUE session, celle
 * qui a survécu au geste comprise, ne remonte jamais avant le dernier d'entre
 * eux. Une fermeture par l'équipe (`admin_revoke`) compte même quand elle ne
 * visait qu'une session : le motif ne distingue pas les deux, et dans le doute
 * on refuse de trop.
 */
import { DEVICE_SENIORITY_DELAYS_MS } from '@meeshy/shared/types/device-seniority';

export const ACCOUNT_WIDE_REVOCATION_REASONS: readonly string[] = [
  'user_revoked_all',
  'email_revoke_all',
  'password_changed',
  'PASSWORD_RESET',
  'admin_revoke',
];

export type DeviceSeniority = {
  readonly startedAt: Date;
  readonly canChangePasswordAt: Date;
  readonly canRevokeOthersAt: Date;
};

export function deviceSeniority(params: {
  readonly sessionCreatedAt: Date;
  readonly accountRevocations: readonly Date[];
}): DeviceSeniority {
  const startedAt = params.accountRevocations.reduce(
    (latest, at) => (at.getTime() > latest.getTime() ? at : latest),
    params.sessionCreatedAt,
  );
  return {
    startedAt,
    canChangePasswordAt: new Date(startedAt.getTime() + DEVICE_SENIORITY_DELAYS_MS.changePassword),
    canRevokeOthersAt: new Date(startedAt.getTime() + DEVICE_SENIORITY_DELAYS_MS.revokeOthers),
  };
}
