/**
 * L'ÉCHÉANCE D'UN JETON SE LIT DANS LE JETON (#23996).
 *
 * `expiresIn`, servi par `POST /auth/login`, annonce l'horizon de la SESSION
 * (365 jours sous `rememberDevice`) alors que le JWT ne vit que 24 heures :
 * s'y fier ferait présenter un jeton échu pendant des mois. `exp` est la
 * seule échéance que la passerelle applique. La signature n'est pas lue : ce
 * module décide QUAND renouveler, jamais si un jeton est valable.
 *
 * Miroir de `JwtExpiry` (Android) et d'`AuthManager.isTokenExpired` (iOS),
 * à une différence près : une échéance ILLISIBLE n'est pas « due ». Le web
 * tient des jetons d'avant ce lot et des jetons de recette qui ne sont pas des
 * JWT ; les renouveler avant chaque requête doublerait le trafic sans rien
 * apprendre que leur premier 401 ne dise.
 */

/** Renouveler une minute avant l'échéance : la requête qui part à l'instant
 * d'après n'arrive pas avec un jeton que le trajet a laissé échoir. */
export const JWT_RENEWAL_MARGIN_MS = 60_000;

function decodeSegment(segment: string): unknown {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const bytes = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function payloadOf(token: string): object | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = decodeSegment(parts[1] ?? '');
    return typeof payload === 'object' && payload !== null ? payload : null;
  } catch {
    return null;
  }
}

const finiteClaim = (payload: object, name: string): number | null => {
  const value: unknown = Reflect.get(payload, name);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

export function jwtExpiresAtMs(token: string): number | null {
  const payload = payloadOf(token);
  const exp = payload === null ? null : finiteClaim(payload, 'exp');
  return exp === null ? null : exp * 1000;
}

type JwtStamp = { readonly session: string | null; readonly generation: number; readonly issuedAt: number };

function stampOf(token: string): JwtStamp | null {
  const payload = payloadOf(token);
  if (payload === null) return null;
  const sid: unknown = Reflect.get(payload, 'sid');
  const gen = finiteClaim(payload, 'gen');
  return {
    session: typeof sid === 'string' && sid !== '' ? sid : null,
    generation: gen !== null && Number.isInteger(gen) && gen > 0 ? gen : 0,
    issuedAt: finiteClaim(payload, 'iat') ?? 0,
  };
}

export function isJwtSuperseded(token: string, by: string): boolean {
  const older = stampOf(token);
  const newer = stampOf(by);
  if (older === null || newer === null || older.session !== newer.session) return false;
  if (older.generation !== newer.generation) return older.generation < newer.generation;
  return older.issuedAt < newer.issuedAt;
}

export function isJwtDue(token: string, now: number, marginMs: number = JWT_RENEWAL_MARGIN_MS): boolean {
  const expiresAt = jwtExpiresAtMs(token);
  return expiresAt !== null && expiresAt - marginMs <= now;
}
