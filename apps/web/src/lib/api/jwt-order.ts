function payloadOf(token: string): object | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = (parts[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')), (character) => character.charCodeAt(0));
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof payload === 'object' && payload !== null ? payload : null;
  } catch {
    return null;
  }
}

const finiteClaim = (payload: object, name: string): number | null => {
  const value: unknown = Reflect.get(payload, name);
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

export function jwtNamesAccount(token: string, userId: string): boolean {
  const payload = payloadOf(token);
  return payload !== null && userId !== '' && Reflect.get(payload, 'userId') === userId;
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
