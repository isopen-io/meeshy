/**
 * **LA REMISE À ZÉRO DES LIMITES DE DÉBIT** (#24173) — le site unique que les deux routes
 * d'administration appellent (`routes/admin/rate-limits.ts`).
 *
 * Les compteurs vivent dans Redis sous DEUX espaces de noms, et rien d'autre n'est touché :
 *
 * - `ratelimit:` — le limiteur maison (`utils/rate-limiter.ts` : `auth:login:ip:…`,
 *   `bring:day:<userId>`, les budgets socket…) et les services d'authentification qui
 *   écrivent leurs clés eux-mêmes (`magic-link`, `password-reset`, `phone-reset`,
 *   `phone-transfer`, `account-from-email`) ;
 * - `fastify-rate-limit-` — `@fastify/rate-limit` (préfixe par défaut de son `RedisStore`,
 *   le dépôt n'en déclare aucun autre), global (`global:<ip>`) ou par route
 *   (`<MÉTHODE><url>-<clé>`).
 *
 * Le parcours est un `SCAN` borné en tours (jamais `KEYS`, qui bloque Redis) ; un parcours
 * interrompu par le plafond le DIT (`truncated`). Les clés sont effacées par `UNLINK`, et le
 * compte rendu ne compte que ce que Redis a réellement effacé, par famille (`auth`, `bring`,
 * `socket`… pour `ratelimit:`, `http` pour `@fastify/rate-limit`).
 *
 * Pour UN utilisateur, une clé le concerne quand elle porte son id, son e-mail, son
 * téléphone ou son nom d'utilisateur ENTRE SÉPARATEURS (`:`, `|`, et `-` à gauche, celui que
 * `@fastify/rate-limit` pose après le chemin d'une route) — jamais comme fragment d'un autre
 * identifiant. Le nom d'utilisateur, qui peut valoir un mot du vocabulaire des clés
 * (`global`, `ip`, `user`), ne compte qu'en DERNIER segment, et jamais face à une clé de
 * connexion, dont le dernier segment est l'empreinte de ce qui a été saisi. Chaque espace de
 * noms a son propre budget de tours. Les clés indexées par adresse
 * ne portent aucun de ces identifiants : elles ne tombent qu'avec une adresse donnée
 * explicitement, ou avec la remise à zéro de toute l'application.
 *
 * Les compteurs d'ESSAIS protègent un compte contre qui devine son mot de passe ou un code
 * (#26844) : ils ne tombent que pour un compte nommé, et jamais pour celui de l'acteur
 * (`own`). La remise à zéro générale les garde aussi (`PROOF_COUNTERS`) ; sur son propre
 * compte, tout ce qui prouve une identité reste, limites de routes HTTP comprises.
 */

export type RateLimitKeyStore = {
  readonly scan: (call: { readonly cursor: string; readonly pattern: string; readonly count: number }) => Promise<{ readonly cursor: string; readonly keys: readonly string[] }>;
  readonly unlink: (keys: readonly string[]) => Promise<number>;
};

export type RateLimitSubject = {
  readonly userId: string;
  readonly email?: string | null;
  readonly phoneNumber?: string | null;
  readonly username?: string | null;
  readonly ip?: string | null;
};

export type RateLimitResetScope = { readonly kind: 'all' } | { readonly kind: 'user'; readonly subject: RateLimitSubject; readonly own?: boolean };

export type RateLimitResetReport = {
  readonly deleted: number;
  readonly families: Readonly<Record<string, number>>;
  readonly truncated: boolean;
};

type Namespace = { readonly prefix: string; readonly familyOf: (rest: string) => string };

export const RATE_LIMIT_NAMESPACES: readonly Namespace[] = [
  { prefix: 'ratelimit:', familyOf: (rest) => rest.split(':')[0] || 'autre' },
  { prefix: 'fastify-rate-limit-', familyOf: () => 'http' },
];

const PROOF_COUNTERS = [
  'auth:password-confirm:',
  'auth:2fa-',
  'auth:phone-reset-code:',
  'auth:phone-reset-identity:',
  'auth:phone-transfer-code:',
  'auth:reset-verify:',
  'auth:verify-email:',
] as const;

const IDENTITY_FAMILIES: ReadonlySet<string> = new Set(['auth', 'magic-link', 'password-reset', 'phone-reset', 'phone-transfer', 'account-from-email', 'http']);

export const RATE_LIMIT_SCAN_COUNT = 500;
export const RATE_LIMIT_MAX_ROUNDS = 2_000;

const LEFT_BOUNDARIES = new Set([':', '|', '-']);
const RIGHT_BOUNDARIES = new Set([':', '|']);

function occursBetweenSeparators(key: string, needle: string, { lastOnly }: { readonly lastOnly: boolean }): boolean {
  if (needle === '') return false;
  let from = 0;
  for (;;) {
    const at = key.indexOf(needle, from);
    if (at < 0) return false;
    const end = at + needle.length;
    const leftOk = at === 0 || LEFT_BOUNDARIES.has(key[at - 1] ?? '');
    const rightOk = end === key.length || (!lastOnly && RIGHT_BOUNDARIES.has(key[end] ?? ''));
    if (leftOk && rightOk) return true;
    from = at + 1;
  }
}

const present = (value: string | null | undefined): value is string => typeof value === 'string' && value.trim() !== '';

/** La clé (sans son espace de noms) porte-t-elle un identifiant de ce sujet ? */
const LOGIN_KEY = 'auth:login:';

export function keyConcernsSubject(key: string, subject: RateLimitSubject): boolean {
  const distinctive = [subject.userId, subject.phoneNumber, subject.ip].filter(present);
  if (distinctive.some((needle) => occursBetweenSeparators(key, needle, { lastOnly: false }))) return true;
  if (present(subject.email) && occursBetweenSeparators(key.toLowerCase(), subject.email.toLowerCase(), { lastOnly: false })) return true;
  return present(subject.username) && !key.startsWith(LOGIN_KEY) && occursBetweenSeparators(key, subject.username, { lastOnly: true });
}

export async function resetRateLimits({
  store,
  scope,
  maxRounds = RATE_LIMIT_MAX_ROUNDS,
}: {
  readonly store: RateLimitKeyStore;
  readonly scope: RateLimitResetScope;
  readonly maxRounds?: number;
}): Promise<RateLimitResetReport> {
  const families: Record<string, number> = {};
  let deleted = 0;
  let truncated = false;

  const selected = (rest: string, family: string): boolean => {
    if (scope.kind === 'all') return !PROOF_COUNTERS.some((counter) => rest.startsWith(counter));
    return keyConcernsSubject(rest, scope.subject) && !(scope.own && IDENTITY_FAMILIES.has(family));
  };

  for (const namespace of RATE_LIMIT_NAMESPACES) {
    let cursor = '0';
    let rounds = 0;
    do {
      if (rounds >= maxRounds) {
        truncated = true;
        break;
      }
      rounds += 1;
      const page = await store.scan({ cursor, pattern: `${namespace.prefix}*`, count: RATE_LIMIT_SCAN_COUNT });
      cursor = page.cursor;
      const byFamily = new Map<string, string[]>();
      for (const key of page.keys) {
        if (!key.startsWith(namespace.prefix)) continue;
        const rest = key.slice(namespace.prefix.length);
        const family = namespace.familyOf(rest);
        if (!selected(rest, family)) continue;
        byFamily.set(family, [...(byFamily.get(family) ?? []), key]);
      }
      for (const [family, keys] of byFamily) {
        const removed = await store.unlink(keys);
        if (removed > 0) {
          families[family] = (families[family] ?? 0) + removed;
          deleted += removed;
        }
      }
    } while (cursor !== '0');
  }

  return { deleted, families, truncated };
}
