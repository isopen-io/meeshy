import { finiteJwtClaim, jwtPayloadOf } from './jwt-expiry';

type JwtStamp = { readonly session: string | null; readonly generation: number; readonly issuedAt: number };

function stampOf(token: string): JwtStamp | null {
  const payload = jwtPayloadOf(token);
  if (payload === null) return null;
  const sid: unknown = Reflect.get(payload, 'sid');
  const gen = finiteJwtClaim(payload, 'gen');
  return {
    session: typeof sid === 'string' && sid !== '' ? sid : null,
    generation: gen !== null && Number.isInteger(gen) && gen > 0 ? gen : 0,
    issuedAt: finiteJwtClaim(payload, 'iat') ?? 0,
  };
}

export function isJwtSuperseded(token: string, by: string): boolean {
  const older = stampOf(token);
  const newer = stampOf(by);
  if (older === null || newer === null || older.session !== newer.session) return false;
  if (older.generation !== newer.generation) return older.generation < newer.generation;
  return older.issuedAt < newer.issuedAt;
}
