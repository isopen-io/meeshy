/**
 * La fenêtre PARTAGÉE des budgets Socket.IO — le plafond de la GRAPPE (#21946).
 *
 * ## Ce que ce module ajoute, et à quoi
 *
 * `SocketRateLimiter` comptait dans une `Map` d'INSTANCE. Le plafond annoncé
 * était donc celui d'un PROCESSUS, et le défaut a DEUX moitiés qu'il faut
 * compter séparément, parce qu'une seule est à l'œuvre aujourd'hui :
 *
 * | moitié | état mesuré |
 * |---|---|
 * | **redéploiement** — chaque redémarrage remet tous les seaux à zéro | **réelle dès maintenant**, à une passerelle comme à cent |
 * | **multi-instance** — « 20 envois/minute » vaut 20·N | **latente** : le dépôt déploie UNE passerelle |
 *
 * Et il faut le dire précisément, parce que la première rédaction de ce module
 * affirmait le contraire : `socketio/redis-adapter.ts` est câblé, mais
 * `docker-compose.{prod,staging}.yml` déclarent la passerelle sous un
 * `container_name` FIXE, ce qui interdit `--scale`, et aucun `replicas`
 * n'existe dans le dépôt. **N = 1.** Le doc-comment de l'adaptateur le dit
 * lui-même — « horizontal scaling is opt-in via REDIS_URL ».
 *
 * > **Un adaptateur câblé prouve que le code SUPPORTE une topologie, pas que le
 * > dépôt la DÉPLOIE.** Déduire l'une de l'autre est exactement la faute que ce
 * > lot corrige par ailleurs : une affirmation d'en-tête qu'on ne vérifie pas
 * > parce qu'elle a l'air d'un constat.
 *
 * Le portage reste juste, et sa valeur immédiate est la moitié « redéploiement » ;
 * la seconde cesse d'être une dette le jour où l'on scale, sans lot à refaire.
 *
 * C'est le défaut que #21078 a fermé pour le budget de notification d'une
 * paire. Ce module en est le pendant pour les 48 budgets socket, et il
 * s'appuie sur le même magasin (`utils/rate-limiter.ts` : `RedisStore` quand un
 * hôte est posé, rien sinon).
 *
 * ## La fenêtre est FIXE et ALIGNÉE SUR L'ÉPOQUE, et c'est structurel
 *
 * La `Map` faisait commencer la fenêtre au PREMIER geste. Deux processus ne
 * peuvent pas s'accorder sur une telle fenêtre : chacun en ouvrirait une à son
 * propre premier geste, donc N clés pour une seule fenêtre logique. Le début de
 * fenêtre ne peut donc dépendre que de l'HORLOGE —
 * `floor(now / windowMs) · windowMs` — et il devient le même pour tous.
 *
 * Deux conséquences, assumées :
 *
 * - **Le partage SUPPOSE des horloges synchronisées, et rien dans le code ne le
 *   vérifie.** Deux passerelles décalées de δ calculent des clés DIFFÉRENTES
 *   pendant δ ms autour de chaque frontière : le plafond de grappe y vaut 2× le
 *   nominal, et pour **δ ≥ windowMs le partage ne se produit plus JAMAIS** — le
 *   plafond redevient celui du processus, SILENCIEUSEMENT. Sur le budget le plus
 *   court du tableau (`CALL_REACTION`, 1 s), un δ de 200 ms désaccorde un
 *   cinquième du temps. C'est une prémisse d'EXPLOITATION (NTP sur les hôtes),
 *   pas une propriété du code, et elle est écrite ici parce qu'une prémisse non
 *   écrite est précisément ce que ce lot corrige par ailleurs.
 * - **La frontière devient prévisible.** C'est la propriété de toute fenêtre
 *   fixe (un jeton pris à la fin d'une fenêtre puis au début de la suivante
 *   donne 2·plafond sur un intervalle court — #21078 l'a déjà assumée pour son
 *   jumeau) ; l'alignement sur l'horloge la rend seulement plus facile à viser.
 *   Reproduire une fenêtre glissante exigerait un ensemble ordonné Redis pour
 *   ces seuls seaux, donc une seconde sémantique de débit dans le paquet.
 * - **La clé porte la fenêtre**, ce qui donne à chaque fenêtre son propre
 *   compteur et rend le rendu ADRESSABLE. Mais la sûreté du rendu vient de la
 *   garde d'horloge de `giveBack`, **pas** de l'expiration de la clé : mesuré,
 *   `RedisStore.increment` pose la durée de vie au PREMIER débit, donc la clé
 *   d'une fenêtre W survit jusqu'à `premierDébit + windowMs`, soit APRÈS la fin
 *   de W. Un `releaseClusterWindow(config, id, W)` appelé après la frontière
 *   DÉCRÉMENTE bel et bien la clé de W. Aucun chemin de production n'y arrive
 *   (la garde d'horloge filtre), mais ce module EXPORTE ce rendu : un appelant
 *   qui croirait à l'expiration se tromperait.
 *
 * ## Redis muet DÉGRADE vers la fenêtre locale — il n'ouvre pas la porte
 *
 * `pair-notification-budget.ts` est FAIL-OPEN : son seau borne du SPAM de
 * notification, et une bannière de trop ne se compare pas à un silence. Ce
 * module ne le suit pas, et la divergence est la raison d'être de ces deux
 * paragraphes.
 *
 * Ces seaux bornent l'ÉPUISEMENT DE RESSOURCE (c'est le correctif CVE-002). Un
 * fail-open pur échangerait « le plafond est celui du processus » contre « il
 * n'y a plus aucun plafond », au moment précis où la passerelle est déjà
 * fragile : strictement PIRE que le défaut qu'on corrige. `SocketRateLimiter`
 * compte donc TOUJOURS dans sa fenêtre locale et refuse dès que l'une des deux
 * couches est pleine. Quand Redis répond, son compte majore toujours le local
 * (il compte le même processus plus les autres), donc c'est lui qui décide ;
 * quand il se tait, le seau du processus — déjà chaud, donc sans fenêtre de
 * grâce — tient la garde d'avant ce lot.
 *
 * Corollaire : `RATE_LIMIT_DISABLED=true` (qui fait taire `RateLimiter.consume`)
 * ne retire que le plafond de GRAPPE. Le limiteur socket y est immune
 * aujourd'hui, et le portage ne crée donc pas la surface que #21946 craignait.
 */

import type { Redis } from 'ioredis';
import type { RateLimitConfig } from './socket-rate-limiter';
import type { RateLimiter } from './rate-limiter';

/**
 * LE TEMPS QU'ON ACCORDE AU MAGASIN PARTAGÉ, et pourquoi il en faut un (#21946,
 * audit adversarial du lot).
 *
 * La dégradation décrite dans l'en-tête ne couvrait que les ERREURS : un Redis
 * MORT rejette tout de suite (`enableOfflineQueue: false`,
 * `maxRetriesPerRequest: 1` sur le client partagé) et le `catch` rend `null`.
 * Un Redis VIVANT MAIS NON RÉACTIF — un fsync d'AOF, une réécriture, un `KEYS`
 * de voisin, du swap — ne rejette rien : la connexion reste écrivable, la
 * commande part, et rien ne la rappelle. Mesuré sous `DEBUG SLEEP 3` : **un
 * seul `spend` a tenu 2 852 ms**, sur des chemins qui en font quinze à
 * vingt-cinq d'affilée (`CALL_ICE_CANDIDATE`, 150/5 s).
 *
 * C'était une régression de DISPONIBILITÉ introduite par le lot, et au pire
 * moment : le lot argumente sa propre non-fail-open par « au moment précis où
 * la passerelle est déjà fragile », et un Redis lent EST ce moment.
 *
 * 50 ms est choisi sur une mesure, pas au doigt : le même banc rend
 * **0,115 ms au p95** pour un débit contre un Redis en loopback — la topologie
 * de production (#9232). Le délai est donc à plus de 400 fois le p95 : il ne
 * peut pas se déclencher sur un magasin sain, et il borne un magasin malade au
 * budget de latence d'un seul geste.
 *
 * Ce qu'une échéance NE fait pas : elle n'annule pas la commande. Redis peut
 * compter le jeton APRÈS que nous ayons renoncé — le débit est alors réel et
 * nous l'ignorons, ce qui est le sens SÛR (fail-closed sur le rendu, cf.
 * `clusterCounted`), jamais l'inverse.
 */
const DELAI_MAGASIN_MS = 50;

/**
 * `promesse` bornée dans le temps — et la perdante est GARDÉE.
 *
 * `Promise.race` n'annule rien : la promesse qui perd continue et se règle
 * plus tard, sans observateur. Un rejet sans écouteur termine le PROCESSUS
 * sous le `--unhandled-rejections=throw` de Node 22 (§ « Critical Gotchas » du
 * `CLAUDE.md` de la passerelle) — toute la passerelle tombée pour un seau de
 * débit. Le `.catch` ci-dessous est donc la moitié obligatoire de l'échéance,
 * pas une précaution.
 */
async function borne<T>(promesse: Promise<T>): Promise<T | null> {
  promesse.catch(() => undefined);
  let minuteur: NodeJS.Timeout | undefined;
  const echeance = new Promise<null>((resolve) => {
    minuteur = setTimeout(() => resolve(null), DELAI_MAGASIN_MS);
    minuteur.unref?.();
  });
  try {
    return await Promise.race([promesse, echeance]);
  } finally {
    if (minuteur) clearTimeout(minuteur);
  }
}

export type ClusterWindowVerdict = {
  /** `false` quand la fenêtre partagée a dépassé son plafond. */
  readonly allowed: boolean;
  /** Ce qu'il reste de la fenêtre partagée, borné à zéro par le magasin. */
  readonly remaining: number;
};

/**
 * `utils/rate-limiter` construit son journal AU CHARGEMENT, et une centaine de
 * suites de la passerelle en portent un double PARTIEL. Même paresse que
 * `pair-notification-budget.ts` et `contact-identifier-budget.ts` : on
 * n'impose la chaîne d'import qu'à qui débite vraiment.
 */
function fabrique(): typeof import('./rate-limiter').createCustomRateLimiter {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return (require('./rate-limiter') as typeof import('./rate-limiter')).createCustomRateLimiter;
}

let hostRedis: Redis | null = null;
let seaux = new Map<string, RateLimiter>();

/**
 * Le début de la fenêtre FIXE qui contient `now` — la seule fonction du temps
 * sur laquelle deux processus puissent s'accorder sans se parler.
 */
export function socketRateWindowStart(now: number, windowMs: number): number {
  if (!Number.isFinite(windowMs) || windowMs <= 0) return now;
  return Math.floor(now / windowMs) * windowMs;
}

/**
 * La clé d'un sujet DANS une fenêtre. Le second membre est un NOMBRE, donc
 * aucune découpe ne confond deux sujets — y compris ceux que
 * `callSignalBudgetId` (#17952) fabrique avec un `:` dedans, la famille
 * d'ambiguïté que `cleDePaire` (#21078) a dû clore pour deux membres libres.
 */
export function socketRateWindowKey(id: string, windowStart: number): string {
  return `${id}:${windowStart}`;
}

/**
 * Le Redis qui porte le plafond de la grappe. Posé une fois au montage
 * Socket.IO (`socketio/MeeshySocketIOHandler.ts`, à côté du seau des paires de
 * #21078) : le MÊME client que les autres budgets, donc les mêmes clés pour
 * toutes les passerelles.
 *
 * Poser un hôte JETTE les seaux déjà construits — un limiteur garde son
 * magasin à vie, et le réutiliser contre un nouvel hôte compterait dans
 * l'ancien.
 */
export function setSocketRateLimitRedis(redis: Redis | null): void {
  hostRedis = redis;
  seaux = new Map();
}

/** Repart de zéro — pour les témoins, et pour eux seuls. */
export function resetSocketRateLimitCluster(): void {
  hostRedis = null;
  seaux = new Map();
}

/**
 * Le seau d'un budget, ou `null` quand il n'y a pas d'hôte.
 *
 * Sans hôte, on ne construit RIEN : un `RateLimiter` sans Redis retomberait sur
 * son magasin mémoire, qui doublerait la fenêtre locale de
 * `SocketRateLimiter` sans rien apporter — et le ferait sous une sémantique
 * voisine mais distincte.
 *
 * `fabrique()` peut LEVER (le journal se construit à l'import) : l'échec doit
 * devenir le silence que ce module déclare, jamais une promesse rejetée qui
 * remonte au handler.
 */
function seau(config: RateLimitConfig): RateLimiter | null {
  if (!hostRedis) return null;
  const prefix = config.keyPrefix || 'socket';
  // L'IDENTITÉ d'un seau est (préfixe, plafond, fenêtre), pas son seul préfixe
  // (#21946, audit adversarial). Mettre en cache sur le préfixe ferait partager
  // au second budget le PLAFOND du premier construit — la couche de grappe
  // refuserait sous un plafond que le budget n'a jamais déclaré, en silence,
  // le local l'autorisant. Aucun doublon de préfixe aujourd'hui (55 mesurés,
  // tous distincts) : piège armé, pas panne, et il coûte une interpolation.
  const cle = `${prefix}|${config.maxRequests}|${config.windowMs}`;
  const existant = seaux.get(cle);
  if (existant) return existant;
  try {
    const cree = fabrique()(
      { max: config.maxRequests, windowMs: config.windowMs, keyPrefix: prefix },
      hostRedis
    );
    seaux.set(cle, cree);
    return cree;
  } catch {
    return null;
  }
}

/**
 * Débite un jeton dans la fenêtre partagée. `null` quand le magasin n'a rien
 * dit — l'appelant retombe alors sur sa fenêtre locale (cf. l'en-tête).
 */
export async function spendClusterWindow(
  config: RateLimitConfig,
  id: string,
  windowStart: number
): Promise<ClusterWindowVerdict | null> {
  const limiteur = seau(config);
  if (!limiteur) return null;
  try {
    const info = await borne(limiteur.consume(socketRateWindowKey(id, windowStart), 1));
    if (!info) return null;
    // `retryAfter` est le SEUL discriminant juste du dépassement : `remaining`
    // est borné à zéro, donc un seau exactement plein et un seau débordé le
    // rendent tous deux à 0 (cf. `RateLimiter.peek`, #21078).
    return { allowed: info.retryAfter === undefined, remaining: info.remaining };
  } catch {
    return null;
  }
}

/** Le compte courant de la fenêtre partagée, sans rien débiter. */
export async function peekClusterWindow(
  config: RateLimitConfig,
  id: string,
  windowStart: number
): Promise<ClusterWindowVerdict | null> {
  const limiteur = seau(config);
  if (!limiteur) return null;
  try {
    const info = await borne(limiteur.peek(socketRateWindowKey(id, windowStart)));
    if (!info) return null;
    return { allowed: info.remaining > 0, remaining: info.remaining };
  } catch {
    return null;
  }
}

/**
 * Rend un jeton à la fenêtre partagée (#21945).
 *
 * ⚠️ **Ce rendu n'est PAS borné par la fenêtre.** La clé d'une fenêtre écoulée
 * peut encore exister (durée de vie posée au premier débit, cf. l'en-tête), et
 * ce rendu la décrémenterait. La garde appartient à l'appelant :
 * `SocketRateLimiter.giveBack` vérifie que la fenêtre est la COURANTE et que la
 * grappe a COMPTÉ (`clusterCounted`) avant d'arriver ici. Un autre appelant doit
 * poser les deux lui-même.
 */
export async function releaseClusterWindow(
  config: RateLimitConfig,
  id: string,
  windowStart: number
): Promise<void> {
  const limiteur = seau(config);
  if (!limiteur) return;
  try {
    await borne(limiteur.release(socketRateWindowKey(id, windowStart), 1));
  } catch {
    // Best-effort, comme `RateLimiter.refund` : un rendu échoue en rendant
    // MOINS, jamais en faisant échouer le geste qui l'a demandé.
  }
}

/** Efface la fenêtre partagée d'un sujet (administration, témoins). */
export async function resetClusterWindow(
  config: RateLimitConfig,
  id: string,
  windowStart: number
): Promise<void> {
  const limiteur = seau(config);
  if (!limiteur) return;
  try {
    await borne(limiteur.reset(socketRateWindowKey(id, windowStart)));
  } catch {
    // Idem : une panne d'effacement ne doit pas faire échouer l'appelant.
  }
}
