/**
 * LE REGISTRE OFFICIEL DU DOMAINE `sticker` (#23143, #23144) — une entrée de
 * registre suit la loi de toutes les autres, et ne prend jamais un slug
 * réservé de son domaine : ni un segment d'adresse de l'API des packs, ni,
 * pour les stickers, un nom que prend la RÉFÉRENCE d'un sticker (`user`,
 * `emoji`, `klipy`) — sans quoi `stickerRefIdentity` confondrait un item de
 * pack avec un sticker de bibliothèque, un emoji ou un GIF.
 *
 * Le slug d'un intégré (`mee`) n'est réservé qu'aux TIERS : le registre, lui,
 * le porte.
 */
import { describe, expect, it } from 'vitest';
import { STICKER_REFERENCE_PACK_SLUGS, PACK_ROUTE_SEGMENTS } from '../content-pack';
import { parsePackIndex, parseStickerPackRetained } from '../content-pack-index';

const sha = (prefix: string): string => prefix.padEnd(64, '0');
const asset = (prefix: string, ext = 'webp') => ({ src: `${prefix}.${ext}`, bytes: 1200, sha256: sha(prefix) });

const stickerEntry = (over: Record<string, unknown> = {}) => ({
  slug: 'meeshy-fait-main',
  domain: 'sticker',
  origin: 'official',
  version: 1,
  order: 0,
  installedByDefault: true,
  removable: true,
  hidden: false,
  contractSchema: 1,
  cover: asset('a1b2c3d4e5f60718'),
  preview: null,
  contract: asset('c1b2c3d4e5f60718', 'json'),
  strings: {},
  downloadBytes: { story: 1_800_000, square: null },
  names: { fr: { name: 'Fait main', description: 'Les stickers dessinés à la main.' } },
  ...over,
});

describe('le registre des packs de stickers officiels — les slugs réservés', () => {
  it('une entrée de stickers se lit comme celle de tout domaine', () => {
    const { entries, rejected } = parsePackIndex([stickerEntry(), stickerEntry({ slug: 'mee', origin: 'builtin', removable: false })]);
    expect(entries.map((entry) => `${entry.domain}/${entry.slug}@${entry.version}`)).toEqual(['sticker/meeshy-fait-main@1', 'sticker/mee@1']);
    expect(rejected).toBe(0);
  });

  it.each(STICKER_REFERENCE_PACK_SLUGS.map((slug) => [slug]))('refuse « %s », un nom que prend la référence d’un sticker', (slug) => {
    expect(parsePackIndex([stickerEntry({ slug }), stickerEntry()])).toEqual({ entries: [expect.objectContaining({ slug: 'meeshy-fait-main' })], rejected: 1 });
  });

  it.each(PACK_ROUTE_SEGMENTS.map((slug) => [slug]))('refuse « %s », un segment d’adresse de l’API des packs, dans tout domaine', (slug) => {
    expect(parsePackIndex([stickerEntry({ slug })]).rejected).toBe(1);
    const frame = stickerEntry({ slug, domain: 'wallpaper', origin: 'official' });
    expect(parsePackIndex([frame]).rejected).toBe(1);
  });

  it('un nom de référence n’est réservé qu’aux stickers : un fond peut s’appeler « emoji »', () => {
    expect(parsePackIndex([stickerEntry({ slug: 'emoji', domain: 'wallpaper' })]).entries.map((entry) => entry.slug)).toEqual(['emoji']);
  });
});

/**
 * `sticker-packs/retained.json` : les versions QUITTÉES des packs de stickers
 * officiels que le magasin sert encore, tant qu'un message peut les citer —
 * `{ "<slug>@<version>": <manifeste> }`. Le générateur l'écrit, la passerelle
 * le lit : une seule loi, ici.
 */
describe('les versions retenues des packs de stickers officiels (sticker-packs/retained.json)', () => {
  const manifest = asset('e1b2c3d4e5f60718', 'json');

  it('une clé nomme un pack et une version ; sa valeur, la référence du manifeste de cette version', () => {
    expect(parseStickerPackRetained({ 'coucou@1': manifest, 'coucou@12': manifest, 'mee@3': manifest })).toEqual({
      revisions: [
        { slug: 'coucou', rev: 1, manifest },
        { slug: 'coucou', rev: 12, manifest },
        { slug: 'mee', rev: 3, manifest },
      ],
      rejected: 0,
    });
  });

  it.each([
    ['coucou', 'sans version'],
    ['coucou@0', 'version nulle'],
    ['coucou@01', 'zéro de tête'],
    ['coucou@1e3', 'version écrite en exposant'],
    ['coucou@99999999999999999999', 'version hors des entiers sûrs'],
    ['Coucou@1', 'slug en capitales'],
    ['-coucou@1', 'slug qui commence par un tiret'],
    ['un-slug-bien-trop-long-pour-un-pack@1', 'slug trop long'],
    ['klipy@1', 'slug réservé à la référence d’un sticker'],
    ['installed@1', 'segment d’adresse de l’API des packs'],
    ['sticker/coucou@1', 'clé de la forme des autres domaines'],
  ])('refuse la clé « %s » (%s), seule', (key) => {
    expect(parseStickerPackRetained({ [key]: manifest, 'coucou@1': manifest })).toEqual({ revisions: [{ slug: 'coucou', rev: 1, manifest }], rejected: 1 });
  });

  it.each([
    ['une image', asset('e1b2c3d4e5f60718', 'webp')],
    ['une référence incomplète', { src: manifest.src, bytes: manifest.bytes }],
    ['une empreinte qui ne nomme pas le fichier', { ...manifest, sha256: sha('ffffffffffffffff') }],
    ['une liste de fichiers', [manifest.src]],
    ['rien', null],
  ])('refuse une valeur qui n’est pas la référence d’un manifeste .json : %s', (_label, value) => {
    expect(parseStickerPackRetained({ 'coucou@2': value, 'coucou@1': manifest }).rejected).toBe(1);
  });

  it('une forme autre qu’un objet ne nomme aucune version, et ne se compte pas', () => {
    for (const input of [[], null, undefined, 'coucou@1', 42, [manifest]]) {
      expect(parseStickerPackRetained(input)).toEqual({ revisions: [], rejected: 0 });
    }
  });
});
