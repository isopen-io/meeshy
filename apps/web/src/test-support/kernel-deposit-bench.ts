import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { openKernelDepositBox, type KernelDepositBox } from '@/lib/kernel/kernel-deposit-box';

let box: Promise<KernelDepositBox> | null = null;

/** Le VRAI module livré, lu sur le disque : un navigateur, lui, le télécharge. */
export const depositBox = (): Promise<KernelDepositBox> => {
  box ??= openKernelDepositBox(new Uint8Array(readFileSync(fileURLToPath(new URL('../lib/kernel/libsignal-hpke/libsignal_hpke_bg.wasm', import.meta.url)))));
  return box;
};
