/**
 * `bun tools/stickers-generateurs/packs-thematiques/decoupage.ts [--check]` (#23999, #24015) — range chaque
 * sticker du catalogue dans son pack THÉMATIQUE, d'après `regles.ts`, et écrit ce que le découpage produit :
 *
 *   apps/web/public/stickers/catalogue/core.json         `f` = le pack, `n` = la clé quand elle n'est pas le nom, `o` = la sorte
 *   apps/web/public/stickers/catalogue/<langue>.json     le nom et la description de chaque pack, sept langues
 *   packages/shared/types/sticker-catalogue-packs.ts     la liste des packs (`STICKER_CATALOGUE_PACKS`)
 *   packages/MeeshySDK/…/StickerCataloguePack+Drawn.swift la même liste, pour le SDK iOS (`StickerCataloguePack.drawn`)
 *   packages/shared/design/sticker-packs/aliases.json    l'ancien id → le nouveau, servi par la passerelle
 *
 * L'identifiant d'un sticker est `créateur.pack.clé` (`meeshy.humour.fou-rire`) : `f` en donne le pack, `n`
 * la clé quand le découpage l'a renommée (Mee et Meo perdent leur préfixe), son nom de dossier sinon : le
 * catalogue est embarqué, chaque octet compte. Son `id` d'hier (`fait-main.combo-fiche-0`) RESTE dans le catalogue : il adresse ses dessins et ses
 * films, et c'est lui que la table d'alias traduit. Rien ne se perd d'un passage à l'autre : la destination
 * d'un sticker ne se lit que dans son dossier et ses attributs (catégorie, style, personnage), jamais dans
 * son pack courant — sauf pour les Instants, rangés en treize packs par #23748, dont le pack d'hier
 * (`meeshy-instants-heure`) et celui d'aujourd'hui (`instants-heure`) se lisent l'un dans l'autre. Le script
 * est donc IDEMPOTENT : rejoué sur sa propre sortie, il la rend à l'octet.
 *
 * `--check` n'écrit rien et rend 1 si un fichier a dérivé de ce que les règles produisent.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FAIT_MAIN,
  KEPT_DIRS,
  LANGUAGES,
  LIVE_CATEGORIES,
  MEE_MOMENT_CATEGORIES,
  MONDE_REEL_STYLES,
  MOQUERIE_STYLES_MOQUERIES,
  MOQUEURS,
  MORT_DE_RIRE_STYLES_MDR,
  PACKS,
  PUBLISHER,
  type Language,
  type Named,
  type PackRule,
  type Stage,
} from './regles';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../../..');
const CATALOGUE = join(ROOT, 'apps/web/public/stickers/catalogue');
export const OUTPUTS = {
  core: join(CATALOGUE, 'core.json'),
  doc: (language: Language) => join(CATALOGUE, `${language}.json`),
  packs: join(ROOT, 'packages/shared/types/sticker-catalogue-packs.ts'),
  swiftPacks: join(ROOT, 'packages/MeeshySDK/Sources/MeeshySDK/Stickers/StickerCataloguePack+Drawn.swift'),
  aliases: join(ROOT, 'packages/shared/design/sticker-packs/aliases.json'),
} as const;

/** La sorte d'un sticker (#23999) : fixe, animé, rempli à l'envoi (instant), ou mis à jour en direct (live). */
export type Sort = 'fixed' | 'animated' | 'instant' | 'live';

export type CoreEntry = Readonly<Record<string, unknown>> & {
  readonly id: string;
  readonly f: string;
  readonly c: string;
  readonly r: 'svg' | 'mee';
  readonly d?: string;
  readonly s?: string;
  readonly w?: string;
};
export type Core = Readonly<Record<string, unknown>> & { readonly stickers: readonly CoreEntry[] };
export type LanguageDoc = Readonly<Record<string, unknown>> & { readonly packs: Readonly<Record<string, Named>> };
type FilmShelves = { readonly films: Readonly<Record<string, Readonly<Record<string, unknown>>>> };
type InstantLines = { readonly items: Readonly<Record<string, unknown>>; readonly scales: Readonly<Record<string, unknown>> };

export type SplitSources = {
  readonly core: Core;
  readonly docs: Readonly<Record<Language, LanguageDoc>>;
  readonly films: readonly FilmShelves[];
  readonly instantLines: InstantLines;
};

/** Le pack d'hier de chaque dossier (le catalogue d'avant #23999), sauf les Instants, rangés en treize packs. */
export const LEGACY_PACK_OF_DIR: Readonly<Record<string, string>> = {
  mee: 'mee',
  meo: 'meo',
  'mee-et-meo': 'mee-et-meo',
  animes: 'meeshy-animes',
  moqueurs: 'meeshy-moqueurs',
  'moqueurs-dessins': 'meeshy-moqueurs-dessins',
  'fait-main': 'meeshy-fait-main',
  'monde-reel': 'meeshy-monde-reel',
  'nouveau-trait': 'mee-meo-nouveau-trait',
  calendrier: 'meeshy-calendrier',
  'meteo-fetes': 'meeshy-meteo-fetes',
  lieux: 'meeshy-lieux',
  monuments: 'meeshy-monuments',
  duos: 'meeshy-duos',
  kawaii: 'meeshy-kawaii',
  droles: 'meeshy-droles',
  culture: 'meeshy-culture',
  geek: 'meeshy-geek',
  v1: 'meeshy-v1',
};

const dirOf = (entry: Pick<CoreEntry, 'id'>): string => entry.id.slice(0, entry.id.indexOf('.'));
const nameOf = (entry: Pick<CoreEntry, 'id'>): string => entry.id.slice(entry.id.indexOf('.') + 1);

/** Le thème d'un Instant, lu dans son pack d'hier (`meeshy-instants-heure`) ou d'aujourd'hui (`instants-heure`). */
const instantsPackOf = (entry: CoreEntry): string => {
  const slug = entry.f.replace(/^meeshy-/, '');
  if (!/^instants-[a-z]+$/.test(slug)) throw new Error(`${entry.id} : l'Instant est rangé dans « ${entry.f} », qui n'est pas un pack d'Instants`);
  return slug;
};

const moqueursPackOf = (entry: CoreEntry): string => {
  if (entry.c === 'moquerie') return MOQUERIE_STYLES_MOQUERIES.includes(entry.s ?? '') ? 'moqueries' : 'cheh';
  if (entry.c === 'mort-de-rire') return MORT_DE_RIRE_STYLES_MDR.includes(entry.s ?? '') ? 'mdr' : 'ptdr';
  const pack = MOQUEURS[entry.c];
  if (pack === undefined) throw new Error(`${entry.id} : la catégorie moqueuse « ${entry.c} » n'a pas de pack`);
  return pack;
};

const mondeReelPackOf = (entry: CoreEntry): string => {
  if (entry.c === 'animal') return 'animaux';
  if (entry.c === 'situation') return 'situations';
  if (!MONDE_REEL_STYLES.includes(entry.s ?? '')) throw new Error(`${entry.id} : le style « ${entry.s} » n'a pas de pack`);
  return `monde-${entry.s}`;
};

/**
 * Le SOCLE d'un pack (#24016) : `<dossier>.socle-<pack>-<sorte>`, dessiné par `tools/stickers-generateurs/socle/`
 * dans le dossier du style qu'il partage. Il entre dans le pack que son nom porte, sous le nom de sa sorte
 * (`texte`, `heure`, `position`, `rebours`, `trajet`) : `meeshy.<pack>.<sorte>`.
 */
const SOCLE = /^socle-([a-z0-9-]+)-([a-z]+)$/;

/** Le pack et la clé d'un sticker : son dossier et ses attributs, jamais un rang. */
export function destinationOf(entry: CoreEntry): { readonly pack: string; readonly key: string } {
  const dir = dirOf(entry);
  const name = nameOf(entry);
  const socle = SOCLE.exec(name);
  if (socle !== null) return { pack: socle[1] as string, key: socle[2] as string };
  switch (dir) {
    case 'mee':
    case 'meo': {
      const pack = `${dir}-${MEE_MOMENT_CATEGORIES.includes(entry.c) ? 'moments' : 'emotions'}`;
      return { pack, key: name.startsWith(`${dir}-`) ? name.slice(dir.length + 1) : name };
    }
    case 'fait-main': {
      const pack = FAIT_MAIN[entry.c];
      if (pack === undefined) throw new Error(`${entry.id} : la catégorie « ${entry.c} » n'a pas de pack fait main`);
      return { pack, key: name };
    }
    case 'moqueurs':
      return { pack: moqueursPackOf(entry), key: name };
    case 'monde-reel':
      return { pack: mondeReelPackOf(entry), key: name };
    case 'nouveau-trait':
      return { pack: entry.w === 'meo' ? 'trait-meo' : 'trait-mee', key: name };
    case 'instants':
      return { pack: instantsPackOf(entry), key: name };
    default: {
      const pack = KEPT_DIRS[dir];
      if (pack === undefined) throw new Error(`${entry.id} : le dossier « ${dir} » n'a pas de pack`);
      return { pack, key: name };
    }
  }
}

/** Le pack d'hier d'un sticker, d'après son dossier, ou, pour un Instant, d'après son thème. */
export const legacyPackOf = (entry: CoreEntry): string => {
  const dir = dirOf(entry);
  if (dir === 'instants') return `meeshy-${instantsPackOf(entry)}`;
  const legacy = LEGACY_PACK_OF_DIR[dir];
  if (legacy === undefined) throw new Error(`${entry.id} : le dossier « ${dir} » n'avait pas de pack`);
  return legacy;
};

/** La sorte, DÉCLARÉE : un Instant écrit une donnée à l'envoi ; un trajet ou un compte à rebours la suit en direct. */
export function sortOf(entry: CoreEntry, sources: Pick<SplitSources, 'films' | 'instantLines'>): Sort {
  const fills = entry.d !== undefined || sources.instantLines.items[entry.id] !== undefined || sources.instantLines.scales[entry.id] !== undefined;
  if (fills) return LIVE_CATEGORIES.includes(entry.c) ? 'live' : 'instant';
  const dir = dirOf(entry);
  const name = nameOf(entry);
  const filmed = sources.films.some((shelves) => shelves.films[dir]?.[name] !== undefined);
  return entry.r === 'mee' || filmed ? 'animated' : 'fixed';
}

export const canonicalStickerId = (pack: string, key: string): string => `${PUBLISHER}.${pack}.${key}`;

export type StickerAliases = {
  readonly generated: string;
  readonly version: 1;
  readonly publisher: string;
  /** L'ancien pack → son dossier et les packs qui l'ont remplacé, dans l'ordre de l'étagère. */
  readonly packs: Readonly<Record<string, { readonly dir: string; readonly successors: readonly string[] }>>;
  /** L'ancien id d'un sticker (`<dossier>.<nom>`, qui est aussi `<dossier>/<clé d'hier>`) → `<pack>/<clé>`. */
  readonly items: Readonly<Record<string, string>>;
};

export type Split = {
  readonly core: Core;
  readonly docs: Readonly<Record<Language, LanguageDoc>>;
  readonly packsModule: string;
  readonly swiftPacks: string;
  readonly aliases: StickerAliases;
};

const ALIASES_NOTICE = 'GÉNÉRÉ par `bun tools/stickers-generateurs/packs-thematiques/decoupage.ts` (#23999) — ne pas éditer. Ancien id de sticker ou de pack → son identifiant `créateur.pack.clé`.';

const byKey = <T>(record: Readonly<Record<string, T>>): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(record).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));

/** Le nom d'un pack dans une langue : ses règles, sinon celui du pack d'hier dont il hérite. */
function namedIn(rule: PackRule, language: Language, docs: SplitSources['docs']): Named | undefined {
  if (rule.names !== undefined) return rule.names[language];
  if (rule.from === undefined) throw new Error(`le pack ${rule.slug} n'a ni nom ni pack d'hier`);
  return docs[language].packs[rule.slug] ?? docs[language].packs[rule.from];
}

function packsModuleOf(rules: readonly PackRule[]): string {
  const line = (rule: PackRule): string => {
    const drawnIn = rule.drawnIn === undefined ? '' : `, drawnIn: [${rule.drawnIn.map((language) => `'${language}'`).join(', ')}]`;
    const cover = rule.cover === undefined ? '' : `, cover: '${rule.cover}'`;
    return `  { slug: '${rule.slug}', dir: '${rule.dir}', render: '${rule.render}', stage: '${rule.stage}'${drawnIn}${cover} },`;
  };
  return [
    '/**',
    ' * GÉNÉRÉ par `bun tools/stickers-generateurs/packs-thematiques/decoupage.ts` (#23999) — ne pas éditer.',
    ' *',
    ' * Les packs THÉMATIQUES du catalogue, dans l’ordre de l’étagère : un style sur un thème, de 30 à 60',
    ' * stickers. `dir` est le dossier de leurs dessins ; un dossier en nourrit plusieurs. Les règles du',
    ' * découpage vivent dans `tools/stickers-generateurs/packs-thematiques/regles.ts`.',
    ' */',
    'export const STICKER_CATALOGUE_PACKS = [',
    ...rules.map(line),
    '] as const;',
    '',
  ].join('\n');
}

/**
 * Les packs d'hier et leur étape : un client qui relit un catalogue gardé d'avant le découpage les présente encore à
 * leur place, l'archive comprise.
 */
const LEGACY_STAGES: readonly (readonly [string, Stage])[] = [
  ...Object.values(LEGACY_PACK_OF_DIR).filter((slug) => !['mee', 'meo', 'mee-et-meo'].includes(slug)).map(
    (slug): readonly [string, Stage] => [slug, slug === 'meeshy-v1' ? 'archive' : ['meeshy-calendrier', 'meeshy-meteo-fetes', 'meeshy-lieux', 'meeshy-monuments', 'meeshy-duos', 'meeshy-kawaii', 'meeshy-droles', 'meeshy-culture', 'meeshy-geek'].includes(slug) ? 'apercu' : 'stable'],
  ),
  ...['heure', 'jours', 'meteo', 'route', 'voyage', 'sport', 'routines', 'mobile', 'ecrans', 'lien', 'pratique', 'fetes', 'jeux'].map((theme): readonly [string, Stage] => [`meeshy-instants-${theme}`, 'stable']),
];

function swiftPacksOf(rules: readonly PackRule[]): string {
  const stage = (value: Stage): string => (value === 'apercu' ? '.preview' : `.${value}`);
  const line = ([slug, value]: readonly [string, Stage]) => `        StickerCataloguePack(slug: "${slug}", stage: ${stage(value)}),`;
  const drawn = rules.filter((rule) => rule.render === 'svg').map((rule) => [rule.slug, rule.stage] as const);
  return [
    '// GÉNÉRÉ par `bun tools/stickers-generateurs/packs-thematiques/decoupage.ts` (#23999) — ne pas éditer.',
    '',
    'extension StickerCataloguePack {',
    '    /// Les packs dessinés que ce binaire connaît, dans l’ordre de l’étagère : les packs thématiques (#23999), puis',
    '    /// ceux d’avant le découpage, qu’un catalogue gardé peut encore nommer. Les packs de Mee et de Meo n’y sont pas :',
    '    /// la feuille a déjà leurs pages.',
    '    public static let drawn: [StickerCataloguePack] = [',
    ...[...drawn, ...LEGACY_STAGES].map(line),
    '    ]',
    '}',
    '',
  ].join('\n');
}

/** Le découpage entier, en mémoire. */
export function decoupe(sources: SplitSources): Split {
  const rules = new Map(PACKS.map((rule) => [rule.slug, rule] as const));
  const placed = sources.core.stickers.map((entry) => {
    const destination = destinationOf(entry);
    if (!rules.has(destination.pack)) throw new Error(`${entry.id} : le pack « ${destination.pack} » n'est pas dans les règles`);
    return { entry, ...destination, legacy: legacyPackOf(entry), sort: sortOf(entry, sources) };
  });
  const seen = new Set<string>();
  placed.forEach(({ entry, pack, key }) => {
    const id = canonicalStickerId(pack, key);
    if (seen.has(id)) throw new Error(`${entry.id} : l'identifiant ${id} est déjà pris`);
    seen.add(id);
  });
  const empty = PACKS.filter((rule) => !placed.some((sticker) => sticker.pack === rule.slug)).map((rule) => rule.slug);
  if (empty.length > 0) throw new Error(`packs sans sticker : ${empty.join(', ')}`);
  const coverless = PACKS.filter((rule) => rule.cover !== undefined && !placed.some((sticker) => sticker.pack === rule.slug && sticker.key === rule.cover));
  if (coverless.length > 0) throw new Error(`couverture hors du pack : ${coverless.map((rule) => `${rule.slug}/${rule.cover}`).join(', ')}`);

  const stickers = placed.map(({ entry, pack, key, sort }) => {
    const { id, f: _f, n: _n, o: _o, ...rest } = entry;
    const renamed = key === nameOf(entry) ? {} : { n: key };
    return { id, f: pack, ...renamed, o: sort, ...rest } as unknown as CoreEntry;
  });
  const docs = Object.fromEntries(
    LANGUAGES.map((language) => {
      const doc = sources.docs[language];
      const named = PACKS.flatMap((rule) => {
        const name = namedIn(rule, language, sources.docs);
        return name === undefined ? [] : [[rule.slug, name] as const];
      });
      return [language, { ...doc, packs: { ...doc.packs, ...Object.fromEntries(named) } }];
    }),
  ) as Record<Language, LanguageDoc>;
  const order = PACKS.map((rule) => rule.slug);
  const legacy = [...new Set(placed.map((sticker) => sticker.legacy))];
  const packs = Object.fromEntries(
    legacy.map((slug) => {
      const mine = placed.filter((sticker) => sticker.legacy === slug);
      const successors = order.filter((pack) => mine.some((sticker) => sticker.pack === pack));
      return [slug, { dir: dirOf(mine[0]!.entry), successors }] as const;
    }),
  );
  const items = Object.fromEntries(placed.map(({ entry, pack, key }) => [entry.id, `${pack}/${key}`] as const));
  return {
    core: { ...sources.core, stickers },
    docs,
    packsModule: packsModuleOf(PACKS),
    swiftPacks: swiftPacksOf(PACKS),
    aliases: { generated: ALIASES_NOTICE, version: 1, publisher: PUBLISHER, packs: byKey(packs), items: byKey(items) },
  };
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

export function readSplitSources(): SplitSources {
  return {
    core: readJson<Core>(OUTPUTS.core),
    docs: Object.fromEntries(LANGUAGES.map((language) => [language, readJson<LanguageDoc>(OUTPUTS.doc(language))])) as Record<Language, LanguageDoc>,
    films: [readJson<FilmShelves>(join(CATALOGUE, 'films.json')), readJson<FilmShelves>(join(CATALOGUE, 'films-instants.json'))],
    instantLines: readJson<InstantLines>(join(CATALOGUE, 'instants-lignes.json')),
  };
}

/** Le texte de chaque fichier, tel que le dépôt le garde : le catalogue minifié, la table d'alias une entrée par ligne. */
export function splitFiles(split: Split): ReadonlyMap<string, string> {
  const aliasLines = (record: Readonly<Record<string, unknown>>): string =>
    Object.entries(record).map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n');
  const aliases = [
    '{',
    `  "generated": ${JSON.stringify(split.aliases.generated)},`,
    `  "version": ${split.aliases.version},`,
    `  "publisher": ${JSON.stringify(split.aliases.publisher)},`,
    '  "packs": {',
    aliasLines(split.aliases.packs),
    '  },',
    '  "items": {',
    aliasLines(split.aliases.items),
    '  }',
    '}',
    '',
  ].join('\n');
  return new Map<string, string>([
    [OUTPUTS.core, JSON.stringify(split.core)],
    ...LANGUAGES.map((language) => [OUTPUTS.doc(language), JSON.stringify(split.docs[language])] as const),
    [OUTPUTS.packs, split.packsModule],
    [OUTPUTS.swiftPacks, split.swiftPacks],
    [OUTPUTS.aliases, aliases],
  ]);
}

function main(): void {
  const check = process.argv.includes('--check');
  const files = splitFiles(decoupe(readSplitSources()));
  const drift = [...files].filter(([path, text]) => {
    try {
      return readFileSync(path, 'utf8') !== text;
    } catch {
      return true;
    }
  });
  if (check) {
    if (drift.length === 0) {
      process.stdout.write(`découpage : ${files.size} fichiers conformes aux règles.\n`);
      return;
    }
    process.stderr.write(`découpage : ${drift.length} fichier(s) dérivé(s) des règles :\n${drift.map(([path]) => `  ${path}`).join('\n')}\n`);
    process.exit(1);
  }
  drift.forEach(([path, text]) => writeFileSync(path, text));
  process.stdout.write(`découpage : ${drift.length} fichier(s) écrit(s) sur ${files.size}.\n`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
