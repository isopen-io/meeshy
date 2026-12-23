import { Resolver } from 'node:dns/promises';

export type ResolvedAddress = { readonly address: string; readonly family: 4 | 6 };

export type HostResolver = (hostname: string, signal: AbortSignal) => Promise<readonly ResolvedAddress[]>;

const DNS_TIMEOUT_MS = 2_000;

/**
 * c-ares plutôt que `dns.lookup` : ce dernier occupe un fil du pool libuv, que
 * des noms au serveur DNS muet épuiseraient pour toute la passerelle.
 */
export const resolvePublicDns: HostResolver = async (hostname, signal) => {
  signal.throwIfAborted();
  const resolver = new Resolver({ timeout: DNS_TIMEOUT_MS, tries: 2 });
  const cancel = () => resolver.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const [v4, v6] = await Promise.allSettled([resolver.resolve4(hostname), resolver.resolve6(hostname)]);
    return [
      ...(v4.status === 'fulfilled' ? v4.value.map((address) => ({ address, family: 4 as const })) : []),
      ...(v6.status === 'fulfilled' ? v6.value.map((address) => ({ address, family: 6 as const })) : []),
    ];
  } finally {
    signal.removeEventListener('abort', cancel);
  }
};
