/**
 * CE QUE CHAQUE COMPTEUR PROTÈGE (#26844) : la table unique que la remise à zéro des limites consulte.
 *
 * - `attempt` : les essais d'un mot de passe ou d'un code. La remise à zéro générale les garde.
 * - `identity` : le reste de ce qui entoure une identité (connexion, codes envoyés, demandes de récupération), et ce qui
 *   protège les autres (invitations envoyées, clés de chiffrement lues).
 * - `usage` : la cadence d'une fonction ordinaire.
 *
 * Un compteur absent de la table se lit comme un essai : oublié ici, il n'est jamais effacé à tort. Une limite de
 * route HTTP se classe par son chemin ; un chemin absent de `HTTP_USAGE` se lit comme touchant à l'identité.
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
  'kernel:folder-try',
  // La fin d'un SOS et ses réglages demandent le code d'annulation.
  'me:hs9:e',
  'me:hs9:s',
];

const IDENTITY: readonly string[] = [
  'auth:global',
  // Voulu (#26876) : la remise à zéro générale rend la connexion à une adresse qui l'a épuisée. Les essais de
  // chaque compte se comptent ailleurs, en base (`User.lockedUntil`), et son verrou tient quoi qu'on efface ici.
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
  // La lecture des clés de chiffrement d'autrui.
  'e2ee',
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
  'search',
  'shared-location',
  'shared-translations',
  'socket',
  'sync',
  'talkie',
  'together',
];

/** Les routes HTTP où se présente un mot de passe ou un code. */
const HTTP_ATTEMPT_PATH = /\/(?:auth|kernel)\/|verify|confirm|password|two-factor|2fa/;

/** Les routes HTTP d'une fonction ordinaire, par le début de leur chemin sous le préfixe de l'API. */
const HTTP_USAGE: readonly string[] = [
  'admin/agent',
  'admin/game',
  'affiliate',
  'calls',
  'communities',
  'conversations',
  'gifs',
  'lens',
  'link-preview',
  'links',
  'me/agent',
  'me/categories',
  'me/consents',
  'me/engagement',
  'me/game',
  'me/meesh',
  'me/onboarding',
  'me/preferences',
  'me/terms',
  'pack-assets',
  'packs',
  'people',
  'posts',
  'publishers',
  'social',
  'sounds',
  'static',
  'sticker-packs',
  'stickers',
  'stories',
  'tracking-links',
  'translation-quality',
  'translation-requests',
  'users/:userId/game',
  'users/identities',
  'users/search',
];

/** `@fastify/rate-limit` range une route sous `<MÉTHODE><chemin>-<clé>` ; `GET /me` seul est la lecture de son profil. */
const HTTP_USAGE_PATH = new RegExp(`^[A-Z]+/api/v\\d+/(?:me-|(?:${HTTP_USAGE.join('|')})[/-])`);

const httpKind = (rest: string): CounterKind => {
  if (HTTP_ATTEMPT_PATH.test(rest)) return 'attempt';
  return HTTP_USAGE_PATH.test(rest) ? 'usage' : 'identity';
};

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
  if (namespace === 'fastify-rate-limit-') return httpKind(rest);
  return listedKind(rest) ?? 'attempt';
}
