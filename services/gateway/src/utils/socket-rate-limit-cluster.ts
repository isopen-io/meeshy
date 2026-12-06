/**
 * La fenêtre PARTAGÉE des budgets Socket.IO — le plafond de la GRAPPE (#21946).
 *
 * ## Ce que ce module ajoute, et à quoi
 *
 * `SocketRateLimiter` comptait dans une `Map` d'INSTANCE. « 20 envois par
 * minute » valait donc 20·N avec N passerelles derrière l'équilibreur — et
 * l'adaptateur Redis de Socket.IO (`socketio/redis-adapter.ts`) existe
 * précisément pour cette topologie, donc c'est celle que le dépôt déploie. Un
 * compte avec un téléphone et une tablette servis par deux processus obtenait
 * deux budgets ; un redéploiement remettait tous les seaux à zéro.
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
 * - **La frontière devient prévisible.** C'est la propriété de toute fenêtre
 *   fixe (un jeton pris à la fin d'une fenêtre puis au début de la suivante
 *   donne 2·plafond sur un intervalle court — #21078 l'a déjà assumée pour son
 *   jumeau) ; l'alignement sur l'horloge la rend seulement plus facile à viser.
 *   Reproduire une fenêtre glissante exigerait un ensemble ordonné Redis pour
 *   ces seuls seaux, donc une seconde sémantique de débit dans le paquet.
 * - **La clé porte la fenêtre**, et c'est ce qui donne GRATUITEMENT l'identité
 *   que `giveBack` exige (#21945) : une fenêtre qui a roulé n'a plus de clé à
 *   créditer, donc le rendu ne peut pas partir en dette sur la fenêtre suivante.
 *   `RedisStore.decrement` ne touche d'ailleurs jamais une clé absente.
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
 * Le Redis qui porte le plafond de la grappe. Posé une fois au démarrage
 * (`server.ts`) : le MÊME client que les autres budgets, donc les mêmes clés
 * pour toutes les passerelles.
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
  const existant = seaux.get(prefix);
  if (existant) return existant;
  try {
    const cree = fabrique()(
      { max: config.maxRequests, windowMs: config.windowMs, keyPrefix: prefix },
      hostRedis
    );
    seaux.set(prefix, cree);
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
    const info = await limiteur.consume(socketRateWindowKey(id, windowStart), 1);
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
    const info = await limiteur.peek(socketRateWindowKey(id, windowStart));
    if (!info) return null;
    return { allowed: info.remaining > 0, remaining: info.remaining };
  } catch {
    return null;
  }
}

/**
 * Rend un jeton à la fenêtre partagée (#21945). La clé portant la fenêtre, un
 * rendu vers une fenêtre expirée ne trouve plus de clé et ne fait rien —
 * `RedisStore.decrement` sort avant de toucher quoi que ce soit.
 */
export async function releaseClusterWindow(
  config: RateLimitConfig,
  id: string,
  windowStart: number
): Promise<void> {
  const limiteur = seau(config);
  if (!limiteur) return;
  try {
    await limiteur.release(socketRateWindowKey(id, windowStart), 1);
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
    await limiteur.reset(socketRateWindowKey(id, windowStart));
  } catch {
    // Idem : une panne d'effacement ne doit pas faire échouer l'appelant.
  }
}
