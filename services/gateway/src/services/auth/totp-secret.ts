import { enhancedLogger } from '../../utils/logger-enhanced';
import { hasValidSecretsKey, openSecret, sealSecret } from '../../utils/secret-at-rest';

/**
 * Le secret du second facteur, tel qu'il se range et se relit.
 *
 * La LECTURE ouvre toujours les deux formes, scellée et en clair. L'ÉCRITURE scellée attend
 * `TOTP_SECRETS_SEALED=true` : elle ne s'allume qu'une fois toutes les instances capables de la relire, et un retour à
 * une version antérieure ne ferme alors la porte à personne.
 */
const logger = enhancedLogger.child({ module: 'TotpSecret' });

/** Le même pour le secret en attente et le secret actif : l'activation recopie la valeur de l'un dans l'autre. */
const contextOf = (userId: string): string => `User.twoFactorSecret:${userId}`;

const sealingAsked = (): boolean => process.env.TOTP_SECRETS_SEALED === 'true';

export const openTotpSecret = (userId: string, stored: string): string => openSecret(stored, contextOf(userId));

export const totpSecretToStore = (userId: string, secret: string): string =>
  sealingAsked() && hasValidSecretsKey() ? sealSecret(secret, contextOf(userId)) : secret;

/** Au démarrage : un réglage allumé sans clé ne scelle rien, et l'exploitant doit le savoir. */
export function announceTotpSealing(): void {
  if (!sealingAsked() || hasValidSecretsKey()) return;
  logger.warn('TOTP_SECRETS_SEALED est allumé sans SECRETS_AT_REST_KEY valide : les secrets se rangent sans être scellés');
}
