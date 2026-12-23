/**
 * Les types de notification qui sont une VRAIE alerte de sécurité du compte
 * (connexion, mot de passe, 2FA, verrouillage…). Site UNIQUE de la liste.
 *
 * Deux règles en dépendent, et elles se tiennent ensemble :
 *  - l'e-mail hors ligne : seau de limitation propre (un e-mail social ne peut
 *    jamais en retenir un de sécurité) et gabarit de sécurité ;
 *  - « Ne pas déranger » : il décide si l'appareil SONNE, jamais si la victime
 *    d'une intrusion saura qu'elle a eu lieu. Ces types franchissent la
 *    fenêtre (la ligne in-app, le socket, l'e-mail) ; seul le push y reste
 *    soumis (`isPushAllowed`) (#18910).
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
 * L'inactivité d'un proche (#18738) : « Tout va bien ? » et l'alerte aux Sangs. Aucun e-mail ne les porte (#26119) :
 * sans la ligne in-app, une alerte tombée dans « Ne pas déranger » disparaissait pour toujours (#26126).
 */
const INACTIVITY_SAFETY_TYPES: ReadonlySet<string> = new Set<string>(['wellness_check', 'inactivity_alert']);

/** Une alerte de sécurité s'ÉCRIT même sous « Ne pas déranger » ; seul le push reste soumis à la fenêtre. */
export const survivesDoNotDisturb = (type: string): boolean =>
  SECURITY_EMAIL_NOTIFICATION_TYPES.has(type) || INACTIVITY_SAFETY_TYPES.has(type);

export const isSecurityEmailType = (type: string): boolean => SECURITY_EMAIL_NOTIFICATION_TYPES.has(type);
