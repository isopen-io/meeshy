/**
 * QUI LE BANC MESURE, ET AVEC QUEL COMPTE — lu dans l'environnement, jamais dans le dépôt ni dans la sortie.
 *
 * Une liste d'hôtes ADMIS, pas une liste d'interdits : une adresse que personne n'a prévue est refusée, la production
 * comprise.
 */
const STAGING = 'https://staging.meeshy.me';
const LOCAUX = new Set(['127.0.0.1', 'localhost', '[::1]']);
const PRODUCTION = /^(?:www\.|gate\.|ml\.)?meeshy\.me$/;

export const estLocale = (base) => LOCAUX.has(new URL(base).hostname);

/** La page mesurée elle-même peut être mal configurée : un appel d'API vers la production arrête la mesure. */
export function isProductionApi(rawUrl) {
  const { hostname, pathname } = new URL(rawUrl);
  return PRODUCTION.test(hostname) && (pathname.startsWith('/api/') || pathname.startsWith('/socket.io/'));
}

function baseOf(raw) {
  const url = new URL(raw);
  if (url.origin !== STAGING && !LOCAUX.has(url.hostname)) {
    throw new Error(`refusé : ${url.origin} — ce banc ne mesure que le staging ou un serveur local, jamais la production`);
  }
  return url.origin;
}

/** `profil` choisit le compte : `proches` lit `MESURE_PROCHES_COMPTE`, un compte qui a un Ami, un Proche et un Sang. */
export function readTarget(env, profil = 'defaut') {
  const prefixe = profil === 'defaut' ? 'MESURE' : `MESURE_${profil.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
  const base = baseOf(env.MESURE_URL ?? STAGING);
  const identifiant = env[`${prefixe}_COMPTE`];
  const motDePasse = env[`${prefixe}_MOT_DE_PASSE`];
  if (!identifiant || !motDePasse) throw new Error(`compte de test absent : poser ${prefixe}_COMPTE et ${prefixe}_MOT_DE_PASSE dans l'environnement`);
  return { base, profil, identifiant, motDePasse, conversation: env[`${prefixe}_CONVERSATION`] };
}
