/**
 * LE SOCLE DE CHAQUE PACK OFFICIEL (#24016, norme du porteur du 2026-12-15, #23999) — chaque pack officiel Meeshy
 * porte `<pack>.texte`, `<pack>.heure` et `<pack>.position`, remplis à l'envoi, et au moins un direct (compte à
 * rebours ou trajet), dessinés dans SON style par `tools/stickers-generateurs/socle/`. Un sticker du socle déclare sa
 * sorte, sa donnée, 1 à 3 emoji, et son nom et ses mots-clés dans les sept langues ; le relevé des Instants a lu sa
 * ligne de donnée, si bien que le client sait où réécrire.
 *
 * Le socle se livre par familles de packs : `SANS_SOCLE` nomme ceux qui ne l'ont pas encore, et ne fait que
 * DIMINUER — un pack qui reçoit son socle doit en sortir, un pack qui le perd rougit.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { PACK_LANGUAGES } from '../types/content-pack';
import { STICKER_PACK_LIMITS, fitStickerText, layoutStickerText } from '../types/sticker-pack';
import { STICKER_CATALOGUE_PACKS, type StickerCatalogueCore, type StickerCatalogueLanguageDoc } from '../types/sticker-catalogue';
import type { CatalogueInstantIndex } from '../types/sticker-catalogue-instants';
// @ts-expect-error -- module JavaScript du générateur, sans déclaration de types
import { plan } from '../../../tools/stickers-generateurs/socle/build.mjs';
// @ts-expect-error -- module JavaScript du générateur, sans déclaration de types
import { SOCLE_PACKS } from '../../../tools/stickers-generateurs/socle/packs.mjs';
// @ts-expect-error -- module JavaScript du générateur, sans déclaration de types
import { CADRES } from '../../../tools/stickers-generateurs/socle/familles/index.mjs';
import { catalogueInstantZones, parseCatalogueInstantIndex } from '../utils/sticker-catalogue-instants';
import { catalogueInstantZonesOf } from '../scripts/generate-sticker-packs';

const REPO = join(__dirname, '../../..');
const CATALOGUE = join(REPO, 'apps/web/public/stickers/catalogue');
const readJson = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const core = readJson<StickerCatalogueCore>(join(CATALOGUE, 'core.json')).stickers;
const relevé = readJson<CatalogueInstantIndex>(join(CATALOGUE, 'instants-lignes.json'));
const docs = PACK_LANGUAGES.map((language) => readJson<StickerCatalogueLanguageDoc>(join(CATALOGUE, `${language}.json`)));

/** Les packs officiels qui n'ont pas ENCORE leur socle : la liste ne fait que diminuer. */
const SANS_SOCLE: readonly string[] = [
  'mee-emotions', 'meo-emotions', 'mee-et-meo', 'mee-moments', 'meo-moments',
  'calendrier', 'meteo-fetes', 'lieux', 'monuments', 'duos', 'kawaii', 'droles', 'culture', 'geek',
];

const SOCLE = [
  { key: 'texte', datum: 'texte', sort: 'instant' },
  { key: 'heure', datum: 'heure', sort: 'instant' },
  { key: 'position', datum: 'lieu', sort: 'instant' },
] as const;
const keyOf = (entry: (typeof core)[number]): string => entry.n ?? entry.id.slice(entry.id.indexOf('.') + 1);
const official = STICKER_CATALOGUE_PACKS.map((pack) => pack.slug).filter((slug) => slug !== 'archive-v1');
const socleOf = (pack: string) => core.filter((entry) => entry.f === pack && /^socle-/.test(entry.id.slice(entry.id.indexOf('.') + 1)));
const graphemes = (text: string): number => [...new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(text)].length;

describe('le socle de chaque pack officiel (#24016)', () => {
  it('chaque pack qui a son socle porte texte, heure, position et au moins un direct ; les autres sont nommés', () => {
    const complete = (pack: string): boolean => {
      const mine = core.filter((entry) => entry.f === pack);
      return SOCLE.every(({ key, datum, sort }) => mine.some((entry) => keyOf(entry) === key && entry.d === datum && entry.o === sort)) && mine.some((entry) => entry.o === 'live');
    };
    expect(official.filter((pack) => !complete(pack)).sort()).toEqual([...SANS_SOCLE].sort());
  });

  it('chaque sticker du socle déclare sa sorte, sa donnée et 1 à 3 emoji, et se nomme dans les sept langues', () => {
    const stickers = official.flatMap(socleOf);
    expect(stickers.length).toBeGreaterThan(0);
    stickers.forEach((entry) => {
      expect(['instant', 'live']).toContain(entry.o);
      expect(entry.d).toBeDefined();
      expect(graphemes(entry.e ?? '')).toBeGreaterThanOrEqual(1);
      expect(graphemes(entry.e ?? '')).toBeLessThanOrEqual(3);
      expect(entry.k.length).toBeGreaterThanOrEqual(3);
      docs.filter((doc) => doc.lang !== 'fr').forEach((doc) => {
        expect(doc.titles[entry.id], `${entry.id} sans titre en ${doc.lang}`).toBeTruthy();
        entry.k.forEach((word) => expect(doc.keywords[word], `« ${word} » sans traduction en ${doc.lang}`).toBeTruthy());
      });
    });
  });

  it('chaque dessin et chaque entrée du socle sont ceux que le générateur produit : rien n’est retouché à la main', () => {
    const byLang = Object.fromEntries(docs.map((doc) => [doc.lang, doc]));
    type Planned = { readonly id: string; readonly files: readonly string[]; readonly svg: string; readonly entry: Record<string, unknown>; readonly titles: Record<string, string> };
    (plan(SOCLE_PACKS, byLang) as readonly Planned[]).forEach(({ id, files, svg, entry, titles }) => {
      files.forEach((file) => expect(readFileSync(file, 'utf8') === svg, `${id} : le dessin ${file} a dérivé du générateur`).toBe(true));
      const { f: _f, n: _n, o: _o, ...served } = core.find((sticker) => sticker.id === id) as unknown as Record<string, unknown>;
      const { f: _pf, ...planned } = entry;
      expect(served).toEqual(planned);
      Object.entries(titles).forEach(([lang, title]) => expect(byLang[lang]?.titles[id]).toBe(title));
    });
  });

  /**
   * #24037 : un pack ÉCRIT sert à chaque lecteur le dessin de sa langue (`svg/<dossier>/<langue>/<nom>.svg`). Son
   * socle ne porte aucun mot figé : le générateur pose le MÊME dessin dans chaque langue, si bien qu'un client, ancien
   * ou nouveau, trouve sa variante, et que le film sans donnée de l'original vaut pour toutes — il écrit par zones.
   */
  it('le socle d’un pack écrit est le même dessin dans chacune de ses langues, et il écrit par zones', () => {
    const written = STICKER_CATALOGUE_PACKS.flatMap((pack) => ('drawnIn' in pack ? [pack] : []));
    const zoned = catalogueInstantZonesOf(parseCatalogueInstantIndex(relevé));
    const socles = written.flatMap((pack) => socleOf(pack.slug).map((entry) => ({ entry, pack })));
    expect(socles.length).toBeGreaterThan(0);
    socles.forEach(({ entry, pack }) => {
      const name = entry.id.slice(entry.id.indexOf('.') + 1);
      const original = readFileSync(join(CATALOGUE, 'svg', pack.dir, `${name}.svg`), 'utf8');
      pack.drawnIn.slice(1).forEach((language) => {
        expect(readFileSync(join(CATALOGUE, 'svg', pack.dir, language, `${name}.svg`), 'utf8') === original, `${entry.id} diffère en ${language}`).toBe(true);
      });
      expect(zoned.get(entry.id), `${entry.id} n’écrit pas par zones`).toBeDefined();
    });
  });

  it('le relevé a lu la ligne de donnée de chaque sticker du socle, dans une police du catalogue', () => {
    official.flatMap(socleOf).forEach((entry) => {
      const lines = relevé.items[entry.id]?.lines ?? [];
      expect(lines.length, `${entry.id} sans ligne relevée`).toBeGreaterThan(0);
      const wanted = entry.o === 'live' ? ['texte', 'distance'] : [SOCLE.find(({ key }) => key === keyOf(entry))?.datum];
      expect(lines.some((line) => wanted.includes(line.datum)), `${entry.id} : ${JSON.stringify(lines.map((line) => line.datum))}`).toBe(true);
    });
  });

  /**
   * LE CADRE (#24040) : la ligne que le client réécrit reste dans son contenant, quelle que soit sa longueur. La
   * zone servie (`catalogueInstantZones`, celle que lisent les trois clients) est ramenée dans le repère du dessin,
   * inclinaison comprise, et chacun de ses coins doit tomber dans le cadre que la famille déclare — la bulle, la
   * pastille, la carte, la page —, lui-même dans la toile. Un texte court, un texte long et un texte arabe s'y
   * posent entiers, sans « … ».
   */
  it('la ligne réécrite ne quitte jamais son contenant : texte court, long ou arabe, sans coupure', () => {
    type Frame = { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly rot: number; readonly cx?: number; readonly cy?: number };
    type Pack = { readonly pack: string; readonly dir: string; readonly family: string; readonly live?: string | null };
    const cadres = CADRES as Readonly<Record<string, Readonly<Record<string, (p: Pack) => Frame>>>>;
    const index = parseCatalogueInstantIndex(relevé);
    const toDrawing = index.box / STICKER_PACK_LIMITS.canvas;
    const turn = (x: number, y: number, cx: number, cy: number, deg: number): readonly [number, number] => {
      const a = (deg * Math.PI) / 180;
      return [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)];
    };
    const framed = (SOCLE_PACKS as readonly Pack[]).filter((p) => cadres[p.family] !== undefined);
    expect(framed.map((p) => p.pack).sort()).toEqual(
      [
        'animaux', 'animes', 'ca-chauffe', 'cheh', 'ghoste', 'il-fait-froid', 'je-denonce', 'mdr', 'monde-aplat', 'monde-bombe', 'monde-craie',
        'monde-neon', 'monde-papier', 'monde-trait', 'moqueries', 'moqueurs-dessines', 'non-merci', 'ptdr', 'situations', 'trait-mee', 'trait-meo',
        'tu-deranges',
      ],
    );
    framed.forEach((p) => {
      Object.entries(cadres[p.family] as Readonly<Record<string, (p: Pack) => Frame>>)
        .filter(([kind]) => ['texte', 'heure', 'position', p.live].includes(kind))
        .forEach(([kind, cadreOf]) => {
          const id = `${p.dir}.socle-${p.pack}-${kind}`;
          const instant = index.items[id];
          expect(instant, `${id} absent du relevé`).toBeDefined();
          const zones = catalogueInstantZones(instant as NonNullable<typeof instant>, index);
          expect(zones, `${id} : aucune zone servie`).not.toBeNull();
          const frame = cadreOf(p);
          const fcx = frame.cx ?? (frame.x0 + frame.x1) / 2;
          const fcy = frame.cy ?? (frame.y0 + frame.y1) / 2;
          (zones ?? []).forEach((zone) => {
            const { x, y, width, height } = zone.box;
            const zcx = (x + width / 2) * toDrawing;
            const zcy = (y + height / 2) * toDrawing;
            const corners = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(([cx, cy]) => turn((cx as number) * toDrawing, (cy as number) * toDrawing, zcx, zcy, zone.rotation ?? 0));
            corners.forEach(([cx, cy]) => {
              expect(cx >= 0 && cx <= index.box && cy >= 0 && cy <= index.box, `${id} : un coin de la zone sort de la toile`).toBe(true);
              const [lx, ly] = turn(cx, cy, fcx, fcy, -frame.rot);
              const inside = lx >= frame.x0 - 0.5 && lx <= frame.x1 + 0.5 && ly >= frame.y0 - 0.5 && ly <= frame.y1 + 0.5;
              expect(inside, `${id} : la zone (${lx.toFixed(1)}, ${ly.toFixed(1)}) sort de son contenant [${frame.x0.toFixed(1)} ${frame.y0.toFixed(1)} ${frame.x1.toFixed(1)} ${frame.y1.toFixed(1)}]`).toBe(true);
            });
            const long = 'On se retrouve devant la gare'.slice(0, zone.maxLength).trim();
            ['Ok', long, 'نلتقي هنا', 'M'.repeat(zone.maxLength)].forEach((text) => {
              expect(fitStickerText(text, zone), `${id} : « ${text} » ne tient pas dans sa zone`).not.toBeNull();
              expect(layoutStickerText(text, zone).truncated, `${id} : « ${text} » est coupé`).toBe(false);
            });
          });
        });
    });
  });
});
