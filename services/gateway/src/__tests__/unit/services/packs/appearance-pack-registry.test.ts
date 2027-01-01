/**
 * Les registres GÉNÉRÉS des packs d'apparence (#10632, § 6) lus par le VRAI
 * `loadPackIndex` : quatre packs de fonds (14 modèles) installés comme la spec
 * le dit, un pack de bannières, un pack de contours dont l'usage est `avatar` ;
 * chaque fichier référencé existe, a la bonne empreinte et est servi ; le pack
 * d'exemple PAYANT n'est lu par aucun registre servi (#26352), et reste le jeu
 * d'essai d'un pack à prix.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadPackIndex } from '../../../../services/packs/PackIndex';
import { appearancePackDetail } from '../../../../services/packs/appearancePackSpec';
import { SAMPLE_WALLPAPER_REGISTRY, loadPackIndexFrom } from '../../../helpers/pack-sample-index';

const GATEWAY = resolve(__dirname, '../../../../..');
const DESIGN = resolve(GATEWAY, '../../packages/shared/design');
const ASSETS = join(GATEWAY, 'assets/packs');

const load = () => loadPackIndex([DESIGN], ASSETS);

/** Les collections Meeshy de #15158 ont leur propre bloc ; les comptes ci-dessous portent sur le catalogue qui les précède. */
const COLLECTIONS = ['meeshy-signature', 'meeshy-vivants', 'meeshy-fonds', 'meeshy-fonds-vivants', 'meeshy-bordures', 'meeshy-bordures-vivantes'];
/** Les packs de Noël et les bannières assorties de #15553 ont aussi leur propre bloc. */
const CHRISTMAS = ['noel-enneige', 'lumieres-de-noel', 'atelier-du-pere-noel'];
const ASSORTED: readonly (readonly [string, string])[] = [
  ['cadres-illustres', 'bannieres-illustrees'],
  ['cadres-asiatiques', 'bannieres-asiatiques'],
  ['cadres-africains', 'bannieres-africaines'],
  ['cadres-celtes', 'bannieres-celtes'],
  ['cadres-nordiques', 'bannieres-nordiques'],
  ['cadres-egyptiens', 'bannieres-egyptiennes'],
  ['cadres-mayas', 'bannieres-mayas'],
  ['cadres-indiens', 'bannieres-indiennes'],
  ['cadres-amerindiens', 'bannieres-amerindiennes'],
  ['cadres-australs', 'bannieres-australes'],
  ['noel-enneige', 'bannieres-noel-enneige'],
  ['lumieres-de-noel', 'bannieres-lumieres-noel'],
  ['atelier-du-pere-noel', 'bannieres-atelier-noel'],
];
const CHRISTMAS_WALLPAPERS = ['fonds-noel', 'fonds-noel-vivants'];
/** Les offres saisonnières de #16270 et #16271, posées APRÈS les collections Meeshy, ont leur propre bloc. */
const SEASONAL_ADDED = [
  'noel-bannieres',
  'noel-contours-fixes',
  'noel-cadres-fixes',
  'nouvel-an-contours',
  'nouvel-an-contours-vifs',
  'nouvel-an-images',
  'nouvel-an-images-vives',
  'nouvel-an-cadres',
  'nouvel-an-cadres-vifs',
  'nouvel-an-fonds',
  'nouvel-an-fonds-vifs',
];
/** Les packs SERVIS sans être embarqués (#26002) ont leur propre bloc. */
const SERVED = ['nous-deux'];
const LATER = [...SERVED, ...COLLECTIONS, ...CHRISTMAS, ...CHRISTMAS_WALLPAPERS, ...ASSORTED.map(([, banner]) => banner), ...SEASONAL_ADDED];
const beforeSeasonal = <T extends { readonly slug: string }>(entries: readonly T[]): readonly T[] => entries.filter((entry) => !SEASONAL_ADDED.includes(entry.slug) && !SERVED.includes(entry.slug));
const beforeCollections = <T extends { readonly slug: string }>(entries: readonly T[]): readonly T[] => entries.filter((entry) => !LATER.includes(entry.slug));

describe('registres d’apparence générés', () => {
  const index = load();

  it('se lisent sans entrée refusée', () => {
    expect(index.rejected).toBe(0);
  });

  it('servent les quatre packs de fonds, « Essentiels » installé par défaut et non retirable', () => {
    const wallpapers = beforeCollections(index.entries('wallpaper'));

    expect(wallpapers.map((pack) => pack.slug)).toEqual(['essentiels', 'heritages', 'nature-et-ciel', 'illustrations', 'animes']);
    expect(wallpapers.map((pack) => [pack.installedByDefault, pack.removable])).toEqual([[true, false], [false, true], [false, true], [false, true], [true, true]]);
    expect(wallpapers.every((pack) => pack.origin === 'builtin' && pack.price === undefined)).toBe(true);
  });

  it('porte 28 modèles de fonds (dont les onze signature d’Essentiels, #24350), 9 bannières, 59 contours et 14 cadres de bannière, clés lues dans les contrats vérifiés', () => {
    const count = (domain: 'wallpaper' | 'banner' | 'avatar-ring' | 'banner-frame') => beforeCollections(index.entries(domain)).reduce((sum, pack) => sum + index.itemKeys(pack).length, 0);

    expect(count('wallpaper')).toBe(28);
    expect(count('banner')).toBe(9);
    expect(count('avatar-ring')).toBe(59);
    expect(count('banner-frame')).toBe(14);
    expect(index.itemKeys(index.entries('wallpaper')[0])).toEqual(['monogramme', 'chevrons', 'aurore', 'maille', 'signature-prisme', 'signature-alphabets', 'signature-facettes', 'signature-bulles', 'signature-voix', 'signature-diffusion', 'signature-trame', 'signature-constellation', 'signature-plume', 'signature-routes', 'signature-aurore']);
  });

  it('deux cadres de bannière sont installés d’office, un fixe et un animé chacun (#11165) : le sélecteur n’est jamais vide', () => {
    const preinstalled = index.entries('banner-frame').filter((pack) => pack.installedByDefault);
    expect(preinstalled.map((pack) => pack.slug)).toEqual(['cadres-haussmannien', 'cadres-ancestral']);
    expect(preinstalled.flatMap((pack) => index.itemKeys(pack))).toEqual(['haussmannien', 'haussmannien-anime', 'ancestral', 'ancestral-anime']);
  });

  it('les contours déclarent l’usage libre sur la seule surface avatar', () => {
    expect(index.entries('avatar-ring')[0].usage).toEqual({ kind: 'free', surfaces: ['avatar'] });
  });

  it('les 28 cadres photo (#10936) : sept styles, un fixe et un animé chacun, en contour d’avatar et en cadre de bannière, à installer et usage annoncé', () => {
    const styles = ['haussmannien', 'arabe', 'grec', 'ancestral', 'technologique', 'rituel', 'celte'];
    const rings = index.entries('avatar-ring').filter((pack) => pack.slug.startsWith('contours-') && pack.slug !== 'contours-essentiels' && pack.slug !== 'contours-animes');
    const frames = beforeCollections(index.entries('banner-frame'));

    expect(rings.map((pack) => pack.slug)).toEqual(styles.map((style) => `contours-${style}`));
    expect(frames.map((pack) => pack.slug)).toEqual(styles.map((style) => `cadres-${style}`));
    styles.forEach((style, at) => {
      expect(index.itemKeys(rings[at]!)).toEqual([style, `${style}-anime`]);
      expect(index.itemKeys(frames[at]!)).toEqual([style, `${style}-anime`]);
    });
    expect(frames.every((pack) => pack.usage?.kind === 'free' && pack.usage.surfaces.join() === 'banner' && pack.removable)).toBe(true);
    expect(rings.every((pack) => pack.usage?.kind === 'free' && pack.usage.surfaces.join() === 'avatar' && !pack.installedByDefault)).toBe(true);
    expect([...rings, ...frames].every((pack) => Object.keys(pack.names).length === 7)).toBe(true);
  });

  it('chaque fichier référencé existe, a l’empreinte déclarée et est servi par le magasin', () => {
    const entries = (['wallpaper', 'banner', 'avatar-ring', 'banner-frame'] as const).flatMap((domain) => index.entries(domain));
    const refs = entries.flatMap((entry) => [entry.cover, entry.contract, ...Object.values(entry.strings)]);

    expect(refs.length).toBeGreaterThan(0);
    refs.forEach((ref) => {
      const path = join(ASSETS, ref.src);
      expect(existsSync(path)).toBe(true);
      expect(createHash('sha256').update(readFileSync(path)).digest('hex')).toBe(ref.sha256);
      expect(index.isServedAsset(ref.src)).toBe(true);
    });
  });

  it('chaque couche Lottie d’un contrat d’apparence est servie par le magasin (#10638) — sans quoi iOS, qui la télécharge, reste à l’image fixe', () => {
    const entries = (['wallpaper', 'banner', 'avatar-ring'] as const).flatMap((domain) => beforeCollections(index.entries(domain)));
    const lottieRefs = entries.flatMap((entry) => {
      const contract = JSON.parse(readFileSync(join(ASSETS, entry.contract.src), 'utf8')) as {
        readonly designs?: readonly { readonly lottie?: { readonly src: string; readonly sha256: string } }[];
        readonly rings?: readonly { readonly lottie?: { readonly src: string; readonly sha256: string } }[];
      };
      return [...(contract.designs ?? []), ...(contract.rings ?? [])].flatMap((item) => (item.lottie ? [item.lottie] : []));
    });

    expect(lottieRefs.map((ref) => ref.src).sort()).toEqual(['039a32b2874b1119.json', '57404ed57c27976e.json', '58b1e40a142e4d6b.json', '5aff839c02a1cfcb.json', '6ba39ccae139a4bb.json', '9eeb258fda7680b6.json', 'b19ebab0f4cfeed8.json', 'b91b4b2e5d828890.json', 'ec52a7f12af8a193.json']);
    lottieRefs.forEach((ref) => {
      const path = join(ASSETS, ref.src);
      expect(createHash('sha256').update(readFileSync(path)).digest('hex')).toBe(ref.sha256);
      expect(index.isServedAsset(ref.src)).toBe(true);
    });
  });

  it('les deux films de chaque cadre illustré (#13960) sont servis par le magasin, et le pack installé d’office porte ses six cadres', () => {
    const pack = index.entries('avatar-ring').find((entry) => entry.slug === 'cadres-illustres');
    expect(pack?.installedByDefault).toBe(true);
    expect(index.itemKeys(pack!)).toEqual(['masque-felin', 'toile-araignee', 'ailes-ange', 'cercle-runique', 'griffes-os', 'ailes-demon']);
    const contract = JSON.parse(readFileSync(join(ASSETS, pack!.contract.src), 'utf8')) as {
      readonly rings: readonly { readonly decor?: { readonly back?: { readonly src: string; readonly sha256: string }; readonly front?: { readonly src: string; readonly sha256: string } } }[];
    };
    const films = contract.rings.flatMap((ring) => [ring.decor?.back, ring.decor?.front]).flatMap((ref) => (ref ? [ref] : []));
    expect(films).toHaveLength(12);
    films.forEach((ref) => {
      expect(createHash('sha256').update(readFileSync(join(ASSETS, ref.src))).digest('hex')).toBe(ref.sha256);
      expect({ src: ref.src, served: index.isServedAsset(ref.src) }).toEqual({ src: ref.src, served: true });
    });
  });

  it('les familles culturelles de cadres illustrés (#13962-#13970) sont installées d’office, trois à quatre cadres chacune, et chaque film est servi à son empreinte', () => {
    const families = index.entries('avatar-ring').filter((entry) => entry.slug.startsWith('cadres-') && entry.slug !== 'cadres-illustres');
    expect(families.map((pack) => pack.slug)).toEqual(['cadres-asiatiques', 'cadres-africains', 'cadres-celtes', 'cadres-nordiques', 'cadres-egyptiens', 'cadres-mayas', 'cadres-indiens', 'cadres-amerindiens', 'cadres-australs']);
    const films = families.flatMap((pack) => {
      expect({ slug: pack.slug, installed: pack.installedByDefault, removable: pack.removable, names: Object.keys(pack.names).length }).toEqual({ slug: pack.slug, installed: true, removable: true, names: 7 });
      const keys = index.itemKeys(pack);
      expect({ slug: pack.slug, frames: keys.length >= 3 && keys.length <= 4 }).toEqual({ slug: pack.slug, frames: true });
      const contract = JSON.parse(readFileSync(join(ASSETS, pack.contract.src), 'utf8')) as {
        readonly rings: readonly { readonly key: string; readonly decor?: { readonly back?: { readonly src: string; readonly sha256: string }; readonly front?: { readonly src: string; readonly sha256: string } } }[];
      };
      contract.rings.forEach((ring) => expect({ key: ring.key, both: ring.decor?.back !== undefined && ring.decor?.front !== undefined }).toEqual({ key: ring.key, both: true }));
      return contract.rings.flatMap((ring) => [ring.decor?.back, ring.decor?.front]).flatMap((ref) => (ref ? [ref] : []));
    });
    expect(films).toHaveLength(60);
    films.forEach((ref) => {
      expect(createHash('sha256').update(readFileSync(join(ASSETS, ref.src))).digest('hex')).toBe(ref.sha256);
      expect({ src: ref.src, served: index.isServedAsset(ref.src) }).toEqual({ src: ref.src, served: true });
    });
  });

  it('les six collections Meeshy (#15158) sont servies, à ajouter depuis la boutique, signées Meeshy, nommées en sept langues, et chaque film est servi à son empreinte', () => {
    const domains = [['avatar-ring', 'meeshy-signature', 'meeshy-vivants'], ['wallpaper', 'meeshy-fonds', 'meeshy-fonds-vivants'], ['banner-frame', 'meeshy-bordures', 'meeshy-bordures-vivantes']] as const;
    const films = domains.flatMap(([domain, ...slugs]) => {
      const served = beforeSeasonal(index.entries(domain)).slice(-2);
      expect(served.map((pack) => pack.slug)).toEqual(slugs);
      return served.flatMap((pack) => {
        expect({ slug: pack.slug, installed: pack.installedByDefault, removable: pack.removable, origin: pack.origin, price: pack.price, names: Object.keys(pack.names).length }).toEqual({ slug: pack.slug, installed: false, removable: true, origin: 'builtin', price: undefined, names: 7 });
        expect(appearancePackDetail(pack, false, true, index.itemKeys(pack).length)).toMatchObject({ author: 'Meeshy', builtin: true, price: null });
        expect(index.itemKeys(pack).length).toBeGreaterThanOrEqual(pack.slug.endsWith('vivants') || pack.slug.endsWith('vivantes') ? (domain === 'avatar-ring' ? 6 : 4) : 6);
        const contract = JSON.parse(readFileSync(join(ASSETS, pack.contract.src), 'utf8')) as {
          readonly [key: string]: readonly { readonly lottie?: { readonly src: string; readonly sha256: string }; readonly decor?: { readonly back?: { readonly src: string; readonly sha256: string }; readonly front?: { readonly src: string; readonly sha256: string } } }[];
        };
        return [...(contract.rings ?? []), ...(contract.designs ?? []), ...(contract.frames ?? [])].flatMap((item) => [item.lottie, item.decor?.back, item.decor?.front]).flatMap((ref) => (ref ? [ref] : []));
      });
    });
    expect(films).toHaveLength(13);
    films.forEach((ref) => {
      expect(createHash('sha256').update(readFileSync(join(ASSETS, ref.src))).digest('hex')).toBe(ref.sha256);
      expect({ src: ref.src, served: index.isServedAsset(ref.src) }).toEqual({ src: ref.src, served: true });
    });
  });

  it('les bannières redessinées (#11165) gardent servis le contrat et la couche d’avant : un client qui les a embarqués les lit encore', () => {
    ['d4f06b1f24165674.json', '8d457c88b17f07a9.json', 'cad11fe66d4fc9ec.json', 'c23615594f604150.webp'].forEach((src) => {
      expect(existsSync(join(ASSETS, src))).toBe(true);
      expect(index.isServedAsset(src)).toBe(true);
    });
  });

  it('les trois packs animés enrichis (#13950) gardent servis leur contrat et leurs noms d’avant : un client qui les a embarqués les lit encore', () => {
    ['05cbde79f9e17a45.json', '9803b7afd2cc715a.json', 'b9b7392e7d283e2a.json', 'e1c17dc55b522cef.json'].forEach((src) => {
      expect(existsSync(join(ASSETS, src))).toBe(true);
      expect(index.isServedAsset(src)).toBe(true);
    });
  });

  it.each([
    ['densifiés', '-avant-26001', 19],
    ['animés rendus plus vivants', '-avant-26033', 7],
  ] as const)('les fonds %s gardent servis contrats, couvertures et films d’avant : un client qui les a embarqués les lit encore', (_label, suffix, count) => {
    const retained = JSON.parse(readFileSync(join(DESIGN, 'packs/retained.json'), 'utf8')) as Record<string, readonly string[]>;
    const before = Object.entries(retained).filter(([key]) => key.endsWith(suffix)).flatMap(([, files]) => files);
    expect(before).toHaveLength(count);
    before.forEach((src) => {
      expect(existsSync(join(ASSETS, src))).toBe(true);
      expect({ src, served: index.isServedAsset(src) }).toEqual({ src, served: true });
    });
  });

  it('les packs animés installés d’office portent chacun trois couches animées (#13950)', () => {
    expect(index.itemKeys(index.entries('wallpaper').find((pack) => pack.slug === 'animes')!)).toEqual(['brume-vivante', 'bulles-legeres', 'pluie-de-petales']);
    expect(index.itemKeys(index.entries('banner').find((pack) => pack.slug === 'bannieres-animees')!)).toEqual(['aurore-vive', 'maree', 'braises']);
    expect(index.itemKeys(index.entries('avatar-ring').find((pack) => pack.slug === 'contours-animes')!)).toEqual(['halo-or', 'prisme-vivant', 'onde']);
  });

  it('le contrat servi de chaque pack de bannières EST le pack du catalogue partagé, dessin pour dessin', () => {
    const source = JSON.parse(readFileSync(join(DESIGN, 'appearance/banners/designs.json'), 'utf8')) as { packs: { slug: string; designs: unknown[] }[] };
    index.entries('banner').forEach((entry) => {
      const contract = JSON.parse(readFileSync(join(ASSETS, entry.contract.src), 'utf8')) as { designs: unknown[] };
      expect(contract.designs).toEqual(source.packs.find((pack) => pack.slug === entry.slug)?.designs);
    });
  });

  it('les sept langues nomment le pack et ses modèles', () => {
    const entry = index.entries('wallpaper')[0];

    expect(Object.keys(entry.names).sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'it', 'pt']);
    const english = JSON.parse(readFileSync(join(ASSETS, entry.strings.en?.src ?? ''), 'utf8')) as Record<string, string>;
    expect(english['monogramme']).toBeTruthy();
  });

  it('« Nous deux » (#26002) est servi sans être embarqué : officiel, gratuit, à ajouter, ses dix-sept fonds nommés en sept langues', () => {
    const pack = index.entries('wallpaper').find((entry) => entry.slug === 'nous-deux');

    expect(pack).toMatchObject({ origin: 'official', installedByDefault: false, removable: true });
    expect(pack?.price).toBeUndefined();
    const keys = index.itemKeys(pack as never);
    expect(keys).toHaveLength(17);
    expect(keys[0]).toBe('nous-deux-lune');
    expect(Object.keys(pack?.names ?? {}).sort()).toEqual(['ar', 'de', 'en', 'es', 'fr', 'it', 'pt']);
    expect(pack?.names.en?.name).toBe('The two of us');
    const english = JSON.parse(readFileSync(join(ASSETS, pack?.strings.en?.src ?? ''), 'utf8')) as Record<string, string>;
    expect(english['nous-deux-aurores']).toBe('Northern lights');
    expect(pack?.downloadBytes.story).toBeGreaterThan(100_000);
  });

  it('le pack d’exemple PAYANT n’est servi par aucun registre du dépôt ; posé à la place du registre des fonds, son prix et ses modèles se lisent', () => {
    const placed = loadPackIndexFrom({ 'appearance/wallpapers/packs.json': SAMPLE_WALLPAPER_REGISTRY }, ASSETS);
    const sample = placed.entries('wallpaper').find((pack) => pack.slug === 'exemple-prestige');

    expect(sample).toMatchObject({ origin: 'official', price: 20, installedByDefault: false, removable: true });
    expect(placed.itemKeys(sample as never)).toEqual(['aurore', 'maille']);
    expect(placed.rejected).toBe(0);

    expect(index.entries('wallpaper').some((pack) => pack.slug === 'exemple-prestige')).toBe(false);
    expect(index.entries('wallpaper').every((pack) => pack.price === undefined)).toBe(true);
    expect([sample?.cover.src, sample?.contract.src].map((src) => index.isServedAsset(src ?? ''))).toEqual([false, false]);
  });

  it('chaque pack de contours illustrés ou de Noël a son pack de cadres de bannière, aux mêmes clés, au même nom, proposé par la boutique (#15553)', () => {
    const rings = index.entries('avatar-ring');
    const frames = index.entries('banner-frame');
    ASSORTED.forEach(([ringSlug, bannerSlug]) => {
      const ring = rings.find((pack) => pack.slug === ringSlug);
      const banner = frames.find((pack) => pack.slug === bannerSlug);
      expect({ bannerSlug, served: banner !== undefined && ring !== undefined }).toEqual({ bannerSlug, served: true });
      expect(index.itemKeys(banner!)).toEqual(index.itemKeys(ring!));
      expect(Object.keys(banner!.names)).toHaveLength(7);
      expect(Object.entries(banner!.names).every(([lang, names]) => names?.name === ring!.names[lang as keyof typeof ring.names]?.name)).toBe(true);
      expect([banner!.installedByDefault, banner!.removable, banner!.usage]).toEqual([false, true, { kind: 'free', surfaces: ['banner'] }]);
    });
    CHRISTMAS.forEach((slug) => {
      const pack = rings.find((entry) => entry.slug === slug);
      expect([pack?.installedByDefault, pack?.removable, pack?.usage]).toEqual([false, true, { kind: 'free', surfaces: ['avatar'] }]);
    });
  });

  it('les fonds de Noël, fixe et animé, sont proposés par la boutique en sept langues, et chaque film animé est servi par le magasin (#15553)', () => {
    const wallpapers = index.entries('wallpaper');
    const packs = CHRISTMAS_WALLPAPERS.map((slug) => wallpapers.find((entry) => entry.slug === slug));
    expect(packs.map((pack) => pack?.slug)).toEqual(CHRISTMAS_WALLPAPERS);
    packs.forEach((pack) => {
      expect([pack!.installedByDefault, pack!.removable]).toEqual([false, true]);
      expect(index.itemKeys(pack!)).toHaveLength(3);
      expect(Object.values(pack!.names).filter((names) => (names?.name.length ?? 0) > 0)).toHaveLength(7);
    });
    const contract = JSON.parse(readFileSync(join(ASSETS, packs[1]!.contract.src), 'utf8')) as { readonly designs: readonly { readonly lottie?: { readonly src: string; readonly sha256: string } }[] };
    const films = contract.designs.flatMap((design) => (design.lottie ? [design.lottie] : []));
    expect(films).toHaveLength(3);
    films.forEach((ref) => {
      expect(createHash('sha256').update(readFileSync(join(ASSETS, ref.src))).digest('hex')).toBe(ref.sha256);
      expect(index.isServedAsset(ref.src)).toBe(true);
    });
  });

  it('les offres de Noël et du Nouvel An (#16270, #16271) sont servies gratuites, signées Meeshy, dans la fenêtre que la règle de #16447 calcule (deux mois avant, un mois après), et chaque film est servi à son empreinte', () => {
    const CHRISTMAS_WINDOW = { startsAt: '2026-10-25T00:00:00Z', endsAt: '2027-01-25T00:00:00Z' };
    const NEW_YEAR_WINDOW = { startsAt: '2026-11-01T00:00:00Z', endsAt: '2027-02-01T00:00:00Z' };
    const entries = (['wallpaper', 'banner', 'avatar-ring', 'banner-frame'] as const).flatMap((domain) => index.entries(domain).map((entry) => ({ domain, entry })));
    const christmas = [...CHRISTMAS, ...ASSORTED.filter(([ring]) => CHRISTMAS.includes(ring)).map(([, banner]) => banner), ...CHRISTMAS_WALLPAPERS, ...SEASONAL_ADDED.filter((slug) => slug.startsWith('noel-'))];
    const newYear = SEASONAL_ADDED.filter((slug) => slug.startsWith('nouvel-an-'));
    expect(newYear).toHaveLength(8);
    entries.forEach(({ entry }) => {
      const window = christmas.includes(entry.slug) ? CHRISTMAS_WINDOW : newYear.includes(entry.slug) ? NEW_YEAR_WINDOW : undefined;
      expect({ slug: entry.slug, availability: entry.availability }).toEqual({ slug: entry.slug, availability: window });
    });
    const films = SEASONAL_ADDED.flatMap((slug) => {
      const found = entries.find(({ entry }) => entry.slug === slug);
      expect({ slug, served: found !== undefined }).toEqual({ slug, served: true });
      const { entry } = found!;
      expect({ slug, installed: entry.installedByDefault, removable: entry.removable, origin: entry.origin, price: entry.price, names: Object.keys(entry.names).length }).toEqual({ slug, installed: false, removable: true, origin: 'builtin', price: undefined, names: 7 });
      expect(appearancePackDetail(entry, false, true, index.itemKeys(entry).length)).toMatchObject({ author: 'Meeshy', builtin: true, price: null });
      expect(index.itemKeys(entry).length).toBeGreaterThanOrEqual(4);
      const contract = JSON.parse(readFileSync(join(ASSETS, entry.contract.src), 'utf8')) as {
        readonly [key: string]: readonly { readonly lottie?: { readonly src: string; readonly sha256: string }; readonly decor?: { readonly back?: { readonly src: string; readonly sha256: string }; readonly front?: { readonly src: string; readonly sha256: string } } }[];
      };
      return [...(contract.rings ?? []), ...(contract.designs ?? []), ...(contract.frames ?? [])].flatMap((item) => [item.lottie, item.decor?.back, item.decor?.front]).flatMap((ref) => (ref ? [ref] : []));
    });
    expect(films.length).toBeGreaterThanOrEqual(19);
    films.forEach((ref) => {
      expect(createHash('sha256').update(readFileSync(join(ASSETS, ref.src))).digest('hex')).toBe(ref.sha256);
      expect(index.isServedAsset(ref.src)).toBe(true);
    });
  });
});

describe('l’embarqué réduit, la boutique inchangée (#16266)', () => {
  const index = load();

  type RawEntry = { readonly slug: string; readonly bundled?: unknown; readonly event?: { readonly id?: unknown } };
  type SourcePack = { readonly slug: string; readonly designs?: readonly unknown[]; readonly rings?: readonly unknown[]; readonly frames?: readonly unknown[] };

  const DOMAINS = [
    { domain: 'wallpaper' as const, registry: 'appearance/wallpapers/packs.json', source: 'appearance/wallpapers/designs.json', field: 'designs' as const },
    { domain: 'banner' as const, registry: 'appearance/banners/packs.json', source: 'appearance/banners/designs.json', field: 'designs' as const },
    { domain: 'avatar-ring' as const, registry: 'appearance/avatar-rings/packs.json', source: 'appearance/avatar-rings/rings.json', field: 'rings' as const },
    { domain: 'banner-frame' as const, registry: 'appearance/banner-frames/packs.json', source: 'appearance/banner-frames/frames.json', field: 'frames' as const },
  ] as const;

  const registry = (file: string): readonly RawEntry[] => JSON.parse(readFileSync(join(DESIGN, file), 'utf8')) as readonly RawEntry[];
  const source = (file: string): readonly SourcePack[] =>
    (JSON.parse(readFileSync(join(DESIGN, file), 'utf8')) as { readonly packs: readonly SourcePack[] }).packs;
  const bundledOf = (entry: unknown): unknown =>
    typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>).bundled : undefined;
  const isSeasonal = (entry: RawEntry): boolean =>
    entry.event?.id === 'christmas' || entry.event?.id === 'new-year' || entry.slug.includes('noel') || entry.slug.includes('nouvel-an');

  it('sert tous les packs du registre, embarqués ou non, et conserve `bundled` à la lecture', () => {
    const all = DOMAINS.flatMap(({ registry: file }) => registry(file));
    expect(all.some((entry) => entry.bundled === true)).toBe(true);
    expect(all.some((entry) => entry.bundled !== true)).toBe(true);
    DOMAINS.forEach(({ domain, registry: file }) => {
      const raw = registry(file);
      expect(index.entries(domain).map((entry) => entry.slug)).toEqual(raw.map((entry) => entry.slug));
      index.entries(domain).forEach((entry) => expect(bundledOf(entry)).toBe(raw.find((candidate) => candidate.slug === entry.slug)?.bundled));
    });
  });

  it('les compteurs d’items ne dépendent pas du statut embarqué : un pack embarqué et un non embarqué portent leurs modèles source', () => {
    DOMAINS.forEach(({ domain, registry: file, source: sourceFile, field }) => {
      const raw = registry(file);
      const sources = source(sourceFile);
      const [bundled, notBundled] = [raw.find((entry) => entry.bundled === true), raw.find((entry) => entry.bundled !== true)];
      expect(bundled).toBeDefined();
      expect(notBundled).toBeDefined();
      [bundled!, notBundled!].forEach((entry) => {
        const served = index.entries(domain).find((candidate) => candidate.slug === entry.slug);
        expect(served).toBeDefined();
        expect(index.itemKeys(served as never)).toHaveLength(sources.find((pack) => pack.slug === entry.slug)?.[field]?.length ?? -1);
      });
      const servedSourceTotal = index
        .entries(domain)
        .filter((entry) => sources.some((pack) => pack.slug === entry.slug))
        .reduce((sum, entry) => sum + index.itemKeys(entry).length, 0);
      expect(servedSourceTotal).toBe(sources.reduce((sum, pack) => sum + (pack[field]?.length ?? 0), 0));
    });
  });

  it('les saisonniers Noël et Nouvel An sont servis mais jamais embarqués', () => {
    const seasonal = DOMAINS.flatMap(({ registry: file }) => registry(file).filter(isSeasonal));
    expect(seasonal.length).toBeGreaterThan(0);
    seasonal.forEach((entry) => expect(entry.bundled).not.toBe(true));
    DOMAINS.forEach(({ domain, registry: file }) => {
      registry(file)
        .filter(isSeasonal)
        .forEach((entry) => expect(index.entries(domain).some((candidate) => candidate.slug === entry.slug)).toBe(true));
    });
    expect(DOMAINS.flatMap(({ registry: file }) => registry(file)).some((entry) => entry.bundled === true && !isSeasonal(entry))).toBe(true);
  });

  it('le cliquet `retained.json` continue de servir tous les fichiers des versions quittées, embarqués ou non', () => {
    const retained = JSON.parse(readFileSync(join(DESIGN, 'packs/retained.json'), 'utf8')) as Record<string, readonly string[]>;
    const files = Object.values(retained).flat();
    expect(files.length).toBeGreaterThan(0);
    files.forEach((src) => {
      expect(existsSync(join(ASSETS, src))).toBe(true);
      expect(index.isServedAsset(src)).toBe(true);
    });
  });
});
