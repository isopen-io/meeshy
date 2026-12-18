// scripts/staging/lib/host-guard.mjs
//
// La GARDE D'HÔTE de l'outillage de staging E2EE (#18982).
//
// Cet outil JOUE un serveur compromis : il écrit dans la base d'un
// environnement. Le lancer contre la PRODUCTION remplacerait la clé de
// sécurité d'un vrai contact et détruirait des sessions réelles. La garde est
// donc FAIL-CLOSED : elle refuse par défaut, et n'autorise QUE ce qu'une
// liste blanche nomme, après un drapeau d'intention explicite.
//
// Elle est PURE (aucune I/O) pour être testée sans réseau ni base.

/** Hôtes de PRODUCTION, refusés sans condition — même si le drapeau est posé. */
const PROD_DENY = [/(^|\.)gate\.meeshy\.me$/i, /^meeshy\.me$/i, /(^|\.)www\.meeshy\.me$/i];

/**
 * Hôtes de STAGING / local autorisés. Les deux domaines nommés par l'issue,
 * plus la boucle locale. Un conteneur Mongo interne (nom de service `mongo`,
 * `mongodb`, ou une adresse privée) n'est accepté QUE si `--hote` déclare un
 * hôte de cette liste : c'est l'intention déclarée qui fait foi, la base n'étant
 * jamais joignable publiquement sous son vrai nom.
 */
const STAGING_ALLOW = [/^staging\.meeshy\.me$/i, /^localhost$/i, /^127\.0\.0\.1$/, /^::1$/];

/** L'hôte d'une chaîne de connexion ou d'une URL, en minuscules ; `null` si illisible. */
export function hostOf(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  // mongodb://user:pass@h1:27017,h2:27017/db?opts — on prend le premier hôte.
  const withoutScheme = value.replace(/^[a-z0-9+.-]+:\/\//i, '');
  const afterCredentials = withoutScheme.includes('@') ? withoutScheme.slice(withoutScheme.indexOf('@') + 1) : withoutScheme;
  const authority = afterCredentials.split(/[/?]/)[0] ?? '';
  const firstHostPort = authority.split(',')[0] ?? '';
  const host = firstHostPort.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').trim().toLowerCase();
  return host.length > 0 ? host : null;
}

const isProd = (host) => host !== null && PROD_DENY.some((pattern) => pattern.test(host));
const isStaging = (host) => host !== null && STAGING_ALLOW.some((pattern) => pattern.test(host));

/**
 * Vérifie l'intention et les hôtes. Lève une `Error` lisible au moindre doute.
 *
 * @param {object} params
 * @param {boolean} params.iAmOnStaging  Le drapeau `--je-suis-sur-staging`.
 * @param {string}  params.declaredHost  L'hôte DÉCLARÉ par l'opérateur (`--hote`).
 * @param {string}  [params.mongoUri]    La chaîne de connexion effectivement utilisée.
 */
export function assertStagingTarget(params) {
  const { iAmOnStaging, declaredHost, mongoUri } = params;

  if (!iAmOnStaging) {
    throw new Error('Refus : passez --je-suis-sur-staging pour confirmer que la cible est un environnement de staging.');
  }

  const declared = typeof declaredHost === 'string' ? declaredHost.trim().toLowerCase() : '';
  if (declared.length === 0) {
    throw new Error('Refus : --hote est requis (staging.meeshy.me, localhost ou 127.0.0.1).');
  }
  if (isProd(declared)) {
    throw new Error(`Refus : --hote "${declared}" est un hôte de PRODUCTION. Cet outil n'écrit jamais en production.`);
  }
  if (!isStaging(declared)) {
    throw new Error(`Refus : --hote "${declared}" n'est pas un hôte de staging reconnu (staging.meeshy.me, localhost, 127.0.0.1).`);
  }

  // La chaîne Mongo ne doit jamais, elle non plus, pointer la production — un
  // --hote localhost ne doit pas pouvoir faire passer une base de production.
  const mongoHost = hostOf(mongoUri);
  if (mongoUri !== undefined && mongoHost === null) {
    throw new Error('Refus : chaîne de connexion MongoDB illisible.');
  }
  if (isProd(mongoHost)) {
    throw new Error(`Refus : la base MongoDB pointe un hôte de PRODUCTION ("${mongoHost}").`);
  }

  return { declaredHost: declared, mongoHost };
}
