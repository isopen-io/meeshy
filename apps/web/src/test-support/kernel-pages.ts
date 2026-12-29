import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import { createKernelService } from '@/lib/kernel/kernel-service';
import type { KernelTransport } from '@/lib/kernel/kernel-transport';
import { createKernelVault, type KernelVault } from '@/lib/kernel/kernel-vault';
import { opaqueEngine } from '@/lib/kernel/opaque-engine';

import type { FakeKernelGateway } from './fake-kernel-gateway';
import { CODE } from './kernel-bench';

const NOW = Date.parse('2026-12-24T10:00:00Z');

/** Une passerelle qui sert les dossiers page par page ; `broken` : la page qui ne vient pas. */
export const paged = (gateway: FakeKernelGateway, size: number, broken?: number): KernelTransport => async (request) => {
  const reply = await gateway.transport(request);
  const url = new URL(request.path, 'https://kernel.test');
  if (request.method !== 'GET' || url.pathname !== meEndpoints.kernelItems || reply.status !== 200) return reply;
  const page = Number(url.searchParams.get('cursor') ?? 0);
  if (page === broken) return gateway.refuse(500, 'INTERNAL_ERROR');
  const { data } = JSON.parse(new TextDecoder().decode(reply.body)) as { readonly data: readonly unknown[] };
  const hasMore = (page + 1) * size < data.length;
  const body = { success: true, data: data.slice(page * size, (page + 1) * size), pagination: { nextCursor: hasMore ? String(page + 1) : null, hasMore } };
  return { status: 200, body: new TextEncoder().encode(JSON.stringify(body)) };
};

/** Un appareil de plus, entré avec le code, qui parle par `transport`. */
export async function reader(transport: KernelTransport, now: () => number = () => NOW): Promise<KernelVault> {
  const vault = createKernelVault({ service: createKernelService({ transport }), opaque: opaqueEngine, now });
  const opening = await vault.unlock(CODE);
  if (opening.kind !== 'opened') throw new Error(`le Kernel ne s’ouvre pas : ${opening.kind}`);
  return vault;
}
