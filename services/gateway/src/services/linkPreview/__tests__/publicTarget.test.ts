import { describe, expect, it } from '@jest/globals';

import { isAllowedTarget, isPublicAddress, webUrlOf } from '../publicTarget';

const allowed = (raw: string): boolean => {
  const url = webUrlOf(raw);
  return url !== null && isAllowedTarget(url);
};

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0', '0.1.2.3', '10.0.0.1', '10.255.255.255', '100.64.0.1', '100.127.255.255', '127.0.0.1', '127.255.0.1',
    '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.1', '192.0.0.170', '192.0.2.1', '192.31.196.1', '192.52.193.1',
    '192.88.99.1', '192.168.1.1', '192.175.48.1', '198.18.0.1', '198.19.255.255', '198.51.100.7', '203.0.113.9', '224.0.0.1',
    '239.255.255.250', '240.0.0.1', '255.255.255.255',
  ])('refuse IPv4 %s', (address) => expect(isPublicAddress(address)).toBe(false));

  it.each([
    ['non spécifiée', '::'], ['boucle locale', '::1'], ['mappée privée', '::ffff:10.0.0.1'], ['mappée publique', '::ffff:8.8.8.8'],
    ['mappée en hexadécimal', '::ffff:7f00:1'], ['compatible', '::127.0.0.1'], ['traduite', '::ffff:0:127.0.0.1'],
    ['NAT64', '64:ff9b::7f00:1'], ['NAT64 locale', '64:ff9b:1::a00:1'], ['6to4', '2002:7f00:1::'], ['Teredo', '2001:0:4136:e378:8000:63bf:3fff:fdd2'],
    ['ORCHID', '2001:20::1'], ['bancs de mesure', '2001:2::1'], ['documentation', '2001:db8::1'], ['documentation (3fff)', '3fff::1'],
    ['ULA fc', 'fc00::1'], ['ULA fd', 'fd00:ec2::254'], ['lien-local', 'fe80::1'], ['lien-local avec zone', 'fe80::1%eth0'],
    ['globale avec zone', '2606:4700::1111%eth0'], ['site-local', 'fec0::1'], ['multicast', 'ff02::1'], ['rejet', '100::1'], ['SRv6', '5f00::1'],
  ])('refuse IPv6 %s', (_name, address) => expect(isPublicAddress(address)).toBe(false));

  it.each(['8.8.8.8', '93.184.216.34', '100.63.255.255', '172.15.0.1', '172.32.0.1', '2606:4700:4700::1111', '2a00:1450:4007::200e'])(
    'admet %s',
    (address) => expect(isPublicAddress(address)).toBe(true),
  );

  it.each(['', 'example.com', '127.1', '999.1.1.1'])('refuse ce qui n’est pas une adresse : « %s »', (value) => expect(isPublicAddress(value)).toBe(false));
});

describe('webUrlOf — la forme', () => {
  it.each(['', 'example.com', '/relative', 'http://', 'http://exa mple.com', 'ftp://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x', 'gopher://example.com'])(
    'refuse « %s »',
    (raw) => expect(webUrlOf(raw)).toBeNull(),
  );

  it('borne la longueur, avant et après encodage', () => {
    expect(webUrlOf(`https://example.com/${'a'.repeat(2028)}`)).not.toBeNull();
    expect(webUrlOf(`https://example.com/${'a'.repeat(2029)}`)).toBeNull();
    expect(webUrlOf(`https://example.com/${'é'.repeat(1000)}`)).toBeNull();
  });

  it('oublie le fragment, qui ne part pas au site', () => {
    expect(webUrlOf('https://example.com/a#secret')?.href).toBe('https://example.com/a');
  });
});

describe('isAllowedTarget — l’hôte', () => {
  it.each([
    'http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0177.0.0.1/', 'http://0x7f000001/', 'http://0x7f.0.0.1/', 'http://017700000001/',
    'http://１２７.0.0.1/', 'http://127。0。0。1/', 'http://0/', 'http://169.254.169.254/latest/meta-data/', 'http://[::1]/', 'http://[::]/',
    'http://[::ffff:127.0.0.1]/', 'http://[::ffff:8.8.8.8]/', 'http://[fd00:ec2::254]/', 'http://[64:ff9b::7f00:1]/', 'http://127.0.0.1./',
    'http://localhost/', 'http://LOCALHOST/', 'http://localhost./', 'http://api.localhost/', 'http://gateway/', 'http://mongodb./', 'http://nas.local/',
    'http://metadata.google.internal/', 'http://db.internal./', 'http://box.lan/', 'http://router.home.arpa/', 'http://x.onion/',
    'https://user@example.com/', 'https://user:pass@example.com/', 'https://:pass@example.com/',
    'http://example.com:22/', 'http://example.com:3000/', 'https://example.com:8443/', 'http://example.com:6379/',
  ])('refuse %s', (raw) => expect(allowed(raw)).toBe(false));

  it.each(['https://example.com/', 'http://example.com:80/', 'http://example.com:443/', 'https://example.com:443/', 'https://8.8.8.8/', 'https://[2606:4700:4700::1111]/', 'https://été.example.com/'])(
    'admet %s',
    (raw) => expect(allowed(raw)).toBe(true),
  );
});
