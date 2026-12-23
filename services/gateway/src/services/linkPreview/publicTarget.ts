import { BlockList, isIP } from 'node:net';

export const MAX_TARGET_URL_LENGTH = 2048;

const RESERVED_IPV4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const RESERVED_IPV6_WITHIN_GLOBAL_UNICAST: readonly (readonly [string, number])[] = [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['2620:4f:8000::', 48],
  ['3ffe::', 16],
  ['3fff::', 20],
];

const blockListOf = (subnets: readonly (readonly [string, number])[], family: 'ipv4' | 'ipv6'): BlockList => {
  const list = new BlockList();
  subnets.forEach(([network, prefix]) => list.addSubnet(network, prefix, family));
  return list;
};

const reservedIpv4 = blockListOf(RESERVED_IPV4, 'ipv4');
const reservedIpv6 = blockListOf(RESERVED_IPV6_WITHIN_GLOBAL_UNICAST, 'ipv6');
const globalUnicastIpv6 = blockListOf([['2000::', 3]], 'ipv6');

/**
 * IPv4 : tout sauf les plages réservées. IPv6 : l'inverse, rien hors de
 * l'unicast global `2000::/3`. Boucle locale, `::`, IPv4 mappée ou compatible,
 * NAT64, ULA, lien-local et multicast vivent tous hors de ce préfixe, donc une
 * plage que personne n'a énumérée reste refusée.
 */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !reservedIpv4.check(address, 'ipv4');
  if (family !== 6 || address.includes('%')) return false;
  return globalUnicastIpv6.check(address, 'ipv6') && !reservedIpv6.check(address, 'ipv6');
}

const INTERNAL_SUFFIXES = [
  'localhost',
  'local',
  'localdomain',
  'internal',
  'intranet',
  'private',
  'corp',
  'home',
  'lan',
  'home.arpa',
  'onion',
  'test',
  'invalid',
];

const isInternalName = (host: string): boolean =>
  !host.includes('.') || INTERNAL_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));

export const hostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();

const parseUrl = (raw: string, base?: string): URL | null => {
  try {
    return new URL(raw, base);
  } catch {
    return null;
  }
};

/** Une adresse web bien formée, sans juger encore de l'hôte : ce que la route distingue par un 400. */
export function webUrlOf(raw: string, base?: string): URL | null {
  if (raw.length > MAX_TARGET_URL_LENGTH) return null;
  const url = parseUrl(raw, base);
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.href.length > MAX_TARGET_URL_LENGTH) return null;
  url.hash = '';
  return url;
}

/**
 * Ce que l'adresse SEULE permet de refuser, avant toute résolution. `URL` a déjà
 * ramené une IPv4 décimale, octale ou hexadécimale à sa forme pointée.
 */
export function isAllowedTarget(url: URL): boolean {
  if (url.username !== '' || url.password !== '') return false;
  if (url.port !== '' && url.port !== '80' && url.port !== '443') return false;
  const host = hostOf(url);
  if (isIP(host) !== 0) return isPublicAddress(host);
  return host !== '' && !isInternalName(host);
}
