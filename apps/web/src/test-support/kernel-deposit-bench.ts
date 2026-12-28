import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { openKernelDepositBox, type KernelDepositBox } from '@/lib/kernel/kernel-deposit-box';
import { createKernelDepositPins, type KernelDepositPins } from '@/lib/kernel/kernel-deposit-pin';
import { createKernelDepositRing } from '@/lib/kernel/kernel-deposit-ring';
import { createKernelDepositService } from '@/lib/kernel/kernel-deposit-service';
import { createKernelDepositor, type KernelDepositor } from '@/lib/kernel/kernel-depositor';
import { createKernelService } from '@/lib/kernel/kernel-service';
import type { KernelTransport } from '@/lib/kernel/kernel-transport';
import { createKernelVault, type KernelVault } from '@/lib/kernel/kernel-vault';
import { opaqueEngine } from '@/lib/kernel/opaque-engine';
import type { SafeStorage } from '@/lib/storage';

import { createFakeKernelGateway, type FakeKernelGatewayOptions } from './fake-kernel-gateway';

let box: Promise<KernelDepositBox> | null = null;

/** Le VRAI module livré, lu sur le disque : un navigateur, lui, le télécharge. */
export const depositBox = (): Promise<KernelDepositBox> => {
  box ??= openKernelDepositBox(new Uint8Array(readFileSync(fileURLToPath(new URL('../lib/kernel/libsignal-hpke/libsignal_hpke_bg.wasm', import.meta.url)))));
  return box;
};

export type KernelBrowser = {
  readonly storage: SafeStorage & { readonly values: Map<string, string> };
  readonly pins: KernelDepositPins;
  /** Un coffre neuf dans CE navigateur : une page rechargée. */
  readonly open: () => KernelVault;
  readonly depositor: KernelDepositor;
};

export const LEA = 'u:lea';

/** Un ou plusieurs navigateurs du même compte devant une passerelle qui sert l'ajout sans code. */
export async function kernelDepositBench(options: Omit<FakeKernelGatewayOptions, 'now'> = { deposits: true }) {
  let clock = Date.parse('2026-12-24T10:00:00Z');
  const now = (): number => clock;
  const gateway = await createFakeKernelGateway({ ...options, now });
  /** `through` : le réseau entre ce navigateur et la passerelle. */
  const browser = (loading: () => Promise<KernelDepositBox> = depositBox, through: (gateway: KernelTransport) => KernelTransport = (transport) => transport): KernelBrowser => {
    const transport = through(gateway.transport);
    const service = createKernelDepositService(transport);
    const values = new Map<string, string>();
    const storage = { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
    const pins = createKernelDepositPins(() => storage);
    return {
      storage,
      pins,
      open: () =>
        createKernelVault({
          service: createKernelService({ transport }),
          opaque: opaqueEngine,
          now,
          deposits: (host) => createKernelDepositRing({ service, box: loading, pins, account: LEA }, host),
        }),
      depositor: createKernelDepositor({ service, box: loading, pins, account: LEA, now }),
    };
  };
  return { gateway, browser, now, advance: (ms: number) => void (clock += ms) };
}

/** Ce que l'ouverture a mis en route à côté d'elle est fini. */
export const settled = async (vault: KernelVault): Promise<void> => {
  for (let pending = vault.deposits?.settling(); pending != null; pending = vault.deposits?.settling()) await pending;
};
