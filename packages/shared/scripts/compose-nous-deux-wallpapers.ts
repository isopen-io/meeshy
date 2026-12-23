/**
 * Pose le pack de fonds illustrés « Nous deux » (#26002) : un couple, lui la trentaine passée, elle la vingtaine, vêtus de
 * blanc doré et parés d'or, dans dix-sept décors. Le pack est SERVI par la passerelle, jamais embarqué : il pèse plus que
 * tout le reste des fonds réunis, et seuls ceux qui l'installent le téléchargent (`origin: 'official'`, gratuit).
 *
 *   cd docs/product/fonds-signature/generateur && python3 nous_deux.py /tmp/nous-deux
 *   cd packages/shared && bun scripts/compose-nous-deux-wallpapers.ts /tmp/nous-deux
 *   cd services/gateway && bun scripts/generate-appearance-packs.ts
 *
 * Le générateur rend un fichier par fond, profondeur comprise ; ce script les lit par le contrat d'un FOND (un seul refus
 * arrête tout), les range dans l'ordre de la galerie et écrit `design/appearance/wallpapers/served/nous-deux.json`, avec
 * les noms du pack et de ses fonds dans les sept langues. Les noms voyagent DANS ce fichier, pas dans les tables de
 * chaînes embarquées : un client ne les lit que s'il installe le pack, par le fichier de noms que la passerelle sert.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAppearanceDesign, type AppearanceDesign } from '../types/appearance-design.js';
import type { PackLanguage } from '../types/content-pack.js';

type Named = Readonly<Record<PackLanguage, string>>;
const n = (fr: string, en: string, es: string, pt: string, de: string, it: string, ar: string): Named => ({ fr, en, es, pt, de, it, ar });

export const NOUS_DEUX_PACK = 'nous-deux';

/** Dans l'ordre de la galerie. */
export const NOUS_DEUX_NAMES: Readonly<Record<string, Named>> = {
  'nous-deux-lune': n('Clair de lune', 'Moonlight', 'Claro de luna', 'Luar', 'Mondschein', 'Chiaro di luna', 'ضوء القمر'),
  'nous-deux-lune-danse': n('Valse sous la lune', 'Moonlit waltz', 'Vals bajo la luna', 'Valsa ao luar', 'Walzer im Mondlicht', 'Valzer sotto la luna', 'رقصة تحت القمر'),
  'nous-deux-savane': n('Savane', 'Savanna', 'Sabana', 'Savana', 'Savanne', 'Savana', 'السافانا'),
  'nous-deux-baobab': n('Sous le baobab', 'Under the baobab', 'Bajo el baobab', 'Sob o baobá', 'Unter dem Baobab', 'Sotto il baobab', 'تحت شجرة الباوباب'),
  'nous-deux-foret': n('Forêt', 'Forest', 'Bosque', 'Floresta', 'Wald', 'Foresta', 'الغابة'),
  'nous-deux-chute': n('Chute d’eau', 'Waterfall', 'Cascada', 'Cachoeira', 'Wasserfall', 'Cascata', 'الشلال'),
  'nous-deux-futur': n('Ville future', 'Future city', 'Ciudad futura', 'Cidade futura', 'Stadt der Zukunft', 'Città futura', 'مدينة المستقبل'),
  'nous-deux-thermes': n('Source chaude', 'Hot spring', 'Aguas termales', 'Fonte termal', 'Heiße Quelle', 'Sorgente termale', 'الينبوع الحار'),
  'nous-deux-montagne': n('Au sommet', 'At the summit', 'En la cima', 'No cume', 'Auf dem Gipfel', 'In vetta', 'على القمة'),
  'nous-deux-saut': n('L’envol', 'The leap', 'El salto', 'O salto', 'Der Sprung', 'Il salto', 'القفزة'),
  'nous-deux-chambre': n('La chambre', 'The bedroom', 'El dormitorio', 'O quarto', 'Das Schlafzimmer', 'La camera', 'غرفة النوم'),
  'nous-deux-plage': n('La plage', 'The beach', 'La playa', 'A praia', 'Der Strand', 'La spiaggia', 'الشاطئ'),
  'nous-deux-canape': n('Au coin du feu', 'By the fire', 'Junto al fuego', 'Junto à lareira', 'Am Kamin', 'Accanto al fuoco', 'بجانب المدفأة'),
  'nous-deux-pont': n('Vus du pont', 'From the bridge', 'Desde el puente', 'Vistos da ponte', 'Von der Brücke', 'Dal ponte', 'من فوق الجسر'),
  'nous-deux-aventure': n('L’aventure', 'The adventure', 'La aventura', 'A aventura', 'Das Abenteuer', 'L’avventura', 'المغامرة'),
  'nous-deux-aurores': n('Aurores boréales', 'Northern lights', 'Auroras boreales', 'Auroras boreais', 'Nordlichter', 'Aurore boreali', 'الشفق القطبي'),
  'nous-deux-neige': n('Neiges', 'Snowfields', 'Nieves', 'Neves', 'Schneefelder', 'Nevi', 'الثلوج'),
};

export const NOUS_DEUX_KEYS: readonly string[] = Object.keys(NOUS_DEUX_NAMES);

const PACK_TEXT: Readonly<Record<PackLanguage, { readonly name: string; readonly description: string }>> = {
  fr: { name: 'Nous deux', description: 'Un couple vêtu de blanc doré et paré d’or, de la savane aux aurores boréales : dix-sept fonds illustrés.' },
  en: { name: 'The two of us', description: 'A couple in golden white, adorned with gold, from the savanna to the northern lights: seventeen illustrated wallpapers.' },
  es: { name: 'Nosotros dos', description: 'Una pareja vestida de blanco dorado y adornada de oro, de la sabana a la aurora boreal: diecisiete fondos ilustrados.' },
  pt: { name: 'Nós dois', description: 'Um casal vestido de branco dourado e adornado de ouro, da savana à aurora boreal: dezessete fundos ilustrados.' },
  de: { name: 'Wir zwei', description: 'Ein Paar in goldenem Weiß, mit Gold geschmückt, von der Savanne bis zum Nordlicht: siebzehn illustrierte Hintergründe.' },
  it: { name: 'Noi due', description: 'Una coppia vestita di bianco dorato e ornata d’oro, dalla savana all’aurora boreale: diciassette sfondi illustrati.' },
  ar: { name: 'نحن الاثنان', description: 'زوجان بالأبيض الذهبي ومزيّنان بالذهب، من السافانا إلى الشفق القطبي: سبع عشرة خلفية مرسومة.' },
};

const LANGUAGES = Object.keys(PACK_TEXT) as readonly PackLanguage[];

/** Un pack de fonds SERVI : ce que le registre de la passerelle publie, ses noms compris. */
export type ServedWallpaperPack = {
  readonly slug: string;
  readonly order: number;
  readonly installedByDefault: boolean;
  readonly removable: boolean;
  readonly names: Readonly<Record<PackLanguage, { readonly name: string; readonly description: string }>>;
  readonly designNames: Readonly<Record<PackLanguage, Readonly<Record<string, string>>>>;
  readonly designs: readonly AppearanceDesign[];
};

const HERE = dirname(fileURLToPath(import.meta.url));

/** Les packs de fonds servis sans être embarqués, un fichier chacun : la passerelle les lit tous. */
export const SERVED_WALLPAPER_DIR = join(HERE, '../design/appearance/wallpapers/served');

export function readServedWallpaperPacks(dir: string = SERVED_WALLPAPER_DIR): readonly ServedWallpaperPack[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as ServedWallpaperPack);
}

/** Les dix-sept fonds rendus par le générateur, lus par le contrat d'un fond, dans l'ordre de la galerie. */
export function nousDeuxDesigns(source: string): readonly AppearanceDesign[] {
  return NOUS_DEUX_KEYS.map((key) => {
    const design = parseAppearanceDesign(JSON.parse(readFileSync(join(source, `${key}.json`), 'utf8')), 'wallpaper');
    if (design === null) throw new Error(`${key} : refusé par le contrat d'un fond`);
    if (design.key !== key) throw new Error(`${key} : le fichier porte la clé ${design.key}`);
    return design;
  });
}

export function nousDeuxPack(designs: readonly AppearanceDesign[]): ServedWallpaperPack {
  return {
    slug: NOUS_DEUX_PACK,
    order: 1100,
    installedByDefault: false,
    removable: true,
    names: PACK_TEXT,
    designNames: Object.fromEntries(LANGUAGES.map((language) => [language, Object.fromEntries(NOUS_DEUX_KEYS.map((key) => [key, NOUS_DEUX_NAMES[key][language]]))])) as ServedWallpaperPack['designNames'],
    designs,
  };
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const source = process.argv[2];
  if (source === undefined) throw new Error('usage : bun scripts/compose-nous-deux-wallpapers.ts <dossier rendu par nous_deux.py>');
  const pack = nousDeuxPack(nousDeuxDesigns(resolve(source)));
  writeFileSync(join(SERVED_WALLPAPER_DIR, `${NOUS_DEUX_PACK}.json`), `${JSON.stringify(pack)}\n`);
  process.stdout.write(`${pack.designs.length} fonds posés dans le pack servi ${NOUS_DEUX_PACK}\n`);
}
