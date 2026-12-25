import type { Bytes } from './bytes';

/**
 * L'HPKE de libsignal (RFC 9180, mode base, DHKEM X25519 / HKDF-SHA256 / AES-256-GCM), le même `seal` et le même `open` que
 * l'iPhone et Android, compilés par `packages/libsignal-hpke-wasm`. Tout refus lève, sans dire lequel.
 */
export type KernelDepositBox = {
  /** Clé publique sérialisée (`0x05` ‖ X25519, 33 octets) et clé privée (32 octets). */
  readonly generateKeyPair: () => { readonly publicKey: Bytes; readonly privateKey: Bytes };
  readonly publicKeyOf: (privateKey: Bytes) => Bytes;
  readonly seal: (publicKey: Bytes, info: Bytes, aad: Bytes, plain: Bytes) => Bytes;
  readonly open: (privateKey: Bytes, info: Bytes, aad: Bytes, sealed: Bytes) => Bytes;
};

const PRIVATE_KEY_SIZE = 32;

/** `wasm` : le binaire, là où aucun serveur ne le livre (les tests). */
export async function openKernelDepositBox(wasm?: BufferSource): Promise<KernelDepositBox> {
  const engine = await import('./libsignal-hpke/libsignal_hpke.js');
  await engine.default(wasm === undefined ? undefined : { module_or_path: wasm });
  const own = (bytes: Uint8Array): Bytes => new Uint8Array(bytes);
  return {
    generateKeyPair() {
      const pair = engine.generateKeyPair();
      try {
        return { privateKey: own(pair.subarray(0, PRIVATE_KEY_SIZE)), publicKey: own(pair.subarray(PRIVATE_KEY_SIZE)) };
      } finally {
        pair.fill(0);
      }
    },
    publicKeyOf: (privateKey) => own(engine.publicKeyOf(privateKey)),
    seal: (publicKey, info, aad, plain) => own(engine.seal(publicKey, info, aad, plain)),
    open: (privateKey, info, aad, sealed) => own(engine.open(privateKey, info, aad, sealed)),
  };
}

let box: Promise<KernelDepositBox> | null = null;

/** Téléchargé au premier scellement ou à la première preuve, une fois par onglet ; un échec se retente. */
export const loadKernelDepositBox = (): Promise<KernelDepositBox> => {
  box ??= openKernelDepositBox().catch((error: unknown) => {
    box = null;
    throw error;
  });
  return box;
};
