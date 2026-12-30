/**
 * CE QUE CHAQUE COMPTEUR PROTÈGE (#26844) : la table unique que la remise à zéro des limites consulte.
 *
 * - `attempt` : les essais d'un mot de passe ou d'un code. La remise à zéro générale les garde.
 * - `identity` : le reste de ce qui entoure une identité (connexion, codes envoyés, demandes de récupération).
 * - `usage` : la cadence d'une fonction ordinaire.
 *
 * Un compteur absent de la table se lit comme un essai : oublié ici, il n'est jamais effacé à tort.
 * `rate-limit-classification.test.ts` relève tous ceux du code et exige que chacun soit classé.
 */

export type CounterKind = 'attempt' | 'identity' | 'usage';

const ATTEMPTS: readonly string[] = [
  'auth:password-confirm',
  'auth:2fa-login',
  'auth:2fa-account',
  'auth:phone-code:verify',
  'auth:phone-reset-code',
  'auth:phone-reset-identity',
  'auth:phone-transfer-code',
  'auth:reset-verify',
  'auth:verify-email',
  'phone-reset:identity',
  'kernel:destroy-password',
  // La fin d'un SOS et ses réglages demandent le code d'annulation.
  'me:hs9:e',
  'me:hs9:s',
];

const IDENTITY: readonly string[] = [
  'auth:global',
  'auth:login',
  'auth:register',
  'auth:password-reset',
  'auth:password-reset-daily',
  'auth:phone-code:send',
  'auth:phone-reset-lookup',
  'auth:phone-reset-resend',
  'auth:phone-transfer',
  'auth:phone-transfer-resend',
  'auth:verification-status',
  'account:deletion-resolve',
  'account-from-email',
  'kernel:deposit',
  'magic-link',
  'password-reset',
  'phone-reset',
  'phone-transfer',
];

const USAGE: readonly string[] = [
  'backend_job',
  'battery',
  'bring',
  'capture',
  'communities',
  'contact-exchange',
  'contacts',
  'dir',
  'e2ee',
  'me:battery',
  'me:call',
  'me:hs1',
  'me:hs2',
  'me:hs4',
  'me:hs5',
  'me:hs9',
  'me:la',
  'me:motion',
  'me:reach',
  'me:settings',
  'me:sleep',
  'me:tz',
  'me:well',
  'notif',
  'now-playing',
  'post',
  'posts',
  'ratelimit:translation-requests',
  'rel',
  'reports',
  'shared-location',
  'shared-translations',
  'socket',
  'sync',
  'talkie',
  'together',
];

/** Les routes HTTP où se présente un mot de passe ou un code. */
const HTTP_ATTEMPT_PATH = /\/(?:auth|kernel)\/|verify|confirm|password|two-factor|2fa/;

const matches = (name: string, entries: readonly string[]): boolean =>
  entries.some((entry) => name === entry || name.startsWith(`${entry}:`));

const listedKind = (name: string): CounterKind | null => {
  if (matches(name, ATTEMPTS)) return 'attempt';
  if (matches(name, IDENTITY)) return 'identity';
  return matches(name, USAGE) ? 'usage' : null;
};

export const isClassified = (name: string): boolean => listedKind(name) !== null;

/** Ce que protège la clé `rest`, rangée sous l'espace de noms `namespace`. */
export function counterKind(namespace: string, rest: string): CounterKind {
  if (namespace === 'fastify-rate-limit-') return HTTP_ATTEMPT_PATH.test(rest) ? 'attempt' : 'identity';
  return listedKind(rest) ?? 'attempt';
}
