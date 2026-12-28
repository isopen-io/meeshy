import { bytesOf } from '@/lib/kernel/bytes';
import type { KernelAlertPositionSource } from '@/lib/kernel/kernel-alert-position';
import { kernelIncoming, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import type { KernelOpaque } from '@/lib/kernel/kernel-opaque';
import { createKernelService } from '@/lib/kernel/kernel-service';
import { createKernelVault, type KernelVault } from '@/lib/kernel/kernel-vault';
import { opaqueEngine } from '@/lib/kernel/opaque-engine';

import { createFakeKernelGateway, type FakeKernelGateway, type FakeKernelGatewayOptions } from './fake-kernel-gateway';

export const CODE = 'riviere-42-nuit';
export const FOLDER_CODE = 'dossier-77-gris';

export type KernelBench = { readonly gateway: FakeKernelGateway; readonly vault: KernelVault; readonly advance: (ms: number) => void; readonly now: () => number; readonly another: () => KernelVault };

/** Un coffre réel (OPAQUE et AES compris) devant une passerelle en mémoire ; `another` est un second appareil du compte. */
export async function kernelBench(options: Omit<FakeKernelGatewayOptions, 'now'> & { readonly opaque?: KernelOpaque; readonly position?: KernelAlertPositionSource; readonly wait?: (ms: number) => Promise<void> } = {}): Promise<KernelBench> {
  let clock = Date.parse('2026-12-24T10:00:00Z');
  const now = (): number => clock;
  const gateway = await createFakeKernelGateway({ ...options, now });
  const another = (): KernelVault => createKernelVault({ service: createKernelService({ transport: gateway.transport, ...(options.wait === undefined ? {} : { wait: options.wait }) }), opaque: options.opaque ?? opaqueEngine, now, ...(options.position === undefined ? {} : { alertPosition: options.position }) });
  return {
    gateway,
    vault: another(),
    another,
    now,
    advance: (ms) => {
      clock += ms;
    },
  };
}

export const SECRET_NAME = 'passeport-de-lea.pdf';
export const SECRET_TEXT = 'numero-de-passeport-18AB72419';

export const secretFile = (overrides: { readonly mimeType?: string; readonly name?: string; readonly text?: string } = {}): KernelIncoming =>
  kernelIncoming({ source: new Blob([overrides.text ?? SECRET_TEXT]), name: overrides.name ?? SECRET_NAME, mimeType: overrides.mimeType ?? 'application/pdf', thumbnail: bytesOf([255, 216, 255, 1, 2, 3]) });

export const settle = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Ce qu'une promesse lève, ou `null` si elle aboutit. */
export const failureOf = (promise: Promise<unknown>): Promise<unknown> => promise.then(() => null, (error: unknown) => error);

/** Attend un fait, jamais une durée : la machine est lente un jour sur six. Borné, et la borne dit ce qui n'est pas venu. */
export async function until(fact: string, holds: () => boolean, withinMs = 5_000): Promise<void> {
  const deadline = Date.now() + withinMs;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error(`jamais vu en ${withinMs} ms : ${fact}`);
    await settle(2);
  }
}
