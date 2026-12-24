/**
 * Les types de notification qui sont une VRAIE alerte de sécurité du compte
 * (connexion, mot de passe, 2FA, verrouillage…). Site UNIQUE de la liste.
 *
 * L'e-mail hors ligne en dépend : seau de limitation propre (un e-mail social ne
 * peut jamais en retenir un de sécurité), gabarit de sécurité, et envoi même
 * pendant « Ne pas déranger » (#18910). La ligne in-app, elle, s'écrit pour tous
 * les types : la fenêtre ne coupe que le push (#26130).
 */
export const SECURITY_EMAIL_NOTIFICATION_TYPES: ReadonlySet<string> = new Set<string>([
  'login_new_device',
  'login_suspicious',
  'suspicious_activity',
  'password_changed',
  'two_factor_enabled',
  'two_factor_disabled',
  'account_locked',
  'security_alert',
]);

/**
 * Son e-mail immédiat part même pendant « Ne pas déranger » : la sécurité du compte, et « Tout va bien ? »
 * (#18738) — sans réponse dans la demi-heure, les Sangs de la personne sont prévenus qu'elle n'a pas répondu (#26130).
 */
export const emailsThroughDoNotDisturb = (type: string): boolean =>
  SECURITY_EMAIL_NOTIFICATION_TYPES.has(type) || type === 'wellness_check';

export const isSecurityEmailType = (type: string): boolean => SECURITY_EMAIL_NOTIFICATION_TYPES.has(type);
