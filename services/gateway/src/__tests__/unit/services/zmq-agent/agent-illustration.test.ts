/**
 * L'image qui accompagne un sujet lancé par l'agent (#6192). Elle se lit par le lecteur de l'aperçu des liens
 * (#26090) : adresse publique à chaque saut, connexion épinglée, lecture bornée. Tout échec rend null, et le message
 * part en texte. La garde d'adresses elle-même se prouve dans `linkPreview/__tests__/safeFetch.test.ts`.
 *
 * @jest-environment node
 */
import { gzipSync } from 'node:zlib';
import { Readable } from 'node:stream';
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockWarnings: unknown[][] = [];
jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: (...args: unknown[]) => mockWarnings.push(args), error: jest.fn(), debug: jest.fn() }),
  },
}));

import { resolveAgentIllustration } from '../../../../services/zmq-agent/agent-illustration';
import { createSafeFetch } from '../../../../services/linkPreview/safeFetch';
import { fakeNetwork, htmlAnswer, type FakeAnswer } from '../../../../services/linkPreview/__tests__/fakeNetwork';

const MEGABYTE = 1024 * 1024;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const ARTICLE = 'https://www.camerounweb.com/faits-divers/bonaberi';
const IMAGE = 'https://cdn.camerounweb.com/photos/bonaberi.jpg';

const imageAnswer = (body: Buffer | Readable = JPEG, headers: Record<string, string> = {}): FakeAnswer => ({
  headers: { 'content-type': 'image/jpeg', ...headers },
  body,
});
const article = (image: string) => htmlAnswer(`<html><head><meta property="og:image" content="${image}"></head></html>`);

const illustrationWith = async (
  answers: Parameters<typeof fakeNetwork>[0]['answers'],
  { sourceUrl = ARTICLE, dns = {} }: { readonly sourceUrl?: string; readonly dns?: Record<string, readonly string[]> } = {},
) => {
  const network = fakeNetwork({ answers, dns });
  const illustration = await resolveAgentIllustration({ sourceUrl, safeFetch: createSafeFetch(network) });
  return { illustration, requested: network.requests.map(({ url }) => url.href) };
};

beforeEach(() => { mockWarnings.length = 0; });

describe('resolveAgentIllustration', () => {
  it('lit l’article, suit son og:image et rend les octets de l’image', async () => {
    const { illustration, requested } = await illustrationWith({ [ARTICLE]: article(IMAGE), [IMAGE]: imageAnswer() });
    expect(illustration).toEqual({ buffer: JPEG, mimeType: 'image/jpeg', filename: 'bonaberi.jpg', sourceUrl: ARTICLE, imageUrl: IMAGE });
    expect(requested).toEqual([ARTICLE, IMAGE]);
  });

  it('prend l’adresse elle-même quand c’est déjà une image', async () => {
    const { illustration, requested } = await illustrationWith({ [IMAGE]: imageAnswer() }, { sourceUrl: IMAGE });
    expect(illustration?.buffer).toEqual(JPEG);
    expect(requested).toEqual([IMAGE]);
  });

  it('suit une og:image relative, et une og:image annoncée en http par une page https', async () => {
    const relative = 'https://www.camerounweb.com/photos/une.jpg';
    expect((await illustrationWith({ [ARTICLE]: article('/photos/une.jpg'), [relative]: imageAnswer() })).illustration?.imageUrl).toBe(relative);
    expect((await illustrationWith({ [ARTICLE]: article(IMAGE.replace('https', 'http')), [IMAGE]: imageAnswer() })).illustration?.imageUrl).toBe(IMAGE);
  });

  it('nomme le fichier d’après l’adresse de l’image et son type', async () => {
    const png = 'https://cdn.example.com/photos/une-du-jour';
    const { illustration } = await illustrationWith({ [ARTICLE]: article(png), [png]: imageAnswer(JPEG, { 'content-type': 'image/png' }) });
    expect(illustration?.filename).toBe('une-du-jour.png');
  });

  it.each([
    ['une boucle IPv4 écrite en IPv6', 'http://[::ffff:127.0.0.1]/a.jpg'],
    ['une adresse interne traduite par NAT64', 'http://[64:ff9b::7f00:1]/a.jpg'],
    ['une plage réservée', 'http://198.18.0.1/a.jpg'],
    ['l’adresse de service de l’hébergeur', 'http://169.254.169.254/'],
    ['un autre protocole que http', 'file:///etc/passwd'],
    ['une adresse illisible', 'pas une adresse'],
  ])('ne demande jamais %s', async (_, sourceUrl) => {
    expect(await illustrationWith({}, { sourceUrl })).toEqual({ illustration: null, requested: [] });
  });

  it('ne suit ni une og:image ni une redirection vers un hôte interne', async () => {
    const dns = { 'intranet.example.com': ['10.0.0.5'] };
    const inner = 'https://intranet.example.com/a.jpg';
    expect(await illustrationWith({ [ARTICLE]: article(inner) }, { dns })).toEqual({ illustration: null, requested: [ARTICLE] });
    expect(await illustrationWith({ [ARTICLE]: { status: 302, headers: { location: inner } } }, { dns })).toEqual({ illustration: null, requested: [ARTICLE] });
  });

  it.each([
    ['réellement trop lourde', imageAnswer(Buffer.alloc(5 * MEGABYTE + 1, 1))],
    ['d’un type non accepté', imageAnswer(JPEG, { 'content-type': 'image/svg+xml' })],
    ['vide', imageAnswer(Buffer.alloc(0))],
    ['en erreur', { status: 503 }],
  ] as const)('refuse une image %s', async (_, answer) => {
    expect((await illustrationWith({ [ARTICLE]: article(IMAGE), [IMAGE]: answer })).illustration).toBeNull();
    expect((await illustrationWith({ [IMAGE]: answer }, { sourceUrl: IMAGE })).illustration).toBeNull();
  });

  it('n’ouvre pas une image d’article annoncée trop lourde', async () => {
    const heavy = imageAnswer(JPEG, { 'content-length': String(6 * MEGABYTE) });
    expect((await illustrationWith({ [ARTICLE]: article(IMAGE), [IMAGE]: heavy })).illustration).toBeNull();
  });

  it('cesse d’ouvrir une image compressée dès que la limite est passée', async () => {
    let read = 0;
    const packed = gzipSync(Buffer.alloc(200 * MEGABYTE));
    const body = Readable.from((function* chunks() {
      for (let at = 0; at < packed.length; at += 1024) { read = at; yield packed.subarray(at, at + 1024); }
    })());
    const { illustration } = await illustrationWith({ [IMAGE]: imageAnswer(body, { 'content-encoding': 'gzip' }) }, { sourceUrl: IMAGE });
    expect(illustration).toBeNull();
    expect(read).toBeLessThan(packed.length / 2);
  });

  it('rend null sans rien écrire de l’adresse quand la page ne donne rien ou que tout échoue', async () => {
    expect((await illustrationWith({ [ARTICLE]: htmlAnswer('<head></head>') })).illustration).toBeNull();
    expect((await illustrationWith({})).illustration).toBeNull();
    const badName = 'https://cdn.example.com/%E0%A4%A.jpg';
    expect((await illustrationWith({ [badName]: imageAnswer() }, { sourceUrl: badName })).illustration).toBeNull();
    expect(mockWarnings).toHaveLength(1);
    expect(JSON.stringify(mockWarnings)).not.toContain('cdn.example.com');
  });
});
