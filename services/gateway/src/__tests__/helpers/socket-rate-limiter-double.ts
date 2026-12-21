/**
 * LE PORT COMPLET D'UN DOUBLE DE `SocketRateLimiter`, DÉRIVÉ DU VERDICT QUE LA
 * SUITE PILOTE DÉJÀ (#22036).
 *
 * ## Pourquoi ce fichier existe
 *
 * Dix suites de réaction doublaient le limiteur en énumérant à la main les
 * méthodes qu'elles connaissaient — `checkLimit`, parfois `getRateLimitInfo`,
 * `destroy`. #21945 a ajouté `spend` / `giveBack` au limiteur ; les dix doubles
 * ne les ont pas, et un handler qui dépense par `spend` y trouve `undefined`.
 * C'est le patron que le `CLAUDE.md` de la passerelle nomme depuis le cycle 91
 * — « un double PARTIEL d'un module perd en silence tout ce que le module
 * GAGNE » — et l'inventaire de #22029.
 *
 * ## Ce que la forme prescrite ne suffisait PAS à garder
 *
 * La prescription du dépôt est `jest.requireActual` + surcharge ciblée. Une des
 * dix suites l'appliquait **déjà** (`attachment-reaction-ack-ordering`), et
 * elle est tombée comme les neuf autres :
 *
 * ```ts
 * ...(jest.requireActual('…/socket-rate-limiter') as object),
 * getSocketRateLimiter: () => ({ checkLimit: async () => true }),   // ← partiel
 * ```
 *
 * `requireActual` garde les EXPORTS du module ; il ne dit rien de la FORME de
 * l'objet qu'une surcharge rend. Le double partiel avait simplement descendu
 * d'un cran — du module vers l'instance — là où la règle ne regardait plus.
 *
 * > **Une règle qui garde un niveau ne garde pas le niveau d'en dessous.** La
 * > question n'est pas « ai-je prolongé le module ? » mais **« ai-je prolongé
 * > tout ce que ma surcharge REMPLACE ? »**.
 *
 * ## Et pourquoi le verdict se DÉRIVE au lieu de se fixer
 *
 * Un `spend` qui autoriserait toujours ferait passer ces suites — et rendrait
 * INERTES leurs témoins de refus, qui pilotent `checkLimit` par
 * `mockResolvedValueOnce(false)`. Ils passeraient au vert par le chemin
 * NOMINAL en croyant tenir le chemin d'erreur, ce que le `CLAUDE.md` nomme
 * exactement : « un `mockRejectedValue` sur une méthode que la route n'appelle
 * plus passe au vert par le chemin nominal ».
 *
 * `spend` lit donc le MÊME pilotage que `checkLimit` — une seule source de
 * verdict par suite, qui reste celle que la suite écrit.
 */
import type { RateLimitSpend } from '../../utils/socket-rate-limiter';

/**
 * L'identité de fenêtre que le double rend. Constante et ARBITRAIRE : un double
 * ne modélise pas le roulement d'une fenêtre, et la propriété « une fenêtre qui
 * a roulé ne reçoit rien » se garde contre le VRAI limiteur
 * (`reaction-budget.test.ts`), jamais ici.
 */
export const DOUBLE_SPEND_WINDOW = 4_242_424_242;

/** Ce que rend `resetInMs` quand la suite ne pilote pas de reste de fenêtre. */
export const DOUBLE_RESET_IN_MS = 30_000;

export type LimiterDoubleProbes = {
  /** Le verdict, piloté par la suite — typiquement son `mockCheckLimit`. */
  readonly allowed: (...args: unknown[]) => Promise<boolean> | boolean;
  /**
   * Le reste de fenêtre, quand la suite le pilote (son `mockGetRateLimitInfo`).
   * En SECONDES-vers-millisecondes comme `getRateLimitInfo` : la clé lue est
   * `resetIn`, en millisecondes, exactement comme le vrai limiteur la rend.
   *
   * Si la suite y joint un `resetTime`, c'est lui que `spend` rend comme
   * IDENTITÉ de fenêtre (#22029) : une suite qui pin « la fenêtre chargée
   * voyage avec le rendu » a besoin de la voir, et la lui imposer depuis une
   * constante rendrait son témoin inerte.
   */
  readonly resetIn?: (...args: unknown[]) => { resetIn: number; resetTime?: number };
};

/**
 * Les deux méthodes que #21945 a ajoutées, dérivées du pilotage de la suite.
 * À ÉTALER dans le double, à côté de ce que la suite expose déjà.
 */
export function limiterSpendPortFrom(probes: LimiterDoubleProbes): {
  spend: (...args: unknown[]) => Promise<RateLimitSpend>;
  giveBack: (...args: unknown[]) => Promise<void>;
} {
  return {
    spend: async (...args: unknown[]): Promise<RateLimitSpend> => {
      const info = probes.resetIn?.(...args);
      return {
        allowed: await probes.allowed(...args),
        window: info?.resetTime ?? DOUBLE_SPEND_WINDOW,
        resetInMs: info ? info.resetIn : DOUBLE_RESET_IN_MS,
        // Le double ne porte pas de magasin partagé : il déclare donc que la
        // grappe N'A PAS compté (#21946). C'est le sens SÛR — un rendu saute
        // alors la grappe, qu'aucun double ne simule, au lieu de relâcher une
        // fenêtre inexistante. La propriété « un rendu ne relâche la grappe
        // que si elle a compté » se garde contre le VRAI limiteur.
        clusterCounted: false,
      };
    },
    giveBack: async (): Promise<void> => undefined,
  };
}

/**
 * LE DOUBLE DE MODULE ENTIER, pour que la fabrique d'une suite tienne en six
 * lignes et ne RÉÉNUMÈRE rien.
 *
 * C'est la forme qui ferme le défaut à la racine plutôt qu'au site : les dix
 * suites réparées par #22036 ne nomment plus aucune méthode du limiteur, donc
 * la onzième méthode qu'il gagnera ne leur manquera pas. Une règle retapée à
 * chaque suite est une règle qu'une suite finira par ne pas avoir.
 *
 * `actual` vient de `jest.requireActual` au site d'appel — la table des budgets
 * est donc la VRAIE, et un budget neuf n'y arrive plus `undefined`.
 *
 * `instance` est UNIQUE par module doublé : les deux fabriques (`new
 * SocketRateLimiter()` et `getSocketRateLimiter()`) rendent le même objet, pour
 * que des handlers qui s'en procurent un par des chemins différents comptent
 * dans le même magasin.
 */
export function limiterModuleDouble(input: {
  readonly actual: object;
  readonly probes: LimiterDoubleProbes;
  /** Ce que la suite veut exposer en plus ou à la place (son propre `checkLimit` espionné). */
  readonly instance?: Record<string, unknown>;
  /**
   * Ce que la suite surcharge au niveau du MODULE, pas de l'instance —
   * `checkSocketRateLimit` pour l'essentiel, que 49 harnais pilotent.
   *
   * Il est distinct d'`instance` parce que les deux niveaux ont perdu des
   * choses différentes (#22029) : la TABLE au module, une MÉTHODE à l'instance.
   * Les fondre en un seul paramètre rendrait indécidable, au site d'appel,
   * lequel des deux on prolonge.
   */
  readonly module?: Record<string, unknown>;
}): Record<string, unknown> {
  const instance = limiterInstanceDouble(input.probes, input.instance);
  return {
    ...input.actual,
    SocketRateLimiter: function SocketRateLimiterDouble() {
      return instance;
    } as unknown as new () => typeof instance,
    getSocketRateLimiter: () => instance,
    ...(input.module ?? {}),
  };
}

/**
 * LE DOUBLE D'UNE INSTANCE, pour les suites qui INJECTENT un limiteur au lieu
 * de doubler son module (#21946).
 *
 * C'est l'angle mort ÉCRIT du cliquet de #22029 — « il juge la FABRIQUE, pas le
 * fichier ». Une douzaine de suites d'appel passent
 * `rateLimiter: { checkLimit: async () => true }` dans un objet de
 * dépendances : aucun `jest.mock` du limiteur, donc rien à reconnaître, et le
 * double réénumère quand même la surface d'une classe qui en a sept.
 *
 * Elles sont tombées le jour où `checkSocketRateLimit` est passé de `checkLimit`
 * à `spend` — soit exactement la panne que #22029 prédisait pour la forme qu'il
 * ferme, arrivée par la forme qu'il ne voit pas.
 *
 * > **Un double se reconnaît à ce qu'il DOUBLE, pas au mécanisme par lequel il
 * > arrive.** `jest.mock` et l'injection de dépendance produisent le même objet
 * > partiel ; seul le premier a une fabrique qu'un balayage peut nommer.
 */
export function limiterInstanceDouble(
  probes: LimiterDoubleProbes,
  surcharges?: Record<string, unknown>
): Record<string, unknown> {
  return {
    checkLimit: async (...args: unknown[]): Promise<boolean> => probes.allowed(...args),
    // ASYNCHRONES depuis #21946, comme la vraie classe : elles lisent le
    // magasin PARTAGÉ. Un double qui les rendrait encore synchrones serait de
    // nouveau un double divergent — le défaut même que ce helper ferme, une
    // SIGNATURE plus bas que le niveau où #22029 l'avait trouvé.
    getRateLimitInfo: async (...args: unknown[]): Promise<{ resetIn: number }> =>
      probes.resetIn ? probes.resetIn(...args) : { resetIn: DOUBLE_RESET_IN_MS },
    reset: async (): Promise<void> => undefined,
    destroy: (): void => undefined,
    getTrackedCount: (): number => 0,
    ...limiterSpendPortFrom(probes),
    ...(surcharges ?? {}),
  };
}
