/**
 * Les packs de stickers de l'éditeur Meeshy (#23144, lot C2b) : depuis le découpage thématique (#23999,
 * #24015), soixante et onze packs d'un style sur un thème — les émotions et les moments de Mee et de Meo,
 * Mee & Meo, puis les packs du catalogue —, publiés en versions immuables par `generate:sticker-packs`.
 *
 *   packages/shared/design/sticker-packs/packs.json     la version courante de chaque pack
 *   packages/shared/design/sticker-packs/retained.json  ses versions quittées, toujours servies
 *   packages/shared/design/sticker-packs/covers.json    la couverture WebP de chaque pack
 *   services/gateway/assets/packs/<sha16>.json          le manifeste de chaque version
 *   services/gateway/src/services/stickers/legacy-sticker-identities.json
 *
 * Ce témoin rejoue le générateur en mémoire et exige l'égalité avec le dépôt, juge chaque manifeste par
 * le lecteur que rejouent les clients (`readStickerPackRevision`), chaque actif par le juge de son format,
 * et compte les items de chaque pack contre le catalogue d'aujourd'hui.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { PACK_LANGUAGES, type PackAssetRef } from '../types/content-pack';
import { parsePackIndex, parseStickerPackRetained, type PackIndexEntry } from '../types/content-pack-index';
import { STICKER_CATALOGUE_PACKS, stickerCatalogueKeyOf, type StickerCatalogueEntry } from '../types/sticker-catalogue';
import { fitStickerText } from '../types/sticker-pack';
import { stickerZoneWritten } from '../types/sticker-zone-pieces';
import { STICKER_PACK_REVISION_LIMITS, readStickerPackRevision, stickerAssetFile, type StickerPackItem, type StickerPackRevision } from '../types/sticker-pack-revision';
import { PUBLICATION_STICKER_FILM_BOUNDS, judgeStickerFilm } from '../utils/sticker-film-format';
import { judgeStickerWebp } from '../utils/sticker-webp-format';
import { catalogueInstantGauges, catalogueInstantZones, parseCatalogueInstantIndex, zonedCatalogueInstants } from '../utils/sticker-catalogue-instants';
import { restPoseOf } from '../scripts/compose-sticker-pack-covers';
import {
  COVERS_FILE,
  LEGACY_IDENTITIES_FILE,
  MEESHY_STICKER_PACKS,
  PACK_ASSETS_DIR,
  PACK_RETAINED_FILES_FILE,
  REGISTRY_FILE,
  REPO_ROOT,
  RETAINED_FILE,
  buildStickerPacks,
  identitiesText,
  jsonText,
  legacyIdentityOf,
  readStickerPackSources,
  type StickerPackSources,
  type StickerRegistryEntry,
} from '../scripts/generate-sticker-packs';

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8')) as unknown;
const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const sources = readStickerPackSources();
const generated = buildStickerPacks(sources);
const versioned = readJson(REGISTRY_FILE) as readonly StickerRegistryEntry[];
const { entries, rejected } = parsePackIndex(versioned);
const retained = parseStickerPackRetained(readJson(RETAINED_FILE));
const CATALOGUE_ROOT = join(REPO_ROOT, 'apps/web/public/stickers/catalogue');
const catalogueIndex = parseCatalogueInstantIndex(readJson(join(CATALOGUE_ROOT, 'instants-lignes.json')));
type FilmShelves = Readonly<Record<string, Readonly<Record<string, unknown>>>>;
const catalogueFilms = (readJson(join(CATALOGUE_ROOT, 'films.json')) as { readonly films: FilmShelves }).films;
const blankFilms = (readJson(join(CATALOGUE_ROOT, 'films-instants.json')) as { readonly films: FilmShelves }).films;

const manifestOf = (ref: PackAssetRef): StickerPackRevision => {
  const reading = readStickerPackRevision(readJson(join(PACK_ASSETS_DIR, ref.src)));
  if (!reading.ok) throw new Error(`${ref.src} : ${JSON.stringify(reading.problems.slice(0, 3))}`);
  return reading.revision;
};
const current = new Map(entries.map((entry) => [entry.slug, manifestOf(entry.contract)] as const));
const stickersOf = (slug: string): readonly StickerCatalogueEntry[] => sources.core.filter((sticker) => sticker.f === slug);
const itemsOf = (slug: string): readonly StickerPackItem[] => current.get(slug)?.items ?? [];
/** Les clés du socle d'un pack (#24016) : `texte`, `heure`, `position` et son direct. */
const SOCLE_KEYS: ReadonlySet<string> = new Set(['texte', 'heure', 'position', 'rebours', 'trajet']);

describe('les packs Meeshy sont FRAIS (generate:sticker-packs)', () => {
  it('régénéré en mémoire, le registre égale celui du dépôt, champs calculés compris', () => {
    expect(generated.registry).toEqual(versioned);
  });

  it('chaque manifeste régénéré égale, à l’octet, celui du magasin', () => {
    for (const [src, text] of generated.files) expect({ src, text: readFileSync(join(PACK_ASSETS_DIR, src), 'utf8') }).toEqual({ src, text });
  });

  it('les versions retenues égalent celles que la régénération retient', () => {
    expect(generated.retained).toEqual(readJson(RETAINED_FILE));
  });

  it('chaque version retenue a son manifeste ET chacun de ses actifs au magasin, à l’octet : une version quittée reste servie', () => {
    const storedAt = (src: string, ref: { readonly bytes: number; readonly sha256: string }) => {
      const path = join(PACK_ASSETS_DIR, src);
      const bytes = existsSync(path) ? readFileSync(path) : null;
      return bytes !== null && bytes.length === ref.bytes && digest(bytes) === ref.sha256;
    };
    const missing = Object.entries(generated.retained).flatMap(([key, ref]) => {
      if (!storedAt(ref.src, ref)) return [`${key} : ${ref.src}`];
      const variants = manifestOf(ref).items.flatMap((item) => item.variants);
      return variants.filter((variant) => !storedAt(stickerAssetFile(variant), variant)).map((variant) => `${key} : ${stickerAssetFile(variant)}`);
    });
    expect(missing).toEqual([]);
  });

  it('la table des anciennes identités égale, à l’octet, celle de la passerelle', () => {
    expect(readFileSync(LEGACY_IDENTITIES_FILE, 'utf8')).toBe(identitiesText(generated.identities));
  });

  it('les fichiers de données sont écrits dans leur forme canonique', () => {
    expect(readFileSync(REGISTRY_FILE, 'utf8')).toBe(jsonText(versioned));
    expect(readFileSync(RETAINED_FILE, 'utf8')).toBe(jsonText(readJson(RETAINED_FILE)));
  });
});

/**
 * Les packs qui ont quitté leur version 1, et pourquoi : « Fait main » récrit, dans une police servie, les lignes
 * de donnée de 30 dessins que le relevé ne relisait pas (#23596) ; puis les Instants du catalogue écrivent par
 * des zones tirées de ce relevé, sur leur film sans donnée (#23796) : les treize packs d'Instants, « Fait main »,
 * « Animés » et « v1 ». Les trois lots suivants partent ENSEMBLE, en une seule version au-dessus de celle de
 * `dev`, parce qu'aucune version intermédiaire n'a été publiée : les zones y déclarent la police de leur dessin
 * (#23530), les pièces graduées quittent les films et deviennent des jauges que le client pose (#23532), et les
 * lignes d'un même emplacement deviennent une zone à morceaux (#23531). Retenir chaque étape aurait servi à la
 * passerelle des manifestes que personne ne cite, relus à chaque chargement de l'index. Enfin 28 packs
 * montent d'une version, une seule pour deux corrections de dessin : les animations qui partaient de l'invisible
 * commencent sur le dessin complet (#26368), et les dessins petits dans leur toile y sont agrandis (#26369).
 */
const BUMPED: Readonly<Record<string, number>> = {
  /** Le relevé de l'étiquetage (#26534) monte d'un cran chaque pack dont un sticker change d'emoji de repli, de mots-clés,
   * d'humeur, de catégorie ou de titre : les nombres ci-dessous le comptent déjà. */
  /** Mee & Meo garde son slug ; ses items déclarent leur sorte (#23999), puis ses films tiennent dans leur scène (#24022),
   * puis le pack reçoit son socle — texte, heure, position et un compte à rebours, joués par les deux (#24039). */
  'mee-et-meo': 5,
  /** Les films qui dessinaient hors de leur toile sont recadrés, et ceux de Mee et de Meo avec eux (#24022) ; puis les
   * packs reçoivent leur socle — texte, heure, position et un direct, dessinés par le colibri même du pack (#24039) ;
   * les moments de Mee et de Meo y gagnent leur direct (#24024). */
  'mee-emotions': 4,
  'mee-moments': 4,
  'meo-emotions': 4,
  'meo-moments': 4,
  'langage-jeune': 4,
  'amour': 4,
  'couple': 4,
  'travail': 5,
  'metiers': 5,
  'metiers-route': 5,
  'ecole': 5,
  'ras-le-bol': 5,
  'bouderie': 5,
  'defis': 5,
  'mots-doux': 5,
  'actu': 5,
  'main-heure': 5,
  'main-lieux': 5,
  'main-fetes': 5,
  'main-calendrier': 5,
  'instants-heure': 5,
  'instants-routines': 5,
  'instants-mobile': 5,
  'instants-lien': 5,
  'instants-pratique': 5,
  'instants-fetes': 5,
  /** Les huit packs du monde réel reçoivent leur socle — texte, heure, position et un direct, dans leur manière (#24036). */
  'monde-aplat': 3,
  'monde-trait': 3,
  'monde-papier': 3,
  'monde-bombe': 3,
  'monde-craie': 4,
  'monde-neon': 4,
  'animaux': 3,
  'situations': 4,
  /** « Animés » et le nouveau trait de Mee et de Meo reçoivent leur socle — texte, heure, position, et un direct
   * pour chacun des deux oiseaux (#24040). */
  'animes': 4,
  'trait-mee': 4,
  'trait-meo': 4,
  /** Les dix packs moqueurs et les moqueurs dessinés reçoivent leur socle — texte, heure, position et un direct, dans
   * leurs manières (#24037). */
  mdr: 4,
  ptdr: 4,
  moqueries: 4,
  cheh: 4,
  'tu-deranges': 4,
  'je-denonce': 4,
  'non-merci': 4,
  ghoste: 4,
  'ca-chauffe': 4,
  'il-fait-froid': 4,
  'moqueurs-dessines': 4,
  'archive-v1': 4,
  'instants-jours': 4,
  'instants-meteo': 4,
  'instants-route': 4,
  'instants-voyage': 4,
  'instants-sport': 4,
  'instants-ecrans': 4,
  'instants-jeux': 4,
  'amis': 3,
  'famille': 3,
  'aie': 3,
  'humour': 4,
  'main-meteo': 4,
  /** Les neuf packs de l'atelier V6 reçoivent leur socle — texte, heure, position et un direct, leurs personnages
   * reposés dans la manière de l'atelier (#24038). */
  calendrier: 3,
  'meteo-fetes': 3,
  lieux: 3,
  monuments: 2,
  duos: 3,
  kawaii: 2,
  droles: 3,
  culture: 2,
  geek: 3,
};

/** Les trente-deux packs d'avant le découpage thématique (#23999) et la dernière version de chacun : tous retenus. */
const BEFORE_SPLIT: Readonly<Record<string, number>> = {
  mee: 1,
  meo: 1,
  'meeshy-animes': 3,
  'meeshy-moqueurs': 1,
  'meeshy-moqueurs-dessins': 1,
  'meeshy-fait-main': 4,
  ...Object.fromEntries(['heure', 'jours', 'meteo', 'route', 'voyage', 'sport', 'routines', 'mobile', 'ecrans', 'lien', 'pratique', 'fetes', 'jeux'].map((theme) => [`meeshy-instants-${theme}`, 3])),
  'meeshy-monde-reel': 1,
  'mee-meo-nouveau-trait': 1,
  'meeshy-calendrier': 1,
  'meeshy-meteo-fetes': 1,
  'meeshy-lieux': 1,
  'meeshy-monuments': 1,
  'meeshy-duos': 1,
  'meeshy-kawaii': 1,
  'meeshy-droles': 1,
  'meeshy-culture': 1,
  'meeshy-geek': 1,
  'meeshy-v1': 3,
};

/**
 * Les packs qui ont QUITTÉ le registre, et la dernière version qu'ils ont publiée : « Instants » (v1, puis v2 qui
 * portait les zones de ses Instants qui écrivent, #22816) s'est rangé en treize packs de trente (#23748). Ses
 * versions restent retenues : la passerelle les sert encore aux messages qui les citent.
 */
const DEPARTED: Readonly<Record<string, number>> = { 'meeshy-instants': 2, ...BEFORE_SPLIT };

const INSTANT_PACKS = ['heure', 'jours', 'meteo', 'route', 'voyage', 'sport', 'routines', 'mobile', 'ecrans', 'lien', 'pratique', 'fetes', 'jeux'].map(
  (theme) => `instants-${theme}`,
);

describe('le registre publie les soixante et onze packs thématiques de l’éditeur Meeshy, en version 1 sauf ceux qui ont changé depuis', () => {
  it('chaque entrée se lit sans refus, dans l’ordre du catalogue d’aujourd’hui', () => {
    expect(rejected).toBe(0);
    expect(entries.map((entry) => entry.slug)).toEqual(STICKER_CATALOGUE_PACKS.map((pack) => pack.slug));
    expect(entries.map((entry) => entry.order)).toEqual(STICKER_CATALOGUE_PACKS.map((_, index) => index));
    expect(entries.every((entry) => entry.domain === 'sticker' && entry.version === (BUMPED[entry.slug] ?? 1) && entry.contractSchema === 1)).toBe(true);
  });

  it('chaque version quittée est retenue, et rien d’autre (#23596 : « Fait main » v1 ; #23748 : « Instants » v1 et v2 ; #23796 : les versions d’avant les zones du relevé ; #23530 : celles d’avant leur police ; #23532 : celles d’avant leurs jauges ; #23531 : celles d’avant leurs morceaux)', () => {
    expect(retained.rejected).toBe(0);
    const left = Object.entries(BUMPED).flatMap(([slug, version]) => Array.from({ length: version - 1 }, (_, index) => `${slug}@${index + 1}`));
    const departed = Object.entries(DEPARTED).flatMap(([slug, version]) => Array.from({ length: version }, (_, index) => `${slug}@${index + 1}`));
    const expected = [...left, ...departed];
    expect(retained.revisions.map((revision) => `${revision.slug}@${revision.rev}`).sort()).toEqual(expected.sort());
  });

  it('les émotions et les moments de Mee et de Meo, et Mee & Meo, sont embarqués : installés par défaut, jamais retirés', () => {
    const builtin = entries.filter((entry) => entry.origin === 'builtin').map(({ slug, installedByDefault, removable, hidden }) => ({ slug, installedByDefault, removable, hidden }));
    expect(builtin).toEqual(['mee-emotions', 'mee-moments', 'meo-emotions', 'meo-moments', 'mee-et-meo'].map((slug) => ({ slug, installedByDefault: true, removable: false, hidden: false })));
  });

  it('les dossiers du catalogue ne s’installent qu’au geste de l’utilisateur (#23735) : retirables ; l’archive est masquée de la boutique', () => {
    const official = entries.filter((entry) => entry.origin === 'official');
    expect(official).toHaveLength(66);
    const stageOf = (slug: string) => STICKER_CATALOGUE_PACKS.find((pack) => pack.slug === slug)?.stage;
    for (const entry of official) {
      expect({ slug: entry.slug, installedByDefault: entry.installedByDefault, removable: entry.removable, hidden: entry.hidden }).toEqual({
        slug: entry.slug,
        installedByDefault: false,
        removable: true,
        hidden: stageOf(entry.slug) === 'archive',
      });
    }
  });

  it('aucun pack n’a de prix, ni d’aperçu, ni de chaînes : tout ce qu’il dit est dans son manifeste', () => {
    expect(entries.filter((entry) => entry.price !== undefined || entry.preview !== null || Object.keys(entry.strings).length > 0)).toEqual([]);
  });

  it('le nom du pack au registre est celui de son manifeste, dans les sept langues', () => {
    for (const entry of entries) {
      const manifest = current.get(entry.slug);
      expect({ slug: entry.slug, names: entry.names }).toEqual({ slug: entry.slug, names: manifest?.names });
      expect(Object.keys(entry.names).sort()).toEqual([...PACK_LANGUAGES].sort());
    }
  });
});

describe('chaque manifeste passe le lecteur que rejouent les clients', () => {
  it('ses octets sont ceux que le registre grave, et il se dit de CE pack et de CETTE version, édité par Meeshy', () => {
    for (const entry of entries) {
      const bytes = readFileSync(join(PACK_ASSETS_DIR, entry.contract.src));
      expect({ slug: entry.slug, bytes: bytes.length, sha256: digest(bytes) }).toEqual({ slug: entry.slug, bytes: entry.contract.bytes, sha256: entry.contract.sha256 });
      const manifest = current.get(entry.slug);
      expect({ pack: manifest?.pack, rev: manifest?.rev, publisher: manifest?.publisher, price: manifest?.price }).toEqual({
        pack: entry.slug,
        rev: entry.version,
        publisher: { slug: 'meeshy', name: 'Meeshy', verified: true, official: true },
        price: undefined,
      });
    }
  });

  it('chaque pack compte autant d’items que le catalogue d’aujourd’hui, dans son ordre et sous la clé que le découpage lui donne', () => {
    for (const pack of STICKER_CATALOGUE_PACKS) {
      const expected = stickersOf(pack.slug).map(stickerCatalogueKeyOf);
      expect({ pack: pack.slug, keys: itemsOf(pack.slug).map((item) => item.key) }).toEqual({ pack: pack.slug, keys: expected });
    }
    expect(MEESHY_STICKER_PACKS.reduce((sum, pack) => sum + itemsOf(pack.slug).length, 0)).toBe(sources.core.length);
  });

  it('chaque item déclare la sorte que le catalogue lui donne (#23999)', () => {
    for (const pack of STICKER_CATALOGUE_PACKS) {
      const sorts = itemsOf(pack.slug).map((item) => item.sort);
      expect({ pack: pack.slug, sorts }).toEqual({ pack: pack.slug, sorts: stickersOf(pack.slug).map((sticker) => sticker.o) });
    }
  });

  it('les tailles d’avant le découpage (#23144) se retrouvent, réparties entre leurs successeurs', () => {
    /** Le socle de chaque pack (#24016) s'ajoute à ces tailles sans en rien retirer : il n'en fait pas partie. */
    const bySlug = (slugs: readonly string[]) => slugs.reduce((sum, slug) => sum + itemsOf(slug).filter((item) => !SOCLE_KEYS.has(item.key)).length, 0);
    expect(bySlug(['mee-emotions', 'mee-moments'])).toBe(100);
    expect(bySlug(['meo-emotions', 'meo-moments'])).toBe(100);
    expect(bySlug(STICKER_CATALOGUE_PACKS.filter((pack) => pack.dir === 'fait-main').map((pack) => pack.slug))).toBe(985);
    expect(bySlug(STICKER_CATALOGUE_PACKS.filter((pack) => pack.dir === 'moqueurs').map((pack) => pack.slug))).toBe(478);
    expect(bySlug(STICKER_CATALOGUE_PACKS.filter((pack) => pack.dir === 'monde-reel').map((pack) => pack.slug))).toBe(402);
    expect(bySlug(['trait-mee', 'trait-meo'])).toBe(83);
  });

  it('les packs d’avant le découpage restent servis, chacun avec tous ses items, à sa dernière version', () => {
    const lastOf = (slug: string) => retained.revisions.find((revision) => revision.slug === slug && revision.rev === (slug === 'mee-et-meo' ? 1 : BEFORE_SPLIT[slug]));
    const served = Object.fromEntries([...Object.keys(BEFORE_SPLIT), 'mee-et-meo'].map((slug) => {
      const ref = lastOf(slug);
      return [slug, ref === undefined ? 0 : manifestOf(ref.manifest).items.length];
    }));
    expect(served).toEqual({
      mee: 100,
      meo: 100,
      'mee-et-meo': 64,
      'meeshy-animes': 62,
      'meeshy-moqueurs': 478,
      'meeshy-moqueurs-dessins': 45,
      'meeshy-fait-main': 985,
      'meeshy-instants-heure': 30,
      'meeshy-instants-jours': 30,
      'meeshy-instants-meteo': 30,
      'meeshy-instants-route': 30,
      'meeshy-instants-voyage': 30,
      'meeshy-instants-sport': 30,
      'meeshy-instants-routines': 30,
      'meeshy-instants-mobile': 30,
      'meeshy-instants-ecrans': 30,
      'meeshy-instants-lien': 30,
      'meeshy-instants-pratique': 30,
      'meeshy-instants-fetes': 30,
      'meeshy-instants-jeux': 30,
      'meeshy-monde-reel': 402,
      'mee-meo-nouveau-trait': 83,
      'meeshy-calendrier': 41,
      'meeshy-meteo-fetes': 34,
      'meeshy-lieux': 40,
      'meeshy-monuments': 36,
      'meeshy-duos': 36,
      'meeshy-kawaii': 40,
      'meeshy-droles': 40,
      'meeshy-culture': 36,
      'meeshy-geek': 40,
      'meeshy-v1': 352,
    });
  });

  it('l’archive, le plus gros pack, tient sous le plafond d’items d’un pack', () => {
    expect(itemsOf('archive-v1').length).toBeLessThanOrEqual(STICKER_PACK_REVISION_LIMITS.maxItems);
  });

  it('chaque item porte le titre de chacune des sept langues, son emoji de repli et le sens du catalogue', () => {
    for (const pack of STICKER_CATALOGUE_PACKS) {
      for (const [index, item] of itemsOf(pack.slug).entries()) {
        const sticker = stickersOf(pack.slug)[index];
        expect(Object.keys(item.titles).sort()).toEqual([...PACK_LANGUAGES].sort());
        expect({ key: item.key, fr: item.titles.fr, mood: item.meaning.mood, category: item.meaning.category, keywords: item.meaning.keywords.fr ?? [] }).toEqual({
          key: item.key,
          fr: sticker?.t,
          mood: sticker?.m,
          category: sticker?.c,
          keywords: sticker?.k ?? [],
        });
        expect(item.alt.trim()).not.toBe('');
        if (sticker?.e !== undefined) expect(item.alt).toBe(sticker.e);
        if (sticker?.q !== undefined) expect(item.meaning.moment).toEqual(sticker.q);
      }
    }
  });

  it('chaque catégorie qu’un item nomme est déclarée, libellée dans les sept langues', () => {
    for (const [slug, manifest] of current) {
      const declared = new Map(manifest.categories.map((category) => [category.key, category] as const));
      const named = [...new Set(manifest.items.flatMap((item) => (item.meaning.category === undefined ? [] : [item.meaning.category])))];
      expect({ slug, declared: [...declared.keys()].sort() }).toEqual({ slug, declared: [...named].sort() });
      for (const category of declared.values()) expect(Object.keys(category.labels).sort()).toEqual([...PACK_LANGUAGES].sort());
    }
  });
});

describe('les variantes : une pour toutes les langues, et une par langue pour un pack écrit', () => {
  const written: readonly string[] = STICKER_CATALOGUE_PACKS.filter((pack) => 'drawnIn' in pack).map((pack) => pack.slug);

  it('les packs Moqueurs et Calendrier servent les sept langues, et leur variante « * » est le dessin français', () => {
    expect(written).toEqual(STICKER_CATALOGUE_PACKS.filter((pack) => pack.dir === 'moqueurs' || pack.dir === 'calendrier').map((pack) => pack.slug));
    expect(written).toHaveLength(11);
    for (const slug of written) {
      for (const item of itemsOf(slug)) {
        expect({ key: item.key, langs: item.variants.map((variant) => variant.lang) }).toEqual({ key: item.key, langs: [...PACK_LANGUAGES, '*'] });
        const french = item.variants.find((variant) => variant.lang === 'fr');
        const any = item.variants.find((variant) => variant.lang === '*');
        expect({ key: item.key, any: { ...any, lang: 'fr' } }).toEqual({ key: item.key, any: french });
      }
    }
  });

  it('tout autre pack sert une seule variante, pour toutes les langues', () => {
    for (const [slug, manifest] of current) {
      if (written.includes(slug)) continue;
      expect({ slug, alone: manifest.items.filter((item) => item.variants.length !== 1 || item.variants[0]?.lang !== '*').map((item) => item.key) }).toEqual({ slug, alone: [] });
    }
  });

  it('chaque variante est l’actif que les index des films (C2a) et des WebP (C1) donnent à son ancienne identité', () => {
    for (const pack of STICKER_CATALOGUE_PACKS) {
      for (const [index, item] of itemsOf(pack.slug).entries()) {
        const sticker = stickersOf(pack.slug)[index];
        if (sticker === undefined) throw new Error(`${pack.slug} : item ${item.key} sans sticker`);
        const assets = sources.assets.get(legacyIdentityOf(sticker));
        for (const variant of item.variants) {
          const asset = assets?.get(variant.lang === '*' && 'drawnIn' in pack ? 'fr' : variant.lang);
          expect({ key: item.key, lang: variant.lang, file: stickerAssetFile(variant), sha256: variant.sha256, bytes: variant.bytes }).toEqual({
            key: item.key,
            lang: variant.lang,
            file: asset?.src,
            sha256: asset?.sha256,
            bytes: asset?.bytes,
          });
        }
      }
    }
  });
});

describe('chaque actif passe le juge de son format', () => {
  const variants = [...new Map([...current.values()].flatMap((manifest) => manifest.items.flatMap((item) => item.variants)).map((variant) => [stickerAssetFile(variant), variant] as const)).values()];

  it(
    'un film est un dotLottie que le profil de publication admet ; un WebP, une image que son juge admet',
    () => {
      const refused = variants.flatMap((variant) => {
        const bytes = readFileSync(join(PACK_ASSETS_DIR, stickerAssetFile(variant)));
        if (bytes.length !== variant.bytes || digest(bytes) !== variant.sha256) return [`${stickerAssetFile(variant)} : octets`];
        if (variant.format === 'webp') return judgeStickerWebp(bytes).ok ? [] : [`${stickerAssetFile(variant)} : WebP refusé`];
        const files = unzipSync(bytes);
        const film = Object.entries(files).find(([name]) => name.startsWith('animations/'))?.[1];
        if (film === undefined) return [`${stickerAssetFile(variant)} : aucun film`];
        const refusals = judgeStickerFilm(JSON.parse(strFromU8(film)) as unknown, { packedBytes: bytes.length, jsonBytes: film.length }, PUBLICATION_STICKER_FILM_BOUNDS);
        return refusals.length === 0 ? [] : [`${stickerAssetFile(variant)} : ${refusals[0]?.reason}`];
      });
      expect(variants.length).toBeGreaterThan(6000);
      expect(refused).toEqual([]);
    },
    120_000,
  );
});

describe('les 390 Instants se rangent en treize packs de trente, sans rien perdre de leur capacité (#23748)', () => {
  /** Les 390 Instants d'hier ; le SOCLE de chaque pack (#24016, `instants.socle-…`) s'y ajoute sans rien en retirer. */
  const isSocle = (key: string): boolean => SOCLE_KEYS.has(key);
  const instants = sources.core.filter((sticker) => sticker.id.startsWith('instants.') && !sticker.id.startsWith('instants.socle-'));
  const themeOf = (sticker: StickerCatalogueEntry): string => sticker.id.slice('instants.'.length).split('-')[0] ?? '';
  const departedManifest = (): StickerPackRevision => {
    const ref = retained.revisions.find((revision) => revision.slug === 'meeshy-instants' && revision.rev === 2);
    if (ref === undefined) throw new Error('meeshy-instants@2 n’est pas retenu');
    return manifestOf(ref.manifest);
  };

  it('chaque Instant du dossier « instants » est dans l’un des treize packs, chacun de trente items', () => {
    expect(instants).toHaveLength(390);
    expect([...new Set(instants.map((sticker) => sticker.f))].sort()).toEqual([...INSTANT_PACKS].sort());
    expect(INSTANT_PACKS.map((slug) => itemsOf(slug).filter((item) => !isSocle(item.key)).length)).toEqual(INSTANT_PACKS.map(() => 30));
  });

  it('un thème ne se coupe jamais entre deux packs : ses six variantes voyagent ensemble', () => {
    const packsOfTheme = instants.reduce((byTheme, sticker) => byTheme.set(themeOf(sticker), new Set([...(byTheme.get(themeOf(sticker)) ?? []), sticker.f])), new Map<string, Set<string>>());
    expect([...packsOfTheme].filter(([, packs]) => packs.size !== 1).map(([theme]) => theme)).toEqual([]);
    expect(packsOfTheme.size).toBe(65);
  });

  it('chaque item garde la clé et les titres qu’il avait dans « Instants » v2, son étiquetage corrigé par #26534 ; celui qui n’écrivait ni n’écrit par zones garde tout le reste, sa sorte déclarée en plus (#23999)', () => {
    const before = new Map(departedManifest().items.map((item) => [item.key, item] as const));
    const after = INSTANT_PACKS.flatMap((slug) => itemsOf(slug)).filter((item) => !isSocle(item.key));
    expect(after.map((item) => item.key).sort()).toEqual([...before.keys()].sort());
    const named = (item: StickerPackItem | undefined) => (item === undefined ? null : { key: item.key, titles: item.titles });
    expect(after.filter((item) => JSON.stringify(named(item)) !== JSON.stringify(named(before.get(item.key)))).map((item) => item.key)).toEqual([]);
    const untouched = after.filter((item) => item.zones.length === 0 && (before.get(item.key)?.zones.length ?? 0) === 0);
    const drawn = ({ sort: _sort, alt: _alt, meaning: _meaning, ...rest }: StickerPackItem) => rest;
    expect(untouched.filter((item) => JSON.stringify(drawn(item)) !== JSON.stringify(drawn(before.get(item.key) as StickerPackItem))).map((item) => item.key)).toEqual([]);
  });

  it('chaque ancienne identité d’un Instant mène à son nouveau pack, sous la même clé, et sa recette d’Instant tient toujours', () => {
    const table = (readJson(LEGACY_IDENTITIES_FILE) as { readonly identities: Readonly<Record<string, { readonly pack: string; readonly key: string }>> }).identities;
    for (const sticker of instants) {
      const key = sticker.id.slice('instants.'.length);
      expect({ identity: legacyIdentityOf(sticker), target: table[legacyIdentityOf(sticker)] }).toEqual({ identity: `cat.${sticker.id}`, target: { pack: sticker.f, key } });
    }
    expect(instants.filter((sticker) => sources.catalogueInstants.has(sticker.id)).length).toBeGreaterThanOrEqual(300);
  });
});

describe('les capacités : zones des Instants de Mee, combinaisons des seuls stickers marqués `u`', () => {
  const meeInstants = sources.core.filter((sticker) => sticker.r === 'mee' && sticker.d !== undefined);

  it('les cent Instants de Mee et de Meo, et les Instants du catalogue qui écrivent, portent leurs zones ; aucun autre item n’en porte', () => {
    expect(meeInstants).toHaveLength(100);
    const writing = sources.core.filter((sticker) => sticker.r !== 'mee' && sources.catalogueInstants.has(sticker.id));
    expect(writing.length).toBeGreaterThanOrEqual(500);
    const zoned = [...current.entries()].flatMap(([slug, manifest]) => manifest.items.filter((item) => item.zones.length > 0).map((item) => `${slug}/${item.key}`));
    expect(zoned.sort()).toEqual([...meeInstants, ...writing].map((sticker) => `${sticker.f}/${stickerCatalogueKeyOf(sticker)}`).sort());
  });

  it('la zone d’un Instant du catalogue est celle que la loi tire de sa ligne du relevé (#23796)', () => {
    const item = current.get('instants-meteo')?.items.find((candidate) => candidate.key === 'meteo-widget');
    const instant = catalogueIndex.items['instants.meteo-widget'];
    expect(instant).toBeDefined();
    expect(item?.zones).toEqual(catalogueInstantZones(instant as NonNullable<typeof instant>, catalogueIndex));
    expect(item?.zones.map((zone) => zone.slot)).toEqual(['ligne1', 'ligne2']);
  });

  it('un Instant du catalogue à zones porte la jauge que son relevé décrit, sur la toile de 512, et aucun autre item n’en porte (#23532)', () => {
    const gauged = [...current.entries()].flatMap(([slug, manifest]) => manifest.items.filter((item) => (item.gauges ?? []).length > 0).map((item) => ({ slug, item })));
    expect(gauged.length).toBeGreaterThanOrEqual(40);
    for (const { slug, item } of gauged) {
      const sticker = sources.core.find((candidate) => candidate.f === slug && stickerCatalogueKeyOf(candidate) === item.key);
      const instant = sticker === undefined ? undefined : catalogueIndex.items[sticker.id];
      expect(instant?.gauge, `${slug}/${item.key}`).toBeDefined();
      expect(item.gauges).toEqual(catalogueInstantGauges(instant as NonNullable<typeof instant>, catalogueIndex, item.zones.map((zone) => zone.slot)));
    }
    const fromRelevé = [...sources.catalogueInstants.keys()].filter((id) => catalogueIndex.items[id]?.gauge !== undefined);
    expect(gauged.length).toBe(fromRelevé.length);
  });

  it('un emplacement écrit en plusieurs lignes est publié en UNE zone à morceaux, lue telle quelle par la lecture des packs (#23531)', () => {
    const pieced = [...current.entries()].flatMap(([slug, manifest]) => manifest.items.flatMap((item) => item.zones.filter((zone) => zone.split !== undefined).map((zone) => ({ slug, key: item.key, zone }))));
    expect(new Set(pieced.map(({ zone }) => zone.split?.by))).toEqual(new Set(['mots', 'parts', 'heure']));
    pieced.forEach(({ slug, key, zone }) => {
      const written = stickerZoneWritten(zone, zone.defaultText);
      expect(written.length, `${slug}/${key}`).toBe(zone.split?.pieces.length);
      written.forEach((writing) => expect(fitStickerText(writing.text, writing.zone), `${slug}/${key} « ${writing.text} »`).not.toBeNull());
    });
    const fromRelevé = [...sources.catalogueInstants.values()].flatMap((zones) => zones.filter((zone) => zone.split !== undefined));
    expect(pieced.length).toBe(fromRelevé.length);
  });

  it('une ligne déplacée dans le relevé déplace la zone du pack à la régénération suivante : une seule description', () => {
    const instant = catalogueIndex.items['instants.meteo-widget'] as NonNullable<(typeof catalogueIndex.items)[string]>;
    const moved = { ...catalogueIndex, items: { ...catalogueIndex.items, 'instants.meteo-widget': { ...instant, lines: instant.lines.map((line) => (line.slot === 'ligne.1' ? { ...line, x: line.x - 6 } : line)) } } };
    const regenerated = buildStickerPacks({ ...sources, catalogueInstants: zonedCatalogueInstants({ index: moved, films: catalogueFilms, blank: blankFilms }) });
    const entry = regenerated.registry.find((candidate) => candidate['slug'] === 'instants-meteo') as StickerRegistryEntry;
    const manifest = JSON.parse(regenerated.files.get(entry.contract?.src ?? '') ?? '{}') as { readonly items: readonly StickerPackItem[] };
    const zones = manifest.items.find((candidate) => candidate.key === 'meteo-widget')?.zones ?? [];
    expect(zones).toEqual(catalogueInstantZones(moved.items['instants.meteo-widget'], moved));
    expect(zones[0]?.box.x).toBeLessThan(itemsOf('instants-meteo').find((candidate) => candidate.key === 'meteo-widget')?.zones[0]?.box.x ?? 0);
  });

  it('un Instant à zones n’a pour variante que son film SANS donnée : la zone n’écrit jamais par-dessus l’exemple', () => {
    const films = (readJson(join(REPO_ROOT, 'apps/web/scripts/sticker-rescale/legacy-films.json')) as { readonly films: readonly { readonly id: string; readonly source: string }[] }).films;
    const sourceOf = new Map(films.map((film) => [film.id, film.source] as const));
    const drawn = [...sources.catalogueInstants.keys()].filter((id) => {
      const [dir = '', name = ''] = [id.slice(0, id.indexOf('.')), id.slice(id.indexOf('.') + 1)];
      return sourceOf.get(`cat.${id}`) !== (blankFilms[dir]?.[name] as readonly unknown[] | undefined)?.[2];
    });
    expect(drawn).toEqual([]);
  });

  it('chaque zone loge son texte par défaut et le plus long texte admis, sans déborder la toile', () => {
    for (const item of [...current.values()].flatMap((manifest) => manifest.items)) {
      for (const zone of item.zones) {
        expect({ key: item.key, slot: zone.slot, fits: fitStickerText(zone.defaultText, zone) !== null, inside: zone.box.x + zone.box.width <= 512 && zone.box.y + zone.box.height <= 512 }).toEqual({
          key: item.key,
          slot: zone.slot,
          fits: true,
          inside: true,
        });
      }
    }
  });

  it('seuls Animés et Duos se combinent : chaque rôle est un sticker marqué `u` de ce rôle, et chaque sticker marqué entre dans une combinaison', () => {
    const combining = [...current.entries()].filter(([, manifest]) => manifest.combinations.length > 0).map(([slug]) => slug);
    expect(combining).toEqual(['animes', 'duos']);
    for (const slug of combining) {
      const marked = stickersOf(slug).filter((sticker) => sticker.u !== undefined);
      const roles = (current.get(slug)?.combinations ?? []).flatMap((combination) => (['a', 'b', 'fusion'] as const).map((role) => `${combination[role]}:${role}`));
      expect({ slug, roles: [...roles].sort() }).toEqual({ slug, roles: marked.map((sticker) => `${stickerCatalogueKeyOf(sticker)}:${sticker.u?.role}`).sort() });
    }
  });

  it('Mee & Meo est un pack normal : aucune combinaison (#23160)', () => {
    expect(current.get('mee-et-meo')?.combinations).toEqual([]);
  });
});

describe('la couverture de chaque pack est un WebP fixe de son premier item, ou de celui que ses règles désignent', () => {
  const covers = readJson(COVERS_FILE) as { readonly size: number; readonly covers: Readonly<Record<string, { readonly key: string; readonly source: string; readonly cover: PackAssetRef }>> };

  it('fixe, carrée, sous le plafond d’une image fixe, aux octets que le registre grave', () => {
    for (const entry of entries) {
      const bytes = readFileSync(join(PACK_ASSETS_DIR, entry.cover.src));
      const verdict = judgeStickerWebp(bytes);
      expect({ slug: entry.slug, src: entry.cover.src.endsWith('.webp'), sha256: digest(bytes), verdict }).toEqual({
        slug: entry.slug,
        src: true,
        sha256: entry.cover.sha256,
        verdict: { ok: true, image: { width: covers.size, height: covers.size, frames: 1, animated: false } },
      });
    }
  });

  it('elle vient de l’item que ses règles désignent, sinon du premier qui n’écrit pas par zones (sinon du premier), de l’actif qu’il sert aujourd’hui à toutes les langues (#23796, #23999)', () => {
    for (const entry of entries) {
      const items = itemsOf(entry.slug);
      const pack = STICKER_CATALOGUE_PACKS.find((candidate) => candidate.slug === entry.slug);
      const writes = (item: StickerPackItem): boolean => sources.core.some((sticker) => sticker.f === entry.slug && stickerCatalogueKeyOf(sticker) === item.key && sources.catalogueInstants.has(sticker.id));
      const chosen = pack !== undefined && 'cover' in pack ? items.find((item) => item.key === pack.cover) : undefined;
      const first = chosen ?? items.find((item) => !writes(item)) ?? items[0];
      const any = first?.variants.find((variant) => variant.lang === '*');
      expect({ slug: entry.slug, cover: covers.covers[entry.slug] }).toEqual({ slug: entry.slug, cover: { key: first?.key, source: any?.sha256, cover: entry.cover } });
    }
  });

  it('downloadBytes est le poids de tout ce que le pack télécharge : manifeste, couverture, actifs', () => {
    for (const entry of entries) {
      const files = new Map<string, number>([[entry.contract.src, entry.contract.bytes], [entry.cover.src, entry.cover.bytes]]);
      itemsOf(entry.slug).forEach((item) => item.variants.forEach((variant) => files.set(stickerAssetFile(variant), variant.bytes)));
      expect({ slug: entry.slug, story: entry.downloadBytes.story, square: entry.downloadBytes.square }).toEqual({
        slug: entry.slug,
        story: [...files.values()].reduce((sum, bytes) => sum + bytes, 0),
        square: null,
      });
    }
  });
});

describe('l’image de repos d’un film : le moteur SVG, le canvas quand le SVG ne dessine rien, jamais une image vide', () => {
  const png = (tag: string) => Buffer.from(tag);
  const drawn = (engines: readonly string[]) => {
    const asked: string[] = [];
    const frame = async (engine: 'svg' | 'canvas') => {
      asked.push(engine);
      return png(engine);
    };
    const blank = async (image: Buffer) => !engines.includes(image.toString());
    return { asked, frame, blank };
  };

  it('le SVG dessine : son image, et le canvas n’est jamais lancé', async () => {
    const film = drawn(['svg', 'canvas']);
    expect((await restPoseOf({ frame: film.frame, blank: film.blank, label: 'a.lottie' })).toString()).toBe('svg');
    expect(film.asked).toEqual(['svg']);
  });

  it('le SVG ne dessine rien (les moitiés des duos) : l’image du canvas', async () => {
    const film = drawn(['canvas']);
    expect((await restPoseOf({ frame: film.frame, blank: film.blank, label: 'a.lottie' })).toString()).toBe('canvas');
  });

  it('aucun moteur ne dessine : la couverture n’est pas composée, et le refus nomme le film', async () => {
    const film = drawn([]);
    await expect(restPoseOf({ frame: film.frame, blank: film.blank, label: 'a.lottie' })).rejects.toThrow('a.lottie');
  });
});

describe('la table des anciennes identités (passerelle seulement)', () => {
  const table = (readJson(LEGACY_IDENTITIES_FILE) as { readonly identities: Readonly<Record<string, { readonly pack: string; readonly key: string }>> }).identities;

  it('nomme chaque sticker d’aujourd’hui sous son ancienne identité, vers un item publié', () => {
    expect(Object.keys(table)).toHaveLength(sources.core.length);
    for (const sticker of sources.core) {
      const target = table[legacyIdentityOf(sticker)];
      expect({ identity: legacyIdentityOf(sticker), found: itemsOf(target?.pack ?? '').some((item) => item.key === target?.key) }).toEqual({ identity: legacyIdentityOf(sticker), found: true });
    }
  });

  it('une identité de Mee s’écrit `mee.<nom>`, une du catalogue `cat.<dossier>.<nom>`', () => {
    expect(table['mee.meo-salut']).toEqual({ pack: 'meo-emotions', key: 'salut' });
    expect(table['mee.duo-mee-bisou']).toEqual({ pack: 'mee-et-meo', key: 'duo-mee-bisou' });
    expect(table['mee.instant-canicule']).toEqual({ pack: 'meo-moments', key: 'instant-canicule' });
    expect(table['cat.animes.duo-calin-a']).toEqual({ pack: 'animes', key: 'duo-calin-a' });
  });
});

describe('une version ne change jamais : un manifeste qui change monte d’un cran (generate:sticker-packs)', () => {
  const retitled = (from: StickerPackSources): StickerPackSources => ({
    ...from,
    core: from.core.map((sticker, index) => (index === 0 ? { ...sticker, t: `${sticker.t} bis` } : sticker)),
  });

  it('un titre changé fait la version 2 du seul pack touché, et retient la version 1 avec son manifeste', () => {
    const regenerated = buildStickerPacks(retitled(sources));
    const versionOf = (slug: string) => regenerated.registry.find((entry) => entry['slug'] === slug)?.['version'];
    const before = entries.find((entry) => entry.slug === 'mee-emotions') as PackIndexEntry;
    const current = (slug: string) => BUMPED[slug] ?? 1;
    expect(versionOf('mee-emotions')).toBe(current('mee-emotions') + 1);
    expect(versionOf('meo-emotions')).toBe(current('meo-emotions'));
    expect(regenerated.retained).toEqual({ ...sources.retained, [`mee-emotions@${current('mee-emotions')}`]: before.contract });
  });

  it('une couverture qui change garde l’ancienne servie, sous la version que le registre publiait (#24022)', () => {
    const slug = 'trait-meo';
    const published = entries.find((entry) => entry.slug === slug) as PackIndexEntry;
    const before = { ...published, cover: { ...published.cover, src: 'abcdefabcdefabcd.webp' } };
    const registry = sources.registry.map((entry) => (entry['slug'] === slug ? before : entry));
    const regenerated = buildStickerPacks({ ...sources, registry });
    expect(regenerated.retainedCovers[`sticker/${slug}@${before.version}`]).toEqual(['abcdefabcdefabcd.webp']);
    expect(buildStickerPacks(sources).retainedCovers[`sticker/${slug}@${published.version}`]).toBeUndefined();
  });

  it('régénérée depuis la BASE, une version déjà montée y repart de celle de la base', () => {
    const base = versioned.map((entry) => (entry['slug'] === 'mee-emotions' ? { ...entry, version: 6 } : entry));
    const regenerated = buildStickerPacks({ ...retitled(sources), baseline: base });
    expect(regenerated.registry.find((entry) => entry['slug'] === 'mee-emotions')?.['version']).toBe(7);
  });

  it('un pack qui quitte le catalogue garde sa version publiée : elle entre dans retained, depuis le registre comme depuis la base', () => {
    const departed: StickerRegistryEntry = {
      slug: 'meeshy-ancien',
      version: 2,
      contract: { src: 'aaaaaaaaaaaaaaaa.json', bytes: 10, sha256: 'a'.repeat(64) },
      cover: { src: 'bbbbbbbbbbbbbbbb.webp', bytes: 10, sha256: 'b'.repeat(64) },
    };
    const fromRegistry = buildStickerPacks({ ...sources, registry: [...versioned, departed] });
    expect(fromRegistry.retained).toEqual({ ...sources.retained, 'meeshy-ancien@2': departed.contract });
    expect(fromRegistry.retainedCovers['sticker/meeshy-ancien@2']).toEqual(['bbbbbbbbbbbbbbbb.webp']);
    expect(fromRegistry.registry.map((entry) => entry['slug'])).not.toContain('meeshy-ancien');
    const fromBase = buildStickerPacks({ ...sources, baseline: [...versioned, departed] });
    expect(fromBase.retained).toEqual({ ...sources.retained, 'meeshy-ancien@2': departed.contract });
    expect(fromBase.retainedCovers['sticker/meeshy-ancien@2']).toEqual(['bbbbbbbbbbbbbbbb.webp']);
  });

  it('deux versions d’un pack parti qui partagent la même couverture gardent la plus haute sous retainedCovers', () => {
    const cover = { src: 'cccccccccccccccc.webp', bytes: 10, sha256: 'c'.repeat(64) };
    const first: StickerRegistryEntry = { slug: 'meeshy-ancien', version: 1, contract: { src: 'aaaaaaaaaaaaaaaa.json', bytes: 10, sha256: 'a'.repeat(64) }, cover };
    const second: StickerRegistryEntry = { slug: 'meeshy-ancien', version: 2, contract: { src: 'dddddddddddddddd.json', bytes: 10, sha256: 'd'.repeat(64) }, cover };
    const regenerated = buildStickerPacks({ ...sources, registry: [...versioned, first, second] });
    expect(regenerated.retained['meeshy-ancien@1']).toEqual(first.contract);
    expect(regenerated.retained['meeshy-ancien@2']).toEqual(second.contract);
    expect(regenerated.retainedCovers['sticker/meeshy-ancien@2']).toEqual(['cccccccccccccccc.webp']);
  });

  it('un pack parti sans couverture, ou dont la couverture n’est pas une référence, n’écrit aucune clé de couverture, sans planter', () => {
    const withoutCover: StickerRegistryEntry = { slug: 'meeshy-sans-couverture', version: 1, contract: { src: 'aaaaaaaaaaaaaaaa.json', bytes: 10, sha256: 'a'.repeat(64) } };
    const withBadCover: StickerRegistryEntry = {
      slug: 'meeshy-mauvaise-couverture',
      version: 1,
      contract: { src: 'dddddddddddddddd.json', bytes: 10, sha256: 'd'.repeat(64) },
      cover: 'pas-une-reference',
    };
    const regenerated = buildStickerPacks({ ...sources, registry: [...versioned, withoutCover, withBadCover] });
    expect(regenerated.retained['meeshy-sans-couverture@1']).toEqual(withoutCover.contract);
    expect(regenerated.retained['meeshy-mauvaise-couverture@1']).toEqual(withBadCover.contract);
    expect(Object.keys(regenerated.retainedCovers).filter((key) => key.startsWith('sticker/meeshy-sans-couverture@') || key.startsWith('sticker/meeshy-mauvaise-couverture@'))).toEqual([]);
  });

  it('la version courante passe toujours au-dessus d’une version retenue', () => {
    const regenerated = buildStickerPacks({ ...sources, retained: { 'meo-emotions@7': (entries[0] as PackIndexEntry).contract } });
    expect(regenerated.registry.find((entry) => entry['slug'] === 'meo-emotions')?.['version']).toBe(8);
  });
});

describe('les couvertures retenues au dépôt (design/packs/retained.json)', () => {
  const packRetained = readJson(PACK_RETAINED_FILES_FILE) as Readonly<Record<string, readonly string[]>>;

  it('chaque clé sticker/* nomme un fichier présent au magasin : aucune clé morte', () => {
    const stickerKeys = Object.keys(packRetained).filter((key) => key.startsWith('sticker/'));
    expect(stickerKeys.length).toBeGreaterThan(0);
    const missing = stickerKeys.flatMap((key) => packRetained[key] ?? []).filter((file) => !existsSync(join(PACK_ASSETS_DIR, file)));
    expect(missing).toEqual([]);
  });

  it('meeshy-instants, parti, garde sa couverture sous sa plus haute version publiée, et une seule clé', () => {
    expect(Object.keys(packRetained).filter((key) => key.startsWith('sticker/meeshy-instants@'))).toEqual(['sticker/meeshy-instants@2']);
    expect(packRetained['sticker/meeshy-instants@2']).toEqual(['e6c0d738e2194d48.webp']);
  });

  it('la couverture de meeshy-instants reste au magasin, à la taille et à l’empreinte que son nom porte', () => {
    const path = join(PACK_ASSETS_DIR, 'e6c0d738e2194d48.webp');
    const bytes = existsSync(path) ? readFileSync(path) : null;
    expect({ present: bytes !== null, bytes: bytes?.length ?? 0, sha256: bytes === null ? '' : digest(bytes).slice(0, 16) }).toEqual({
      present: true,
      bytes: 11140,
      sha256: 'e6c0d738e2194d48',
    });
  });
});

describe('le cache pré-rempli de Mee, Meo et Mee & Meo (scripts/sync-prefilled-sticker-cache.mjs)', () => {
  const script = join(REPO_ROOT, 'scripts/sync-prefilled-sticker-cache.mjs');
  const run = (...args: readonly string[]) => spawnSync(process.execPath, [script, ...args], { cwd: REPO_ROOT, encoding: 'utf8' });
  const fresh = () => mkdtempSync(join(tmpdir(), 'prefilled-sticker-cache-'));

  it('écrit la forme commune : index.json, manifests/<slug>@<rev>.json et assets/<sha16>.<ext>, et --check la tient pour à jour', () => {
    const dest = fresh();
    try {
      expect(run('--dest', dest).status).toBe(0);
      const embedded = entries.filter((entry) => entry.origin === 'builtin');
      expect(readJson(join(dest, 'index.json'))).toEqual({ revisions: embedded.map((entry) => ({ slug: entry.slug, rev: entry.version })) });
      expect(readdirSync(join(dest, 'manifests')).sort()).toEqual(embedded.map((entry) => `${entry.slug}@${entry.version}.json`).sort());
      for (const entry of embedded) expect(digest(readFileSync(join(dest, 'manifests', `${entry.slug}@${entry.version}.json`)))).toBe(entry.contract.sha256);
      const assets = new Set(embedded.flatMap((entry) => itemsOf(entry.slug).flatMap((item) => item.variants.map(stickerAssetFile))));
      expect(readdirSync(join(dest, 'assets')).sort()).toEqual([...assets].sort());
      expect(run('--check', '--dest', dest).status).toBe(0);
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });

  it.each([
    ['un actif altéré', (dest: string) => writeFileSync(join(dest, 'assets', readdirSync(join(dest, 'assets'))[0] ?? 'x'), 'altéré')],
    ['un manifeste absent', (dest: string) => rmSync(join(dest, 'manifests', readdirSync(join(dest, 'manifests'))[0] ?? 'x'))],
    ['un actif en trop', (dest: string) => cpSync(join(PACK_ASSETS_DIR, entries[5]?.cover.src ?? ''), join(dest, 'assets', entries[5]?.cover.src ?? 'x'))],
    ['un index qui ne dit pas les versions', (dest: string) => writeFileSync(join(dest, 'index.json'), '{"revisions":[]}\n')],
  ])('--check rougit sur un cache désynchronisé : %s', (_label, damage) => {
    const dest = fresh();
    try {
      expect(run('--dest', dest).status).toBe(0);
      damage(dest);
      const checked = run('--check', '--dest', dest);
      expect({ status: checked.status, said: checked.stderr.length > 0 }).toEqual({ status: 1, said: true });
      expect(run('--dest', dest).status).toBe(0);
      expect(run('--check', '--dest', dest).status).toBe(0);
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });

  it('ce qui n’est pas du cache (.DS_Store, une image, un sous-dossier, un texte) n’est ni compté ni effacé', () => {
    const dest = fresh();
    try {
      expect(run('--dest', dest).status).toBe(0);
      mkdirSync(join(dest, 'assets', 'sous-dossier'));
      const strangers = ['assets/.DS_Store', 'assets/logo.png', 'assets/sous-dossier/garde.txt', 'manifests/LISEZMOI.md', 'manifests/.DS_Store'];
      strangers.forEach((path) => writeFileSync(join(dest, path), 'à garder'));
      expect(run('--check', '--dest', dest).status).toBe(0);
      expect(run('--dest', dest).status).toBe(0);
      expect(strangers.filter((path) => !existsSync(join(dest, path)))).toEqual([]);
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });

  it('un dossier dont l’index.json n’est pas celui d’un cache n’en est pas un : rien ne s’y écrit (sortie 2)', () => {
    const dest = fresh();
    try {
      writeFileSync(join(dest, 'index.json'), '{"name":"autre-outil"}\n');
      expect(run('--dest', dest).status).toBe(2);
      expect({ index: readFileSync(join(dest, 'index.json'), 'utf8'), assets: existsSync(join(dest, 'assets')) }).toEqual({ index: '{"name":"autre-outil"}\n', assets: false });
    } finally {
      rmSync(dest, { recursive: true, force: true });
    }
  });

  it('sans dossier de destination, la commande refuse de deviner (sortie 2)', () => {
    expect(run('--check').status).toBe(2);
    expect(existsSync(join(REPO_ROOT, 'index.json'))).toBe(false);
  });
});
