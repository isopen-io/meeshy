/** Les octets du Kernel, adossés à un `ArrayBuffer` : c'est ce que WebCrypto et `Blob` acceptent. */
export type Bytes = Uint8Array<ArrayBuffer>;

const CHUNK = 0x8000;

const binaryOf = (bytes: Uint8Array): string => {
  let binary = '';
  for (let at = 0; at < bytes.length; at += CHUNK) binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  return binary;
};

export const bytesOf = (view: ArrayLike<number>): Bytes => new Uint8Array(view);

export const utf8 = (text: string): Bytes => bytesOf(new TextEncoder().encode(text));

export const encodeBase64 = (bytes: Uint8Array): string => btoa(binaryOf(bytes));

export const encodeBase64Url = (bytes: Uint8Array): string =>
  encodeBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

const decode = (base64: string): Bytes | null => {
  try {
    return bytesOf(Array.from(atob(base64), (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
};

export const decodeBase64 = (text: string): Bytes | null => decode(text);

/** `null` pour tout caractère hors de l'alphabet base64url, bourrage compris. */
export const decodeBase64Url = (text: string): Bytes | null =>
  /^[A-Za-z0-9_-]*$/.test(text) && text.length % 4 !== 1 ? decode(text.replaceAll('-', '+').replaceAll('_', '/')) : null;

/** Sans sortie anticipée : la durée ne dit pas où deux clés diffèrent. */
export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.reduce((diff, byte, at) => diff | (byte ^ (b[at] ?? 0)), 0) === 0;

export const concatBytes = (...chunks: readonly Uint8Array[]): Bytes => {
  const out = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
  chunks.reduce((at, chunk) => {
    out.set(chunk, at);
    return at + chunk.length;
  }, 0);
  return out;
};

/** Efface des clés après leur usage. Le ramasse-miettes peut en avoir gardé une copie : rien de mieux n'existe dans un navigateur. */
export const wipe = (...secrets: readonly (Uint8Array | null | undefined)[]): void => secrets.forEach((secret) => secret?.fill(0));
