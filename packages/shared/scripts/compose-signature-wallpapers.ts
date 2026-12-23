/**
 * Pose les DIX FONDS SIGNATURE dans le pack `essentiels` (#24350), installé d'office et que personne ne retire :
 * Meeshy en peint un par défaut sous chaque type de conversation (`CONVERSATION_DEFAULT_WALLPAPERS`), donc chaque
 * client les embarque.
 *
 *   cd docs/product/fonds-signature/generateur && python3 catalogue.py .. ../../../../packages/shared/design/appearance/wallpapers/signature
 *   cd packages/shared && bun scripts/compose-signature-wallpapers.ts
 *
 * Le dessin vient des fonds de `docs/product/fonds-signature/`, traduits au contrat par `catalogue.py` ; ce script
 * les valide par le Zod partagé, les range APRÈS les modèles d'origine du pack (rejouable : il retire d'abord ceux
 * qu'il a posés) et écrit leurs noms dans les sept langues. Ensuite : la passerelle
 * (`services/gateway/scripts/generate-appearance-packs.ts`) et les copies iOS et Android (`sync-appearance-catalog-{ios,android}.ts`).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAppearanceDesign, type AppearanceDesign } from '../types/appearance-design.js';
import { SIGNATURE_WALLPAPER_PACK } from '../types/conversation-appearance.js';
import { LANGUAGES, type Language } from './illustrated-rings/packs.js';
import { upsertPacks } from './meeshy-collections/source-packs.js';
import { withWallpaperDepth } from './wallpaper-depth.js';

type Named = Readonly<Record<Language, string>>;
const n = (fr: string, en: string, es: string, pt: string, de: string, it: string, ar: string): Named => ({ fr, en, es, pt, de, it, ar });

/** Dans l'ordre de la galerie : du plus dense au plus épuré. */
export const SIGNATURE_WALLPAPER_NAMES: Readonly<Record<string, Named>> = {
  'signature-prisme': n('Prisme', 'Prism', 'Prisma', 'Prisma', 'Prisma', 'Prisma', 'منشور'),
  'signature-alphabets': n('Alphabets', 'Alphabets', 'Alfabetos', 'Alfabetos', 'Alphabete', 'Alfabeti', 'أبجديات'),
  'signature-facettes': n('Facettes', 'Facets', 'Facetas', 'Facetas', 'Facetten', 'Sfaccettature', 'أوجه'),
  'signature-bulles': n('Bulles', 'Bubbles', 'Burbujas', 'Balões', 'Blasen', 'Bolle', 'فقاعات'),
  'signature-voix': n('Voix', 'Voices', 'Voces', 'Vozes', 'Stimmen', 'Voci', 'أصوات'),
  'signature-diffusion': n('Diffusion', 'Broadcast', 'Difusión', 'Transmissão', 'Sendung', 'Diffusione', 'بث'),
  'signature-trame': n('Trame', 'Weave', 'Trama', 'Trama', 'Raster', 'Trama', 'نسيج'),
  'signature-constellation': n('Constellation', 'Constellation', 'Constelación', 'Constelação', 'Sternbild', 'Costellazione', 'كوكبة'),
  'signature-plume': n('Plume', 'Feather', 'Pluma', 'Pena', 'Feder', 'Piuma', 'ريشة'),
  'signature-routes': n('Routes', 'Routes', 'Rutas', 'Rotas', 'Routen', 'Rotte', 'طرق'),
  'signature-aurore': n('Aube', 'Dawn', 'Alba', 'Alvorada', 'Morgengrauen', 'Alba', 'فجر'),
};

export const SIGNATURE_WALLPAPER_KEYS: readonly string[] = Object.keys(SIGNATURE_WALLPAPER_NAMES);

const PACK_TEXT: Readonly<Record<Language, { readonly name: string; readonly description: string }>> = {
  fr: { name: 'Essentiels', description: 'Les motifs et dégradés de base, et les onze fonds signature de Meeshy.' },
  en: { name: 'Essentials', description: 'The basic patterns and gradients, and Meeshy’s eleven signature wallpapers.' },
  es: { name: 'Esenciales', description: 'Los motivos y degradados básicos, y los once fondos de firma de Meeshy.' },
  pt: { name: 'Essenciais', description: 'Os padrões e gradientes de base, e os onze fundos assinatura da Meeshy.' },
  de: { name: 'Essentials', description: 'Die Grundmuster und Verläufe und die elf Signatur-Hintergründe von Meeshy.' },
  it: { name: 'Essenziali', description: 'I motivi e le sfumature di base, e gli undici sfondi firma di Meeshy.' },
  ar: { name: 'الأساسيات', description: 'الأنماط والتدرجات الأساسية، والخلفيات الإحدى عشرة المميّزة من Meeshy.' },
};

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * Les onze fonds, un fichier chacun (`design/appearance/wallpapers/signature/<clé>.json`) : le fil web ne charge que
 * celui du type de sa conversation, jamais le catalogue entier (#24363). Chacun est lu par le contrat d'un FOND ; un seul
 * refus arrête tout.
 */
export const SIGNATURE_WALLPAPER_SOURCE = join(HERE, '../design/appearance/wallpapers/signature');

export function signatureWallpapers(source: string = SIGNATURE_WALLPAPER_SOURCE): readonly AppearanceDesign[] {
  const designs = SIGNATURE_WALLPAPER_KEYS.map((key) => withWallpaperDepth(JSON.parse(readFileSync(join(source, `${key}.json`), 'utf8')) as { readonly key: string }));
  const parsed = designs.map((design) => {
    const checked = parseAppearanceDesign(design, 'wallpaper');
    if (checked === null) throw new Error(`${(design as { key?: string }).key} : refusé par le contrat d'un fond`);
    return design as AppearanceDesign;
  });
  const keys = parsed.map((design) => design.key);
  if (JSON.stringify(keys) !== JSON.stringify(SIGNATURE_WALLPAPER_KEYS)) throw new Error(`fonds signature inattendus : ${keys.join(', ')}`);
  return parsed;
}

type SourcePack = { readonly slug: string; readonly designs: readonly { readonly key: string }[] };

/** Le pack, ses modèles d'origine d'abord, puis les onze fonds — qu'il ait déjà été composé ou non. */
export function withSignatureWallpapers<Pack extends SourcePack>(pack: Pack, signature: readonly AppearanceDesign[]): Pack {
  return { ...pack, designs: [...pack.designs.filter((design) => !SIGNATURE_WALLPAPER_KEYS.includes(design.key)), ...signature] };
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const design = resolve(HERE, '../design/appearance');
  const path = join(design, 'wallpapers/designs.json');
  const text = readFileSync(path, 'utf8');
  const pack = (JSON.parse(text) as { packs: readonly SourcePack[] }).packs.find((candidate) => candidate.slug === SIGNATURE_WALLPAPER_PACK);
  if (pack === undefined) throw new Error(`le pack ${SIGNATURE_WALLPAPER_PACK} manque à la source`);
  writeFileSync(path, upsertPacks(text, [withSignatureWallpapers(pack, signatureWallpapers())]));
  for (const language of LANGUAGES) {
    const stringsPath = join(design, `strings/${language}.json`);
    const strings = JSON.parse(readFileSync(stringsPath, 'utf8')) as { packs: Record<string, unknown>; designs: Record<string, string> };
    strings.packs[SIGNATURE_WALLPAPER_PACK] = PACK_TEXT[language];
    for (const [key, names] of Object.entries(SIGNATURE_WALLPAPER_NAMES)) strings.designs[key] = names[language];
    writeFileSync(stringsPath, `${JSON.stringify(strings, null, 2)}\n`);
  }
  process.stdout.write(`${SIGNATURE_WALLPAPER_KEYS.length} fonds signature posés dans ${SIGNATURE_WALLPAPER_PACK}\n`);
}
