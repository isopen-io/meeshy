#!/usr/bin/env node
// Cliquet — **toute colonne d'enum non optionnelle d'un record GRDB a son repli
// de lecture ou sa purge déclarée** (#25058, suite de #25049 et #24931).
//
// LE DÉFAUT QU'IL FERME
//
// Une colonne SQLite qui porte le `rawValue` d'un enum devient INDÉCODABLE dès
// qu'elle contient une valeur que ce build ne connaît pas — un cas retiré
// depuis, ou un cas qu'une version PLUS RÉCENTE a gravé avant un retour en
// arrière. Et ce qui coûte n'est pas la ligne fautive : `fetchAll` lève pour le
// LOT ENTIER, donc le voisinage part avec elle.
//
//   - #24931 l'a mesuré sur `outbox.kind` : une ligne illisible et la file
//     entière cesse de partir, messages non envoyés compris.
//   - #25049 l'a mesuré sur `messages.state` : une ligne illisible et c'est le
//     fil ENTIER de la conversation qui disparaît.
//
// **Les deux ont fermé UNE colonne nommée à la main.** Rien ne dérivait
// l'ensemble, donc rien ne disait s'il en existait une troisième. Il en existait
// une — `outbox.status` — et elle ne tenait aucune des deux propriétés (relevée
// par ce cliquet, fermée dans le même lot).
//
// > Deux sites corrigés à la main ne font pas une propriété : ils font une liste
// > de deux (leçon 261). Une énumération porte toujours une seconde affirmation,
// > « ce sont LES sites », que personne ne vérifie.
//
// CE QU'IL EXIGE, ET CE QU'IL N'IMPOSE PAS
//
// Il n'impose PAS un remède : le juste dépend de la VALEUR de la ligne
// (ADR `2026-12-20-une-valeur-d-enum-persiste-inconnue-se-replie-a-la-lecture-elle-ne-purge-pas-25049.md`).
// Une ligne qui ne vaut rien sans son enum se PURGE ; une ligne qui porte le
// contenu de l'utilisateur se REPLIE. Il exige qu'il y en ait un, et que le
// choix soit écrit quelque part qu'on puisse relire.
//
//   - **Repli** : l'enum porte `fromDatabaseValue(` ET `init(from decoder:`.
//     Les DEUX, parce qu'un record GRDB `Codable` se décode par l'un ou par
//     l'autre selon la colonne et la version de GRDB (#25049) : n'en fermer
//     qu'un ferait tenir la propriété par la cuisine interne d'une dépendance,
//     que rien ici ne garde — et le cliquet passerait au vert sans qu'elle
//     tienne.
//   - **Purge** : une entrée du registre `DECLARED_PURGES` ci-dessous, avec son
//     site. Une exemption dont le site a disparu, ou qui ne dérive plus de
//     `allCases`, ROUGIT — sans quoi l'exemption survivrait à sa raison d'être.
//
// MÉTHODOLOGIE (dérivée du contenu, jamais d'une liste de colonnes)
//
// 1. Lit le Swift des racines client, hors tests.
// 2. Retire commentaires et littéraux de chaîne — sans quoi la prose de cette
//    famille de fichiers, qui NOMME ces colonnes, se compterait elle-même.
// 3. Relève les enums à `rawValue` scalaire (seuls ceux-là tiennent dans une
//    colonne) et les types conformes à `FetchableRecord` (déclaration ou
//    extension) — c'est `FetchableRecord` qui fait décoder, donc c'est lui le
//    signal, pas `PersistableRecord`.
// 4. Pour chaque record, relève ses propriétés STOCKÉES (une déclaration qui
//    ouvre une accolade est calculée, pas stockée ; un enum ne vit pas dans une
//    extension, donc seul le corps de la déclaration compte).
// 5. Garde celles dont le type est un de ces enums ET qui ne sont PAS
//    optionnelles — une colonne optionnelle rend `nil` sur une valeur inconnue,
//    ce qui est déjà un repli.
// 6. Exige de chacune un remède, et NOMME la colonne (`table.colonne`) quand
//    il manque.
//
// NON-VACUITÉ
//
// Un relevé vide ne rend pas moins de résultats : il rend ZÉRO contrevenant, et
// zéro contrevenant a la forme d'une autorisation (CLAUDE.md § relevé partiel).
// Le cliquet ROUGIT donc si son corpus de records, d'enums ou de colonnes est
// vide, et `--self-test` prouve la dérivation sur des sources synthétiques,
// dont le cas « un seul des deux chemins de décodage fermé ».

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const REPO = new URL('..', import.meta.url).pathname.replace(/\/$/, '');

// Les racines de SOURCE livrée. Un record peut naître ailleurs que dans le SDK
// — une extension persiste, elle aussi — donc la liste couvre les cibles
// embarquées, pas seulement `Sources`.
//
// **Une racine absente est un ÉCHEC, pas un saut** (`assertRootsExist`). Le
// premier jet déclarait `apps/ios/MeeshyNotificationService`, qui n'existe pas
// (la cible s'appelle `MeeshyNotificationExtension`) : `existsSync` la sautait
// en silence, et le cliquet rendait un verdict en ayant lu une racine de moins
// que ce qu'il annonçait. Un corpus amputé rend ZÉRO contrevenant, et zéro
// contrevenant a la forme d'une autorisation.
const SOURCE_ROOTS = [
  'packages/MeeshySDK/Sources',
  'apps/ios/Meeshy',
  'apps/ios/MeeshyNotificationExtension',
  'apps/ios/MeeshyNotificationContentExtension',
  'apps/ios/MeeshyShareExtension',
  'apps/ios/MeeshyBroadcastExtension',
  'apps/ios/MeeshyWidgets',
];

const EXCLUDED_DIR_NAMES = new Set([
  'Tests', 'MeeshyTests', 'MeeshyUITests', 'MeeshyUIDeviceTests', '.build', 'build',
]);

// Les types de `rawValue` qui tiennent dans une colonne SQLite scalaire. Un
// enum sans `rawValue` ne s'y encode pas en scalaire, donc il n'est pas visé.
const SCALAR_RAW_TYPES = new Set([
  'String', 'Int', 'Int8', 'Int16', 'Int32', 'Int64',
  'UInt', 'UInt8', 'UInt16', 'UInt32', 'UInt64', 'Double',
]);

// ---------------------------------------------------------------------------
// Registre des PURGES déclarées — une colonne dont le remède juste est de jeter
// la ligne, parce qu'elle ne vaut rien sans son enum. Chaque entrée porte son
// site ET sa raison ; `site` doit exister et dériver de `allCases`, sinon
// l'exemption rougit.
// ---------------------------------------------------------------------------
const DECLARED_PURGES = {
  'outbox.kind': {
    site: 'packages/MeeshySDK/Sources/MeeshySDK/Persistence/OutboxUnknownKindPurge.swift',
    derivesFrom: 'OutboxKind.allCases',
    issue: '#24931',
    reason:
      "Une ligne d'outbox dont le genre est inconnu ne peut être dépêchée par " +
      "aucune branche, ni s'afficher sur aucune surface : la garder reviendrait " +
      'à garder la panne.',
  },
};

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

function swiftFilesUnder(root) {
  const absolute = join(REPO, root);
  if (!existsSync(absolute)) return [];
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        if (!EXCLUDED_DIR_NAMES.has(entry)) walk(path);
      } else if (entry.endsWith('.swift')) {
        found.push(path);
      }
    }
  };
  walk(absolute);
  return found;
}

/// Retire commentaires de ligne, commentaires de bloc et littéraux de chaîne.
/// Sans cela, les doc-comments de cette famille — qui citent `outbox.status` et
/// `messages.state` en toutes lettres — se compteraient comme du code.
export function stripCommentsAndStrings(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const two = source.slice(i, i + 2);
    if (two === '//') {
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (two === '/*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (source.slice(i, i + 2) === '/*') { depth += 1; i += 2; continue; }
        if (source.slice(i, i + 2) === '*/') { depth -= 1; i += 2; continue; }
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      continue;
    }
    if (source.slice(i, i + 3) === '"""') {
      i += 3;
      while (i < n && source.slice(i, i + 3) !== '"""') {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 3;
      out += '""';
      continue;
    }
    if (source[i] === '"') {
      i += 1;
      while (i < n && source[i] !== '"') {
        if (source[i] === '\\') i += 1;
        i += 1;
      }
      i += 1;
      out += '""';
      continue;
    }
    out += source[i];
    i += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dérivation
// ---------------------------------------------------------------------------

/// Le corps `{ … }` qui suit `startIndex`, par comptage d'accolades.
function bodyAfter(code, startIndex) {
  const open = code.indexOf('{', startIndex);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1;
    else if (code[i] === '}') {
      depth -= 1;
      if (depth === 0) return code.slice(open + 1, i);
    }
  }
  return null;
}

const DECLARATION_RE =
  /(?:^|\n)[ \t]*(?:public |internal |private |fileprivate |final |open )*(struct|class|enum|actor)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*([^{\n]*))?/g;

const EXTENSION_RE =
  /(?:^|\n)[ \t]*(?:public |internal |private |fileprivate )*extension\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*([^{\n]*))?/g;

/// Les propriétés STOCKÉES d'un corps de type : `var`/`let` au premier niveau
/// dont la déclaration n'ouvre pas d'accolade (sinon elle est calculée) et ne
/// porte pas d'affectation d'un appel (qui n'est pas une colonne non plus —
/// `static let databaseTableName = "…"`).
export function storedProperties(body) {
  const properties = [];
  let depth = 0;
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim();
    if (depth === 0) {
      const match = line.match(
        /^(?:public |internal |private |fileprivate |private\(set\) |public private\(set\) )*(var|let)\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([^={]+?)\s*(?:=\s*.+)?$/,
      );
      if (match && !line.includes('{') && !line.startsWith('static ')) {
        properties.push({ name: match[2], type: match[3].trim() });
      }
    }
    for (const character of rawLine) {
      if (character === '{') depth += 1;
      else if (character === '}') depth = Math.max(0, depth - 1);
    }
  }
  return properties;
}

/// Le relevé entier, sur une carte `chemin → source Swift`. Pur, pour que
/// `--self-test` le joue sur des sources synthétiques.
export function analyze(sources) {
  const rawEnums = new Map();     // nom → { rawType, file }
  const records = new Map();      // nom → { file, body, tableName }
  const conformances = new Map(); // nom → Set<protocole> (déclaration + extensions)
  const members = new Map();      // nom → texte de tous ses corps (déclaration + extensions)

  const noteConformance = (type, list) => {
    if (!list) return;
    const set = conformances.get(type) ?? new Set();
    for (const part of list.split(',')) set.add(part.trim().split('<')[0]);
    conformances.set(type, set);
  };
  const noteMembers = (type, body) => {
    if (body == null) return;
    members.set(type, (members.get(type) ?? '') + '\n' + body);
  };

  for (const [file, rawSource] of sources) {
    const code = stripCommentsAndStrings(rawSource);

    for (const match of code.matchAll(DECLARATION_RE)) {
      const [, keyword, name, inheritance] = match;
      noteConformance(name, inheritance);
      const body = bodyAfter(code, match.index + match[0].length - 1);
      noteMembers(name, body);

      if (keyword === 'enum') {
        const first = inheritance?.split(',')[0]?.trim();
        if (first && SCALAR_RAW_TYPES.has(first)) {
          rawEnums.set(name, { rawType: first, file });
        }
      } else if (body != null) {
        const table = body.match(
          /static\s+let\s+databaseTableName\s*=\s*""/,
        );
        records.set(name, { file, body, hasTableNameLiteral: Boolean(table) });
      }
    }

    for (const match of code.matchAll(EXTENSION_RE)) {
      const [, name, inheritance] = match;
      noteConformance(name, inheritance);
      noteMembers(name, bodyAfter(code, match.index + match[0].length - 1));
    }
  }

  // Le nom de table ne survit pas au retrait des littéraux : on le relit sur la
  // source brute, par record, pour pouvoir NOMMER la colonne.
  const tableNames = new Map();
  for (const [file, rawSource] of sources) {
    for (const match of rawSource.matchAll(
      /(?:^|\n)[ \t]*(?:public |internal |private )*(?:struct|class|final class|actor)\s+([A-Za-z_][A-Za-z0-9_]*)/g,
    )) {
      const name = match[1];
      const body = bodyAfter(rawSource, match.index + match[0].length);
      const table = body?.match(/static\s+let\s+databaseTableName\s*=\s*"([^"]+)"/);
      if (table) tableNames.set(name, table[1]);
    }
    void file;
  }

  const fetchable = [...records.keys()].filter((name) =>
    conformances.get(name)?.has('FetchableRecord'),
  );

  const columns = [];
  for (const recordName of fetchable) {
    const record = records.get(recordName);
    for (const property of storedProperties(record.body)) {
      const optional = property.type.endsWith('?');
      const bare = property.type.replace(/\?+$/, '').trim();
      if (!rawEnums.has(bare)) continue;
      columns.push({
        record: recordName,
        table: tableNames.get(recordName) ?? recordName,
        column: property.name,
        enumName: bare,
        optional,
        file: record.file,
      });
    }
  }

  const fallbackFor = (enumName) => {
    const text = members.get(enumName) ?? '';
    return {
      databaseValue: /static\s+func\s+fromDatabaseValue\s*\(/.test(text),
      decodable: /init\s*\(\s*from\s+decoder\s*:/.test(text),
    };
  };

  return { rawEnums, records, fetchable, columns, fallbackFor, members };
}

// ---------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------

function verdictFor(analysis, { purges = DECLARED_PURGES, repoRoot = REPO } = {}) {
  const problems = [];
  const held = [];

  for (const column of analysis.columns) {
    if (column.optional) continue;
    const key = `${column.table}.${column.column}`;
    const purge = purges[key];
    if (purge) {
      const absolute = join(repoRoot, purge.site);
      if (!existsSync(absolute)) {
        problems.push(
          `${key} — purge déclarée (${purge.issue}) dont le site a DISPARU : ${purge.site}. ` +
            `Une exemption ne survit pas à sa raison d'être : rétablir le site, ou retirer l'entrée et donner à ${column.enumName} son repli.`,
        );
        continue;
      }
      if (!readFileSync(absolute, 'utf8').includes(purge.derivesFrom)) {
        problems.push(
          `${key} — la purge de ${purge.site} ne dérive plus de ${purge.derivesFrom}. ` +
            'Une purge dérivée d\'une liste écrite à la main n\'atteint pas ce qu\'elle ne nomme pas.',
        );
        continue;
      }
      held.push(`${key} → purge (${purge.issue})`);
      continue;
    }

    const fallback = analysis.fallbackFor(column.enumName);
    if (fallback.databaseValue && fallback.decodable) {
      held.push(`${key} → repli de lecture sur ${column.enumName}`);
      continue;
    }

    const missing = [
      fallback.databaseValue ? null : 'static func fromDatabaseValue(_:)',
      fallback.decodable ? null : 'init(from decoder:)',
    ].filter(Boolean);
    problems.push(
      `${key} (${column.record}.${column.column}: ${column.enumName}, ${column.file}) — ` +
        `colonne d'enum NON OPTIONNELLE sans remède. Il manque à ${column.enumName} : ${missing.join(' et ')}. ` +
        'Donner un repli de lecture (une valeur gravée par un autre build se lit en état neutre) ' +
        'OU déclarer une purge dans DECLARED_PURGES avec son site — selon ce que vaut la ligne sans son enum.',
    );
  }

  return { problems, held };
}

// ---------------------------------------------------------------------------
// Auto-test — la dérivation, prouvée sur des sources synthétiques
// ---------------------------------------------------------------------------

const FIXTURE_FALLBACK_BOTH = `
public enum Mood: String, Codable { case calm, loud }
public struct MoodRecord: Codable, FetchableRecord, PersistableRecord {
    public static let databaseTableName = "moods"
    public var id: String
    public var mood: Mood
}
extension Mood: DatabaseValueConvertible {
    public static let unknownValueFallback: Mood = .calm
    public var databaseValue: DatabaseValue { rawValue.databaseValue }
    public static func fromDatabaseValue(_ dbValue: DatabaseValue) -> Mood? { nil }
}
extension Mood {
    public init(from decoder: any Decoder) throws { self = .calm }
}
`;

const FIXTURE_FALLBACK_HALF = FIXTURE_FALLBACK_BOTH.replace(
  /extension Mood \{\n    public init\(from decoder: any Decoder\) throws \{ self = \.calm \}\n\}\n/,
  '',
);

const FIXTURE_NO_REMEDY = `
public enum Mood: String, Codable { case calm, loud }
public struct MoodRecord: Codable, FetchableRecord, PersistableRecord {
    public static let databaseTableName = "moods"
    public var id: String
    public var mood: Mood
}
`;

const FIXTURE_OPTIONAL = FIXTURE_NO_REMEDY.replace('public var mood: Mood', 'public var mood: Mood?');

const FIXTURE_COMPUTED = `
public enum Mood: String, Codable { case calm, loud }
public struct MoodRecord: Codable, FetchableRecord, PersistableRecord {
    public static let databaseTableName = "moods"
    public var id: String
    public var mood: Mood { .calm }
}
`;

const FIXTURE_PROSE_ONLY = `
/// Cette prose cite \`moods.mood\` et \`var mood: Mood\` en toutes lettres.
public enum Mood: String, Codable { case calm, loud }
public struct NotARecord: Codable {
    public var mood: Mood
}
`;

const FIXTURE_NOT_FETCHABLE = `
public enum Mood: String, Codable { case calm, loud }
public struct MoodRecord: Codable, PersistableRecord {
    public static let databaseTableName = "moods"
    public var mood: Mood
}
`;

function selfTest() {
  const failures = [];
  const check = (label, condition) => {
    if (!condition) failures.push(label);
  };
  const run = (fixture, options = {}) =>
    verdictFor(analyze(new Map([['fixture.swift', fixture]])), {
      purges: {},
      ...options,
    });

  const noRemedy = run(FIXTURE_NO_REMEDY);
  check(
    'une colonne d\'enum non optionnelle sans remède est RELEVÉE, et la colonne est nommée',
    noRemedy.problems.length === 1 && noRemedy.problems[0].includes('moods.mood'),
  );

  const both = run(FIXTURE_FALLBACK_BOTH);
  check('les DEUX chemins de décodage fermés ⇒ tenue', both.problems.length === 0 && both.held.length === 1);

  const half = run(FIXTURE_FALLBACK_HALF);
  check(
    'UN SEUL chemin fermé ⇒ relevée, et le manquant est nommé (#25049)',
    half.problems.length === 1 && half.problems[0].includes('init(from decoder:)'),
  );

  check('une colonne OPTIONNELLE n\'est pas visée', run(FIXTURE_OPTIONAL).problems.length === 0);
  check('une propriété CALCULÉE n\'est pas une colonne', run(FIXTURE_COMPUTED).problems.length === 0);
  check(
    'la PROSE qui cite une colonne ne se compte pas elle-même',
    run(FIXTURE_PROSE_ONLY).problems.length === 0,
  );
  check(
    'un type sans FetchableRecord ne décode pas, donc n\'est pas visé',
    run(FIXTURE_NOT_FETCHABLE).problems.length === 0,
  );

  // Une purge déclarée dont le site a disparu ROUGIT.
  const ghostPurge = verdictFor(analyze(new Map([['fixture.swift', FIXTURE_NO_REMEDY]])), {
    purges: {
      'moods.mood': {
        site: 'packages/MeeshySDK/Sources/MeeshySDK/Persistence/NoSuchPurge.swift',
        derivesFrom: 'Mood.allCases',
        issue: '#0',
        reason: 'fixture',
      },
    },
  });
  check(
    'une purge déclarée dont le site a disparu rougit',
    ghostPurge.problems.length === 1 && ghostPurge.problems[0].includes('DISPARU'),
  );

  // Une purge déclarée qui ne dérive plus de `allCases` ROUGIT.
  const stalePurge = verdictFor(analyze(new Map([['fixture.swift', FIXTURE_NO_REMEDY]])), {
    purges: {
      'moods.mood': {
        site: 'package.json',
        derivesFrom: 'Mood.allCases',
        issue: '#0',
        reason: 'fixture',
      },
    },
  });
  check(
    'une purge qui ne dérive plus de allCases rougit',
    stalePurge.problems.length === 1 && stalePurge.problems[0].includes('ne dérive plus'),
  );

  // Chaque racine DÉCLARÉE est sur le disque — une racine fantôme ampute le
  // corpus sans rien dire (c'est le défaut qu'a porté le premier jet).
  check(
    `chaque racine déclarée existe (manquantes : ${missingRoots().join(', ') || 'aucune'})`,
    missingRoots().length === 0,
  );
  check(
    'une racine fantôme est DÉTECTÉE comme telle',
    missingRoots(['apps/ios/MeeshyNoSuchTarget']).length === 1,
  );

  // Non-vacuité du corpus RÉEL : le cliquet doit voir des records, des enums à
  // rawValue et au moins une colonne. Un corpus vide rendrait zéro
  // contrevenant, ce qui a la forme d'une autorisation.
  const real = analyze(readRealCorpus());
  check('le corpus réel porte des records FetchableRecord', real.fetchable.length > 0);
  check('le corpus réel porte des enums à rawValue scalaire', real.rawEnums.size > 0);
  check('le corpus réel porte au moins une colonne d\'enum', real.columns.length > 0);

  if (failures.length > 0) {
    console.error('✗ auto-test du cliquet — propriétés non tenues :');
    for (const failure of failures) console.error(`  · ${failure}`);
    process.exit(1);
  }
  console.log(`✓ auto-test — 14 propriétés de dérivation tenues (dont la non-vacuité du corpus réel).`);
}

/// Les racines déclarées qui ne sont pas sur le disque. Une racine renommée ou
/// retirée doit NOMMER son absence : sans cela, le corpus rétrécit en silence.
export function missingRoots(roots = SOURCE_ROOTS) {
  return roots.filter((root) => !existsSync(join(REPO, root)));
}

function readRealCorpus() {
  const sources = new Map();
  for (const root of SOURCE_ROOTS) {
    for (const file of swiftFilesUnder(root)) {
      sources.set(relative(REPO, file), readFileSync(file, 'utf8'));
    }
  }
  return sources;
}

// ---------------------------------------------------------------------------

function main() {
  if (process.argv.includes('--self-test')) {
    selfTest();
    return;
  }

  const absent = missingRoots();
  if (absent.length > 0) {
    console.error(
      `✗ racine(s) de source DÉCLARÉE(S) mais absente(s) du disque : ${absent.join(', ')}. ` +
        'Le corpus serait amputé sans le dire — corriger SOURCE_ROOTS, ou rétablir la racine.',
    );
    process.exit(2);
  }

  const sources = readRealCorpus();
  const analysis = analyze(sources);

  if (analysis.fetchable.length === 0 || analysis.rawEnums.size === 0 || analysis.columns.length === 0) {
    console.error(
      '✗ relevé VIDE — records FetchableRecord : ' +
        `${analysis.fetchable.length}, enums à rawValue : ${analysis.rawEnums.size}, ` +
        `colonnes d'enum : ${analysis.columns.length}. ` +
        'Un relevé vide rend zéro contrevenant, et zéro contrevenant a la forme ' +
        "d'une autorisation : le cliquet refuse de rendre un verdict.",
    );
    process.exit(2);
  }

  const { problems, held } = verdictFor(analysis);

  const nonOptional = analysis.columns.filter((c) => !c.optional).length;
  console.log(
    `Colonnes d'enum de records GRDB : ${analysis.columns.length} ` +
      `(${nonOptional} non optionnelle(s)), sur ${analysis.fetchable.length} records et ` +
      `${analysis.rawEnums.size} enums à rawValue scalaire.`,
  );
  for (const entry of held) console.log(`  ✓ ${entry}`);

  if (problems.length > 0) {
    console.error(`\n✗ ${problems.length} colonne(s) sans remède :`);
    for (const problem of problems) console.error(`  · ${problem}`);
    process.exit(1);
  }
  console.log('\n✓ toute colonne d\'enum non optionnelle tient son repli ou sa purge déclarée.');
}

if (process.argv[1] && process.argv[1].endsWith('check-grdb-enum-column-fallback.mjs')) {
  main();
}
