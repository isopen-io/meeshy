/** @jest-environment node */
import { afterEach, describe, expect, it } from '@jest/globals';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { brotliCompressSync, gzipSync } from 'node:zlib';

import { pinnedLookup, pinnedTransport } from '../pinnedTransport';
import { createSafeFetch, type SafeFetchRequest } from '../safeFetch';
import { fakeNetwork, htmlAnswer, PUBLIC, type FakeAnswer } from './fakeNetwork';

const PAGE = 'https://site.example.com/page';

const get = (overrides: Partial<SafeFetchRequest> = {}): SafeFetchRequest => ({
  url: new URL(PAGE),
  accept: 'text/html',
  isAcceptedType: (type) => type === 'text/html',
  maxBytes: 1000,
  overflow: 'refuse',
  signal: AbortSignal.timeout(2000),
  ...overrides,
});

const redirect = (location: string, status = 302): FakeAnswer => ({ status, headers: { location } });

describe('safeFetch — la cible', () => {
  it('rend le corps, l’adresse finale et le type', async () => {
    const network = fakeNetwork({ answers: { [PAGE]: htmlAnswer('bonjour') } });
    const result = await createSafeFetch(network)(get());
    expect(result?.body.toString()).toBe('bonjour');
    expect(result?.url.href).toBe(PAGE);
    expect(network.requests[0].addresses).toEqual([{ address: PUBLIC, family: 4 }]);
  });

  it.each([
    ['privée', ['10.0.0.5']],
    ['métadonnées cloud', ['169.254.169.254']],
    ['une publique ET une privée', [PUBLIC, '10.0.0.5']],
    ['IPv4 publique, IPv6 locale', [PUBLIC, '::1']],
    ['aucune adresse', []],
  ])('un nom qui résout vers %s ne reçoit aucune requête', async (_name, addresses) => {
    const network = fakeNetwork({ answers: { [PAGE]: htmlAnswer('secret') }, dns: { 'site.example.com': addresses } });
    expect(await createSafeFetch(network)(get())).toBeNull();
    expect(network.requests).toHaveLength(0);
  });

  it('juge une adresse littérale sans demander au DNS', async () => {
    const network = fakeNetwork({ answers: {} });
    expect(await createSafeFetch(network)(get({ url: new URL('http://2130706433/') }))).toBeNull();
    expect(network.resolved).toHaveLength(0);
    expect(network.requests).toHaveLength(0);
  });

  it('DNS rebinding : la connexion reçoit les adresses VÉRIFIÉES, une seule résolution par saut', async () => {
    const answers = [[PUBLIC], ['127.0.0.1']];
    let lookups = 0;
    const network = fakeNetwork({ answers: { [PAGE]: htmlAnswer('ok') } });
    const safeFetch = createSafeFetch({
      transport: network.transport,
      resolve: async () => answers[lookups++].map((address) => ({ address, family: 4 as const })),
    });
    expect(await safeFetch(get())).not.toBeNull();
    expect(lookups).toBe(1);
    expect(network.requests[0].addresses).toEqual([{ address: PUBLIC, family: 4 }]);
    expect(await safeFetch(get())).toBeNull();
    expect(network.requests).toHaveLength(1);
  });

  it('n’envoie que ses propres en-têtes : ni cookie, ni Referer, ni adresse du lecteur', async () => {
    const network = fakeNetwork({ answers: { [PAGE]: htmlAnswer('ok') } });
    await createSafeFetch(network)(get());
    expect(Object.keys(network.requests[0].headers).sort()).toEqual(['accept', 'accept-encoding', 'user-agent']);
    expect(network.requests[0].headers['user-agent']).not.toMatch(/meeshy|http|@/i);
  });
});

describe('safeFetch — les redirections', () => {
  const HOP = (n: number) => `https://site.example.com/${n}`;

  it('en suit trois, pas quatre', async () => {
    const chain = { [PAGE]: redirect(HOP(1)), [HOP(1)]: redirect(HOP(2), 301), [HOP(2)]: redirect('/3', 307), [HOP(3)]: htmlAnswer('fin') };
    expect((await createSafeFetch(fakeNetwork({ answers: chain }))(get()))?.url.href).toBe(HOP(3));
    const longer = fakeNetwork({ answers: { ...chain, [HOP(3)]: redirect(HOP(4)), [HOP(4)]: htmlAnswer('trop loin') } });
    expect(await createSafeFetch(longer)(get())).toBeNull();
    expect(longer.requests).toHaveLength(4);
  });

  it.each([
    'http://169.254.169.254/latest/meta-data/', 'https://10.0.0.1/', 'https://rebind.example.com/', 'https://localhost/', 'https://site.example.com:6379/',
    'https://user:pass@site.example.com/', 'file:///etc/passwd', 'http://site.example.com/en-clair', '//[::1]/', 'http://', '',
  ])('refuse une redirection vers « %s »', async (location) => {
    const network = fakeNetwork({ answers: { [PAGE]: redirect(location) }, dns: { 'rebind.example.com': ['192.168.0.1'] } });
    expect(await createSafeFetch(network)(get())).toBeNull();
    expect(network.requests).toHaveLength(1);
  });

  it('admet http → https', async () => {
    const network = fakeNetwork({ answers: { 'http://site.example.com/': redirect(PAGE), [PAGE]: htmlAnswer('ok') } });
    expect(await createSafeFetch(network)(get({ url: new URL('http://site.example.com/') }))).not.toBeNull();
  });
});

describe('safeFetch — le corps', () => {
  const fetchBody = (answer: FakeAnswer, overrides: Partial<SafeFetchRequest> = {}) =>
    createSafeFetch(fakeNetwork({ answers: { [PAGE]: answer } }))(get(overrides));

  it.each([404, 403, 500, 204, 206])('refuse un statut %i', async (status) => {
    expect(await fetchBody({ ...htmlAnswer('x'), status })).toBeNull();
  });

  it('refuse un type non demandé, et un type absent', async () => {
    expect(await fetchBody({ headers: { 'content-type': 'application/json' }, body: '{}' })).toBeNull();
    expect(await fetchBody({ body: '<title>x</title>' })).toBeNull();
  });

  it('refuse ce qui dépasse la borne, annoncé ou non', async () => {
    expect(await fetchBody(htmlAnswer('court', { 'content-length': '1001' }))).toBeNull();
    expect(await fetchBody(htmlAnswer('x'.repeat(1001)))).toBeNull();
    expect((await fetchBody(htmlAnswer('x'.repeat(1000))))?.body).toHaveLength(1000);
  });

  it('un flux sans fin est coupé à la borne, puis fermé', async () => {
    let produced = 0;
    const endless = new Readable({
      read() {
        produced += 100;
        this.push(Buffer.alloc(100, 'x'));
      },
    });
    const result = await fetchBody({ ...htmlAnswer(''), body: endless }, { overflow: 'truncate' });
    expect(result?.body).toHaveLength(1000);
    expect(endless.destroyed).toBe(true);
    expect(produced).toBeLessThan(200_000);
  });

  it('s’arrête au marqueur, même coupé entre deux blocs', async () => {
    const body = Readable.from([Buffer.from('<head>a</HE'), Buffer.from('AD>'), Buffer.from('jamais lu')]);
    const result = await fetchBody({ ...htmlAnswer(''), body }, { stopAfter: '</head' });
    expect(result?.body.toString()).toBe('<head>a</HEAD>');
  });

  it.each([['gzip', gzipSync], ['br', brotliCompressSync]] as const)('déplie %s', async (encoding, compress) => {
    const result = await fetchBody({ headers: { 'content-type': 'text/html', 'content-encoding': encoding }, body: compress(Buffer.from('bonjour')) });
    expect(result?.body.toString()).toBe('bonjour');
  });

  it.each([['gzip', gzipSync], ['br', brotliCompressSync]] as const)('une bombe %s est comptée DÉPLIÉE', async (encoding, compress) => {
    const bomb = compress(Buffer.alloc(50 * 1024 * 1024));
    const headers = { 'content-type': 'text/html', 'content-encoding': encoding };
    expect(await fetchBody({ headers, body: bomb }, { maxBytes: 100_000 })).toBeNull();
    expect((await fetchBody({ headers, body: bomb }, { maxBytes: 100_000, overflow: 'truncate' }))?.body).toHaveLength(100_000);
  });

  it.each(['gzip, gzip', 'zstd', 'inconnu'])('refuse l’encodage « %s »', async (encoding) => {
    expect(await fetchBody(htmlAnswer('x', { 'content-encoding': encoding }))).toBeNull();
  });

  it('un corps compressé illisible rend null', async () => {
    expect(await fetchBody(htmlAnswer('pas du gzip', { 'content-encoding': 'gzip' }))).toBeNull();
  });
});

describe('safeFetch — le délai', () => {
  const startedAt = () => Date.now();

  it.each([
    ['le DNS', { answers: {}, dns: { 'site.example.com': 'hang' as const } }],
    ['la connexion', { answers: { [PAGE]: 'hang' as const } }],
    ['le corps', { answers: { [PAGE]: { ...htmlAnswer(''), body: new Readable({ read: () => undefined }) } } }],
  ])('se tait quand %s ne répond pas', async (_name, network) => {
    const start = startedAt();
    expect(await createSafeFetch(fakeNetwork(network))(get({ signal: AbortSignal.timeout(80) }))).toBeNull();
    expect(Date.now() - start).toBeLessThan(1500);
  });
});

describe('pinnedTransport — une vraie connexion', () => {
  const servers: Server[] = [];
  afterEach(() => Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done)))));

  const listen = async (): Promise<{ readonly port: number; readonly seen: IncomingHttpHeaders[] }> => {
    const seen: IncomingHttpHeaders[] = [];
    const server = createServer((request, response) => {
      seen.push(request.headers);
      response.writeHead(302, { location: '/ailleurs', 'content-type': 'text/html' });
      response.end('atteint');
    });
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return { port: (server.address() as AddressInfo).port, seen };
  };

  it('joint l’adresse remise sans rien résoudre, garde l’hôte demandé, ne suit pas la redirection', async () => {
    const { port, seen } = await listen();
    const response = await pinnedTransport({
      url: new URL(`http://nom-qui-ne-resout-pas.example.com:${port}/`),
      addresses: [{ address: '127.0.0.1', family: 4 }],
      headers: { accept: 'text/html' },
      signal: AbortSignal.timeout(2000),
    });
    expect(response.status).toBe(302);
    expect(response.header('location')).toBe('/ailleurs');
    await response.body.resume();
    await response.close();
    expect(seen).toHaveLength(1);
    expect(seen[0].host).toBe(`nom-qui-ne-resout-pas.example.com:${port}`);
    expect(Object.keys(seen[0]).sort()).toEqual(['accept', 'connection', 'host']);
  });

  it('sans adresse vérifiée, ne se connecte pas', () => {
    const results: unknown[] = [];
    pinnedLookup([])('x.example.com', {}, (error) => results.push(error));
    expect(results[0]).toBeInstanceOf(Error);
  });
});
