/**
 * LE DÉCOUPAGE THÉMATIQUE DES PACKS (#23999, #24015) — un pack est un style sur un thème, de 30 à 60
 * stickers (tolérance 27–66), et chaque sticker a l'identifiant `créateur.pack.clé`. Ce témoin relit ce que
 * `tools/stickers-generateurs/packs-thematiques/decoupage.ts` a écrit : le catalogue, la liste des packs et
 * la table d'alias, et la REJOUE (une sortie éditée à la main rougit).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { BUILTIN_STICKER_PACKS } from '../types/sticker-pack';
import { PACK_LANGUAGES } from '../types/content-pack';
import { STICKER_CATALOGUE_PACKS, stickerCatalogueKeyOf, type StickerCatalogueCore, type StickerCatalogueLanguageDoc } from '../types/sticker-catalogue';
import { parseStickerPackAliases, resolveStickerIdentity, stickerPackSuccessors, STICKER_SORTS } from '../types/sticker-pack-aliases';
import { PACK_SIZE, SIZE_EXCEPTIONS } from '../../../tools/stickers-generateurs/packs-thematiques/regles';
import { decoupe, destinationOf, readSplitSources, splitFiles } from '../../../tools/stickers-generateurs/packs-thematiques/decoupage';

const REPO = join(__dirname, '../../..');
const CATALOGUE = join(REPO, 'apps/web/public/stickers/catalogue');
const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const core = readJson<StickerCatalogueCore>(join(CATALOGUE, 'core.json'));
const aliasesJson = readJson<unknown>(join(REPO, 'packages/shared/design/sticker-packs/aliases.json'));
const aliases = parseStickerPackAliases(aliasesJson);
const docs = PACK_LANGUAGES.map((language) => readJson<StickerCatalogueLanguageDoc>(join(CATALOGUE, `${language}.json`)));

/** Les 32 packs d'avant le découpage (le registre de `dev` du 2026-12-15) : chacun reste un alias résolu. */
const LEGACY_PACKS = [
  'mee', 'meo', 'mee-et-meo', 'meeshy-animes', 'meeshy-moqueurs', 'meeshy-moqueurs-dessins', 'meeshy-fait-main',
  'meeshy-instants-heure', 'meeshy-instants-jours', 'meeshy-instants-meteo', 'meeshy-instants-route', 'meeshy-instants-voyage',
  'meeshy-instants-sport', 'meeshy-instants-routines', 'meeshy-instants-mobile', 'meeshy-instants-ecrans', 'meeshy-instants-lien',
  'meeshy-instants-pratique', 'meeshy-instants-fetes', 'meeshy-instants-jeux', 'meeshy-monde-reel', 'mee-meo-nouveau-trait',
  'meeshy-calendrier', 'meeshy-meteo-fetes', 'meeshy-lieux', 'meeshy-monuments', 'meeshy-duos', 'meeshy-kawaii', 'meeshy-droles',
  'meeshy-culture', 'meeshy-geek', 'meeshy-v1',
];

const CANONICAL = /^meeshy\.[a-z0-9-]{2,32}\.[a-z0-9-]{1,48}$/;

describe('le découpage thématique des packs (#23999)', () => {
  it('est à jour : rejouer les règles sur le dépôt rend les fichiers committés, à l’octet', () => {
    const drift = [...splitFiles(decoupe(readSplitSources()))].filter(([path, text]) => readFileSync(path, 'utf8') !== text).map(([path]) => path);
    expect(drift).toEqual([]);
  });

  it('range chaque sticker dans exactement un pack connu, et aucun pack n’est vide', () => {
    const slugs = STICKER_CATALOGUE_PACKS.map((pack) => pack.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(core.stickers.filter((entry) => !slugs.includes(entry.f))).toEqual([]);
    expect(slugs.filter((slug) => !core.stickers.some((entry) => entry.f === slug))).toEqual([]);
  });

  it('chaque pack tient entre 27 et 66 stickers, hors des exceptions nommées', () => {
    const sizes = STICKER_CATALOGUE_PACKS.map((pack) => [pack.slug, core.stickers.filter((entry) => entry.f === pack.slug).length] as const);
    const outside = sizes.filter(([slug, size]) => SIZE_EXCEPTIONS[slug] === undefined && (size < PACK_SIZE.floor || size > PACK_SIZE.ceiling));
    expect(outside).toEqual([]);
    expect(sizes.length).toBe(71);
  });

  it('chaque sticker a un identifiant `meeshy.pack.clé` unique, sa clé dans son pack, et une sorte déclarée', () => {
    const ids = core.stickers.map((entry) => `meeshy.${entry.f}.${stickerCatalogueKeyOf(entry)}`);
    expect(core.stickers.filter((entry) => entry.n !== undefined && entry.n === entry.id.slice(entry.id.indexOf('.') + 1)).map((entry) => entry.id)).toEqual([]);
    expect(ids.filter((id) => !CANONICAL.test(id))).toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(core.stickers.filter((entry) => !(STICKER_SORTS as readonly string[]).includes(entry.o))).toEqual([]);
  });

  it('un sticker live ou instant remplit une donnée à l’envoi ; Mee et Meo sont animés ou instants', () => {
    const lines = readJson<{ items: Record<string, unknown>; scales: Record<string, unknown> }>(join(CATALOGUE, 'instants-lignes.json'));
    const fills = (id: string, d: string | undefined) => d !== undefined || lines.items[id] !== undefined || lines.scales[id] !== undefined;
    expect(core.stickers.filter((entry) => (entry.o === 'instant' || entry.o === 'live') !== fills(entry.id, entry.d)).map((entry) => entry.id)).toEqual([]);
    expect(core.stickers.filter((entry) => entry.r === 'mee' && entry.o === 'fixed').map((entry) => entry.id)).toEqual([]);
  });

  it('chaque pack est nommé et décrit dans les sept langues', () => {
    const builtin = new Map(BUILTIN_STICKER_PACKS.map((pack) => [pack.slug, pack.names] as const));
    const unnamed = STICKER_CATALOGUE_PACKS.flatMap((pack) =>
      docs.flatMap((doc) => {
        const named = doc.packs[pack.slug] ?? builtin.get(pack.slug)?.[doc.lang];
        return named !== undefined && named.name.length > 0 && named.description.length > 0 ? [] : [`${pack.slug} [${doc.lang}]`];
      }),
    );
    expect(unnamed).toEqual([]);
  });

  it('un sticker du socle (`<dossier>.socle-<pack>-<sorte>`) entre dans son pack sous le nom de sa sorte (#24016)', () => {
    expect(destinationOf({ id: 'instants.socle-instants-sport-texte', f: 'instants-sport', c: 'message', r: 'svg' })).toEqual({ pack: 'instants-sport', key: 'texte' });
    expect(destinationOf({ id: 'fait-main.socle-main-heure-heure', f: 'main-heure', c: 'heure', r: 'svg' })).toEqual({ pack: 'main-heure', key: 'heure' });
    expect(destinationOf({ id: 'moqueurs.socle-il-fait-froid-rebours', f: 'il-fait-froid', c: 'rebours', r: 'svg' })).toEqual({ pack: 'il-fait-froid', key: 'rebours' });
  });

  it('les scènes de Mee et de Meo s’appellent « moments », jamais « instants » (#24015)', () => {
    const slugs = STICKER_CATALOGUE_PACKS.map((pack) => pack.slug);
    expect(slugs).toEqual(expect.arrayContaining(['mee-moments', 'meo-moments', 'mee-emotions', 'meo-emotions']));
    expect(slugs.filter((slug) => /^(mee|meo)-instants$/.test(slug))).toEqual([]);
    const fr = docs.find((doc) => doc.lang === 'fr')!;
    expect(fr.packs['mee-moments']?.name).toBe('Moments de Mee');
    expect(fr.packs['meo-moments']?.name).toBe('Moments de Meo');
    docs.forEach((doc) => {
      expect(doc.packs['mee-moments']?.name).not.toMatch(/instant/i);
      expect(doc.packs['meo-moments']?.name).not.toMatch(/instant/i);
    });
  });
});

describe('la table d’alias (#23999) : chaque ancien id reste résolu', () => {
  it('se lit', () => {
    expect(aliases).not.toBeNull();
  });

  it('résout chaque ancien id de sticker, sous ses trois formes, vers sa place d’aujourd’hui', () => {
    const misses = core.stickers.flatMap((entry) => {
      const dir = entry.id.slice(0, entry.id.indexOf('.'));
      const name = entry.id.slice(entry.id.indexOf('.') + 1);
      const want = { pack: entry.f, key: stickerCatalogueKeyOf(entry) };
      const legacyPack = Object.entries(aliases!.packs).find(([, pack]) => pack.dir === dir && pack.successors.includes(entry.f))?.[0];
      const forms = [entry.id, `cat.${entry.id}`, `${legacyPack}/${name}`];
      return forms.filter((form) => JSON.stringify(resolveStickerIdentity(aliases!, form)) !== JSON.stringify(want)).map((form) => `${form} → ${entry.f}/${stickerCatalogueKeyOf(entry)}`);
    });
    expect(misses).toEqual([]);
  });

  it('résout chaque ancien pack vers les packs qui l’ont remplacé, et le nouvel id vers lui-même', () => {
    LEGACY_PACKS.forEach((slug) => {
      const successors = stickerPackSuccessors(aliases!, slug);
      expect(successors.length).toBeGreaterThan(0);
      successors.forEach((successor) => expect(STICKER_CATALOGUE_PACKS.map((pack) => pack.slug)).toContain(successor));
    });
    expect(stickerPackSuccessors(aliases!, 'meeshy-fait-main')).toEqual(expect.arrayContaining(['humour', 'amour', 'main-heure']));
    expect(stickerPackSuccessors(aliases!, 'mee')).toEqual(['mee-emotions', 'mee-moments']);
    expect(stickerPackSuccessors(aliases!, 'humour')).toEqual(['humour']);
    expect(resolveStickerIdentity(aliases!, 'meeshy.humour.combo-fiche-0')).toEqual({ pack: 'humour', key: 'combo-fiche-0' });
    expect(resolveStickerIdentity(aliases!, 'fait-main.combo-fiche-0')).toEqual({ pack: 'humour', key: 'combo-fiche-0' });
    expect(resolveStickerIdentity(aliases!, 'mee.mee-coucou')).toEqual({ pack: 'mee-emotions', key: 'coucou' });
  });
});
