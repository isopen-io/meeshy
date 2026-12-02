/**
 * Le budget de notification d'une PAIRE — cinq par minute, par expéditeur et
 * par destinataire, porté par la GRAPPE (#21078).
 *
 * ## Ce que ce module remplace, et pourquoi
 *
 * Deux fenêtres vivaient dans des `Map` d'INSTANCE de `NotificationService` :
 * `recentMentions` et sa jumelle `recentReactions`, douze lignes plus bas.
 * Mesuré en livrant #21033, le coût par ordre de gravité :
 *
 * 1. **Le plafond était multiplié par le nombre d'instances.** Avec N
 *    passerelles derrière l'équilibreur, une paire obtenait 5·N notifications
 *    par minute — et rien dans le code ne disait N. Les deux autres budgets du
 *    dépôt (`utils/contact-identifier-budget.ts`,
 *    `utils/community-addition-budget.ts`) vivent dans Redis pour cette raison
 *    exacte. Le défaut était même DOUBLE dans un seul processus : le repli
 *    `getSharedNotificationService() ?? new NotificationService(prisma)`
 *    (`notification-service-registry.ts`) donne un seau neuf à chacune des
 *    instances de repli, et quatre sites de production l'empruntent.
 * 2. **Un redémarrage remettait les compteurs à zéro** : un déploiement était
 *    une fenêtre où le plafond n'existait pas.
 * 3. **L'éviction libérait le seau d'un tiers.** Au-delà de
 *    `MAX_MENTION_MAP_ENTRIES`, la carte supprimait la PREMIÈRE clé INSÉRÉE —
 *    pas la moins récente — si bien qu'un expéditeur qui faisait entrer assez
 *    de paires nouvelles évinçait sa propre entrée saturée. Ce troisième point
 *    disparaît par CONSTRUCTION ici : une fenêtre Redis s'efface par sa durée
 *    de vie, et aucune clé n'en chasse une autre.
 *
 * ## La QUESTION et le DÉBIT sont deux opérations, et c'est la propriété de #17073
 *
 * > **Un prédicat qui répond « peut-on ? » ne doit pas écrire.** Sa signature
 * > ne dit rien de sa mutation, donc rien n'empêche un second appelant de
 * > l'interroger — et le coût d'une question devient une réponse fausse.
 *
 * `consumePairNotificationBudget` est le SEUL site qui débite ;
 * `pairNotificationBudgetAllows` est la question pure que l'éventail pose en
 * filtre. Elle s'appuie sur `RateLimiter.peek`, qui ne touche ni le compte ni
 * la durée de vie — un `increment` de coût nul n'en est pas un substitut : sur
 * une clé absente, `INCRBY key 0` la CRÉE et lui fait poser une fenêtre.
 *
 * Les deux rendent le même verdict sur le même état, et c'est vérifié : la
 * question lit `remaining`, jamais `retryAfter`, qui ne se pose qu'AU-DESSUS du
 * plafond et répondrait « ça passe » sur un seau exactement plein.
 *
 * ## Redis absent ou en panne : FAIL-OPEN
 *
 * `consume` et `peek` rendent `null` quand le magasin n'a rien pu dire, et le
 * geste PASSE. C'est l'arbitrage des deux autres budgets du dépôt : un débit
 * est une borne d'ABUS, pas une garde d'autorisation — un silence de
 * notification ne se rattrape pas, et l'enjeu n'est pas un secret. Les refus
 * d'accès (sourdine, blocage, appartenance, protection du contenu) restent en
 * amont et ne dépendent d'aucun seau.
 *
 * Sans hôte posé (tests unitaires, scripts), le repli est le magasin MÉMOIRE de
 * `createCustomRateLimiter` — borné et partagé par le processus, donc par
 * toutes les instances de `NotificationService`. `resetPairNotificationBudgets`
 * est le seul moyen d'en repartir à zéro, et il existe pour les témoins : une
 * ressource de processus a besoin d'un réarmement EXPLICITE là où un champ
 * d'instance se renouvelait avec son objet.
 */

import type { Redis } from 'ioredis';
import type { RateLimiter } from '../../utils/rate-limiter';

/**
 * Le limiteur est chargé au PREMIER débit, pas à l'import.
 *
 * `utils/rate-limiter` construit son journal AU CHARGEMENT
 * (`enhancedLogger.child(…)`), et `NotificationService` est importé par une
 * centaine de suites dont le double de `logger-enhanced` est PARTIEL — un
 * import en tête de ce module faisait échouer 37 d'entre elles avant leur
 * premier témoin, sur une pile qui nomme `rate-limiter.ts` et non le double
 * fautif. C'est la forme loyale du piège que le `CLAUDE.md` du paquet décrit
 * (« un double PARTIEL perd en silence tout ce que le module GAGNE ») : ici il
 * ne cache rien, il casse bruyamment, et la bonne réponse est de ne pas
 * imposer une chaîne d'import à qui ne débite rien.
 *
 * Accessoirement, c'est la même paresse que `contact-identifier-budget.ts` :
 * un seau ne se construit qu'au premier appelant qui en a besoin.
 */
function fabrique(): typeof import('../../utils/rate-limiter').createCustomRateLimiter {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return (require('../../utils/rate-limiter') as typeof import('../../utils/rate-limiter'))
    .createCustomRateLimiter;
}

/**
 * ## La fenêtre est FIXE, et ce n'est pas ce que le code retiré faisait
 *
 * Les `Map` d'instance portaient une vraie fenêtre GLISSANTE : elles gardaient
 * un horodatage par jeton et filtraient `ts > now - 60_000` à chaque question.
 * Le magasin du dépôt, lui, pose la durée de vie une seule fois et ne la
 * repousse pas — une fenêtre FIXE.
 *
 * **Le discriminant n'est pas la frontière NUE.** Cinq jetons à t0 puis cinq à
 * t0 + 60 001 ms sont acceptés sous les DEUX sémantiques — sous la glissante
 * aussi, les cinq premiers sont sortis de la fenêtre. Ce qui sépare les deux
 * est le moment où les jetons sont pris :
 *
 * | instant | geste | fenêtre FIXE | fenêtre GLISSANTE |
 * |---|---|---|---|
 * | t0 | 4 débits | acceptés | acceptés |
 * | t0 + 59 000 ms | 1 débit (le 5e) | accepté | accepté |
 * | t0 + 60 500 ms | 5 débits | **les 5 acceptés** | le 5e **refusé** (le jeton de t0 + 59 000 est encore dedans) |
 *
 * **Conséquence d'abus, et c'est la vraie** : en prenant ses cinq jetons à la
 * FIN d'une fenêtre puis cinq au DÉBUT de la suivante, une paire obtient
 * 2·`max` notifications dans un intervalle bien plus court que la fenêtre —
 * dix bannières sur un écran verrouillé en une fraction de seconde, ce que la
 * carte retirée interdisait.
 *
 * C'est une RELAXATION assumée, pas un oubli : la correction de grappe (5·N → 5)
 * vaut incomparablement plus que ce doublement à la frontière, et le dépôt a UN
 * magasin de débit, partagé par ses vingt limiteurs. Reproduire une fenêtre
 * glissante ici demanderait un ensemble ordonné Redis (`ZADD` /
 * `ZREMRANGEBYSCORE`) pour le seul budget de notification, donc une seconde
 * sémantique de débit dans le paquet. Un témoin GÈLE ce choix, pour qu'il se
 * relise comme une décision et non comme une dérive.
 */
export const PAIR_NOTIFICATION_BUDGET = {
  maxPerMinute: 5,
  windowMs: 60_000,
} as const;

/**
 * Les deux familles qui partagent la règle, chacune avec son SEAU — nommer la
 * même paire et lui réagir sont deux gestes, et saturer l'un ne doit pas fermer
 * l'autre.
 */
export type PairNotificationFamily = 'mention' | 'reaction';

const PREFIXES: Readonly<Record<PairNotificationFamily, string>> = {
  mention: 'notif:pair:mention',
  reaction: 'notif:pair:reaction',
};

let hostRedis: Redis | null = null;
let seaux: Partial<Record<PairNotificationFamily, RateLimiter>> = {};

/**
 * Le Redis dont les seaux portent le plafond de la grappe. Posé une fois au
 * démarrage (`server.ts`) : c'est le MÊME client que les autres budgets, donc
 * les mêmes clés pour toutes les passerelles.
 *
 * Poser un hôte JETTE les seaux déjà construits : un limiteur garde son magasin
 * à vie, et le réutiliser contre un nouvel hôte compterait dans l'ancien.
 */
export function setPairNotificationBudgetRedis(redis: Redis | null): void {
  hostRedis = redis;
  seaux = {};
}

/** Repart de zéro — pour les témoins, et pour eux seuls. */
export function resetPairNotificationBudgets(): void {
  hostRedis = null;
  seaux = {};
}

/**
 * Le seau d'une famille, ou `null` si on n'a pas pu le CONSTRUIRE.
 *
 * `fabrique()` charge `utils/rate-limiter`, qui construit son journal au
 * chargement : la construction peut donc LEVER. Sans ce `catch`, l'échec ne
 * devenait pas le `null` fail-open que ce module déclare — il devenait une
 * promesse REJETÉE qui remonte jusqu'à l'éventail de notifications. Une unité
 * qui annonce fail-open doit l'être sur TOUS ses chemins d'échec, pas seulement
 * sur celui que le magasin signale proprement.
 */
function seau(family: PairNotificationFamily): RateLimiter | null {
  const existant = seaux[family];
  if (existant) return existant;
  try {
    return construire(family);
  } catch {
    return null;
  }
}

function construire(family: PairNotificationFamily): RateLimiter {
  const cree = fabrique()(
    {
      max: PAIR_NOTIFICATION_BUDGET.maxPerMinute,
      windowMs: PAIR_NOTIFICATION_BUDGET.windowMs,
      keyPrefix: PREFIXES[family],
    },
    hostRedis ?? undefined
  );
  seaux[family] = cree;
  return cree;
}

/**
 * La clé d'une paire, et pourquoi elle porte une LONGUEUR.
 *
 * `${senderId}:${recipientId}` est AMBIGU dès qu'un identifiant contient le
 * séparateur : `('a:b', 'c')` et `('a', 'b:c')` rendent la même clé `a:b:c`,
 * donc deux paires DISTINCTES partagent un seau — l'une peut épuiser le budget
 * de l'autre, et c'est une porte, pas une collision théorique.
 *
 * Aucun appelant de production n'en fabrique aujourd'hui : les deux membres sont
 * des `ObjectId` hexadécimaux (`User.id`, ou `Participant.id` pour un invité de
 * lien). C'est donc un PIÈGE ARMÉ, pas une panne — et le dépôt ne les laisse pas
 * en place au motif que personne n'a encore marché dessus (règle du cycle 84).
 *
 * Préfixer la longueur du premier membre rend la découpe unique quel que soit
 * son contenu, pour deux lignes et aucun coût.
 */
function cleDePaire(senderId: string, recipientId: string): string {
  return `${senderId.length}:${senderId}:${recipientId}`;
}

/**
 * « Reste-t-il un jeton pour cette paire ? » — la question PURE, qui n'écrit
 * rien. Un magasin muet répond « oui » (fail-open).
 */
export async function pairNotificationBudgetAllows(
  family: PairNotificationFamily,
  senderId: string,
  recipientId: string
): Promise<boolean> {
  const limiteur = seau(family);
  if (!limiteur) return true;
  const info = await limiteur.peek(cleDePaire(senderId, recipientId));
  if (!info) return true;
  return info.remaining > 0;
}

/**
 * Débite un jeton si le budget le permet — le SEUL site qui écrit. Un magasin
 * muet laisse passer (fail-open), et n'a alors rien compté : il n'y a rien à
 * rendre.
 */
export async function consumePairNotificationBudget(
  family: PairNotificationFamily,
  senderId: string,
  recipientId: string
): Promise<boolean> {
  const limiteur = seau(family);
  if (!limiteur) return true;
  const info = await limiteur.consume(cleDePaire(senderId, recipientId), 1);
  if (!info) return true;
  return info.retryAfter === undefined;
}
