#!/usr/bin/env node
// TOUTE LECTURE D'UNE COLONNE ROOM EN ENUM A SON REPLI (#25089, Android).
//
// Miroir Kotlin de la propriété que #25058 a donnée au SDK Swift : une colonne
// qui porte le nom d'un cas d'enum devient indécodable dès qu'elle contient une
// valeur que ce build ne connaît pas — un cas retiré, ou un cas gravé par une
// version plus récente avant un retour en arrière — et la lecture de LOT emporte
// alors ses voisines. Côté Swift le risque est dans le décodage du record ; côté
// Kotlin, Room ne décode AUCUN enum (mesuré : zéro `@TypeConverter`, zéro
// colonne d'enum — toutes les colonnes sont scalaires), donc le risque est tout
// entier dans les MAPPEURS, et c'est `valueOf` qui lève.
//
// La règle dérivée, et sa portée :
//   corpus  = les entités `@Entity` d'`apps/android` et leurs colonnes
//             (`@ColumnInfo(name = …)` fait foi quand il est posé) ;
//   sites   = toute déclaration (`fun`, `val`) dont le receveur ou un paramètre
//             est une de ces entités — c'est là, et seulement là, qu'un mappeur
//             lit une colonne ;
//   interdit= dans un tel site, une conversion qui LÈVE : `E.valueOf(x)`,
//             `enumValueOf<E>(x)`, `E.entries.first { … }`, `E.values().first { … }`.
//
// Le remède attendu n'est pas imposé : un repli de lecture (`fromDiskValue`
// rendant `null`, puis une valeur qui ne prend aucune initiative) ou une purge
// déclarée conviennent tous deux — c'est la VALEUR de la ligne qui tranche
// (ADR 2026-12-20 « une valeur d'enum persistée inconnue se replie à la lecture,
// elle ne purge pas », et son complément du même jour sur le repli NEUTRE).
//
// NON-VACUITÉ : un relevé vide rend zéro contrevenant, et zéro contrevenant a la
// forme d'une autorisation (leçon du 2026-12-19). Le script rougit donc si son
// corpus de fichiers, d'entités, de colonnes ou de sites est vide.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ANDROID_ROOT = 'apps/android';
const SOURCE_SKIP = /(^|\/)(build|\.gradle|\.idea|src\/test|src\/androidTest|src\/debug\/test)(\/|$)/;
const TEST_PATH = /(^|\/)src\/(test|androidTest)(\/|$)/;

// Les quatre formes de conversion qui LÈVENT. `firstOrNull` et `find` n'y sont
// pas : ils rendent `null`, donc ils SONT le repli.
export const THROWING_CALLS = [
  { id: 'valueOf', pattern: /\b([A-Z][A-Za-z0-9_]*)\.valueOf\s*\(/g },
  { id: 'enumValueOf', pattern: /\benumValueOf\s*</g },
  { id: 'entries.first', pattern: /\b([A-Z][A-Za-z0-9_]*)\.entries\.first\s*[({]/g },
  { id: 'values().first', pattern: /\b([A-Z][A-Za-z0-9_]*)\.values\(\)\.first\s*[({]/g },
];
// `valueOf` existe aussi hors des enums : ces receveurs-là ne lèvent pas sur une
// valeur inconnue, ils lèvent sur un format — autre risque, autre règle.
const NOT_AN_ENUM = new Set(['Integer', 'Long', 'Short', 'Byte', 'Double', 'Float', 'Boolean', 'Character', 'String', 'BigDecimal', 'BigInteger', 'UUID', 'Instant', 'Duration']);

// Une exemption porte sa RAISON, et une exemption morte rougit (sans quoi la
// liste survit au code qu'elle couvrait).
export const EXEMPTIONS = [];

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (SOURCE_SKIP.test(full)) continue;
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (entry.endsWith('.kt')) out.push(full);
  }
  return out;
};

const balancedFrom = (text, open) => {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return '';
};

/** Les entités Room du corpus, chacune avec ses colonnes telles que SQLite les voit. */
export const entitiesOf = (files, read = (f) => readFileSync(f, 'utf8')) => {
  const entities = new Map();
  for (const file of files) {
    const text = read(file);
    if (!text.includes('@Entity')) continue;
    for (const match of text.matchAll(/@Entity\b/g)) {
      const after = text.slice(match.index);
      const declaration = after.match(/\b(?:data\s+)?class\s+([A-Za-z0-9_]+)\s*\(/);
      if (!declaration) continue;
      const open = after.indexOf('(', declaration.index + declaration[0].length - 1);
      const body = balancedFrom(after, open);
      const columns = new Set();
      for (const param of body.split(/,\s*(?=@|va[lr]\s)/)) {
        const named = param.match(/@ColumnInfo\s*\([^)]*name\s*=\s*"([^"]+)"/);
        const property = param.match(/\bva[lr]\s+([A-Za-z0-9_]+)\s*:/);
        if (named) columns.add(named[1]);
        else if (property) columns.add(property[1]);
      }
      if (columns.size > 0) entities.set(declaration[1], { file, columns: [...columns] });
    }
  }
  return entities;
};

const DECLARATION = /^(\s*)(?:@[A-Za-z0-9_]+(?:\([^)]*\))?\s+)*(?:public\s+|private\s+|internal\s+|protected\s+|override\s+|suspend\s+|inline\s+|operator\s+|external\s+)*(fun|val|var)\s/;

/** La chaîne des déclarations qui ENGLOBENT la ligne donnée, de la plus proche à la plus large. */
const enclosingDeclarations = (lines, index) => {
  const chain = [];
  let ceiling = Infinity;
  for (let i = index; i >= 0; i -= 1) {
    const match = DECLARATION.exec(lines[i]);
    if (!match) continue;
    const indent = match[1].length;
    if (indent >= ceiling) continue;
    ceiling = indent;
    // Une signature peut s'étaler : on lit jusqu'à l'accolade ou l'égal du corps.
    let signature = lines[i];
    for (let j = i + 1; j < Math.min(i + 12, lines.length) && !/[={]\s*$|[={]\s/.test(signature); j += 1) signature += ` ${lines[j].trim()}`;
    chain.push({ line: i + 1, signature });
    if (indent === 0) break;
  }
  return chain;
};

const columnMentionedIn = (text, columns) => columns.find((column) => new RegExp(`\\b${column}\\b`).test(text));

/**
 * Les sites de lecture : toute déclaration dont le receveur ou un paramètre est
 * une entité. C'est le corpus dont la non-vacuité se sonde — s'il est vide, le
 * relevé ne dit rien, et il doit le DIRE.
 */
export const readSitesOf = (files, entities, read = (f) => readFileSync(f, 'utf8')) => {
  const names = [...entities.keys()];
  const sites = [];
  for (const file of files) {
    const text = read(file);
    if (!names.some((name) => text.includes(name))) continue;
    const lines = text.split('\n');
    lines.forEach((line, index) => {
      const match = DECLARATION.exec(line);
      if (!match) return;
      let signature = line;
      for (let j = index + 1; j < Math.min(index + 12, lines.length) && !/[={]\s*$|[={]\s/.test(signature); j += 1) signature += ` ${lines[j].trim()}`;
      const held = names.filter((name) => new RegExp(`(^|[^A-Za-z0-9_])${name}\\s*[.),:<]`).test(signature) || new RegExp(`:\\s*${name}\\b`).test(signature));
      if (held.length > 0) sites.push({ file, line: index + 1, entities: held });
    });
  }
  return sites;
};

/** Les conversions qui lèvent, dans un site de lecture, sur une valeur qui vient d'une colonne. */
export const offendersOf = (files, entities, read = (f) => readFileSync(f, 'utf8')) => {
  const names = [...entities.keys()];
  const offenders = [];
  for (const file of files) {
    const text = read(file);
    if (!names.some((name) => text.includes(name))) continue;
    const lines = text.split('\n');
    for (const { id, pattern } of THROWING_CALLS) {
      for (const call of text.matchAll(new RegExp(pattern.source, 'g'))) {
        const receiver = call[1];
        if (receiver && NOT_AN_ENUM.has(receiver)) continue;
        const line = text.slice(0, call.index).split('\n').length;
        const chain = enclosingDeclarations(lines, line - 1);
        const held = [];
        for (const declaration of chain) {
          for (const name of names) {
            if (new RegExp(`(^|[^A-Za-z0-9_])${name}\\s*[.),:<]`).test(declaration.signature) || new RegExp(`:\\s*${name}\\b`).test(declaration.signature)) held.push(name);
          }
        }
        if (held.length === 0) continue;
        const columns = [...new Set(held.flatMap((name) => entities.get(name).columns))];
        // La colonne se lit dans l'argument, ou dans l'instruction qui l'amène
        // (`row.sendState?.let { E.valueOf(it) }` lie `it` une ligne plus haut).
        const statement = lines.slice(Math.max(0, line - 3), line).join(' ');
        const column = columnMentionedIn(statement, columns);
        offenders.push({ file, line, call: id, receiver: receiver ?? 'enumValueOf', entities: [...new Set(held)], column: column ?? null });
      }
    }
  }
  return offenders;
};

const describe = (offender, root) =>
  `${relative(root, offender.file)}:${offender.line} — ${offender.receiver}.${offender.call} sur ` +
  `${offender.column ? `la colonne « ${offender.column} »` : 'une valeur du site'} ` +
  `(${offender.entities.join(', ')}) : cette conversion LÈVE sur une valeur inconnue.`;

export const audit = (root, files = walk(join(root, ANDROID_ROOT)).filter((file) => !TEST_PATH.test(file)), read = (f) => readFileSync(f, 'utf8')) => {
  const entities = entitiesOf(files, read);
  const sites = readSitesOf(files, entities, read);
  const offenders = offendersOf(files, entities, read);
  const columns = [...entities.values()].reduce((total, entity) => total + entity.columns.length, 0);
  return { files, entities, sites, offenders, columns };
};

const exemptionKey = (entry) => `${entry.file}#${entry.receiver}`;

/**
 * Le verdict, séparé de l'affichage pour que l'auto-test l'exerce : la vacuité du relevé, les exemptions
 * mortes et les contrevenants sont TROIS rouges distincts, et le premier est celui qu'un relevé muet rendrait
 * vert sans lui.
 */
export const verdict = ({ files, entities, sites, offenders, columns }, exemptions = EXEMPTIONS, root = '') => {
  const empty = [];
  if (files.length === 0) empty.push('aucun fichier Kotlin lu');
  if (entities.size === 0) empty.push('aucune entité Room relevée');
  if (columns === 0) empty.push('aucune colonne relevée');
  if (sites.length === 0) empty.push('aucun site de lecture relevé');
  if (empty.length > 0) {
    return {
      ok: false,
      errors: [`relevé VIDE (${empty.join(' ; ')}) : un relevé vide rend zéro contrevenant, et zéro contrevenant a la forme d'une autorisation.`],
    };
  }

  const alive = new Set();
  const flagged = offenders.filter((offender) => {
    const exemption = exemptions.find((entry) => relative(root, offender.file) === entry.file && offender.receiver === entry.receiver);
    if (exemption) alive.add(exemptionKey(exemption));
    return !exemption;
  });
  const dead = exemptions.filter((entry) => !alive.has(exemptionKey(entry)));

  const errors = [];
  if (dead.length > 0) errors.push(`${dead.length} exemption(s) morte(s) : ${dead.map(exemptionKey).join(', ')}. Une exemption qui ne couvre plus rien se retire.`);
  if (flagged.length > 0) {
    errors.push(`${flagged.length} conversion(s) qui lève(nt) sur une colonne persistée :\n${flagged.map((offender) => `  ${describe(offender, root)}`).join('\n')}`);
  }
  return { ok: errors.length === 0, errors, flagged };
};

const FIXTURES = {
  entity: `
@Entity(tableName = "outbox", indices = [Index("lane")])
public data class OutboxEntity(
    @PrimaryKey val cmid: String,
    val state: String,
    @ColumnInfo(name = "kind") val kindColumn: String,
)
`,
  offender: `
public val OutboxEntity.stateEnum: OutboxState
    get() = OutboxState.valueOf(state)
`,
  offenderThroughLet: `
    private fun decode(row: OutboxEntity): Thing {
        return Thing(state = row.state?.let { OutboxState.valueOf(it) })
    }
`,
  compliant: `
public val OutboxEntity.stateEnum: OutboxState
    get() = OutboxState.fromDiskValue(state) ?: OutboxState.EXHAUSTED
`,
  notAnEnum: `
    private fun ageOf(row: OutboxEntity): Int = Integer.valueOf(row.state)
`,
  awayFromAnyRow: `
    private fun parse(raw: String): OutboxState = OutboxState.valueOf(raw)
`,
};

const selfTest = () => {
  const failures = [];
  const expect = (label, condition) => { if (!condition) failures.push(label); };
  const corpus = (bodies) => {
    const files = ['Entity.kt', ...bodies.map((_, index) => `Site${index}.kt`)];
    const texts = { 'Entity.kt': FIXTURES.entity, ...Object.fromEntries(bodies.map((body, index) => [`Site${index}.kt`, body])) };
    return audit('', files, (file) => texts[file]);
  };

  const base = corpus([FIXTURES.compliant]);
  expect("l'entité et ses colonnes se dérivent (@ColumnInfo fait foi)", base.entities.get('OutboxEntity')?.columns.join(',') === 'cmid,state,kind');
  expect('un site de lecture se dérive du receveur', base.sites.length >= 1);
  expect('un repli déclaré ne rougit pas', verdict(base).ok);

  const raw = corpus([FIXTURES.offender]);
  expect('une conversion qui lève sur une colonne rougit', !verdict(raw).ok);
  expect('et la garde NOMME la colonne', verdict(raw).flagged?.[0]?.column === 'state');

  const bound = corpus([FIXTURES.offenderThroughLet]);
  expect("une conversion liée par `?.let` rougit aussi", !verdict(bound).ok);
  expect('et sa colonne est nommée', verdict(bound).flagged?.[0]?.column === 'state');

  expect("`Integer.valueOf` ne lève pas sur une valeur inconnue : hors règle", verdict(corpus([FIXTURES.notAnEnum])).ok);
  expect('et ce corpus-là a bien un site de lecture (sans quoi le vert viendrait de la vacuité)', corpus([FIXTURES.notAnEnum]).sites.length >= 1);
  // Le site compliant tient la non-vacuité : sans lui, c'est le relevé VIDE qui rougirait, pas la règle.
  expect("une conversion hors de tout site de lecture est hors règle", verdict(corpus([FIXTURES.compliant, FIXTURES.awayFromAnyRow])).ok);

  const noEntity = audit('', ['Site.kt'], () => FIXTURES.offender);
  expect('un corpus sans entité rougit (non-vacuité)', !verdict(noEntity).ok);
  expect('un corpus vide rougit (non-vacuité)', !verdict(audit('', [], () => '')).ok);

  const deadExemption = verdict(base, [{ file: 'Nowhere.kt', receiver: 'OutboxState', reason: 'plus rien' }]);
  expect('une exemption morte rougit', !deadExemption.ok);
  const liveExemption = verdict(raw, [{ file: 'Site0.kt', receiver: 'OutboxState', reason: 'témoin' }], '');
  expect('une exemption vivante couvre son site', liveExemption.ok);

  if (failures.length > 0) {
    console.error(`ECHEC — auto-test : ${failures.length} propriété(s) non tenue(s) :`);
    for (const failure of failures) console.error(`  ${failure}`);
    process.exit(1);
  }
  console.log('OK — auto-test : la dérivation, la non-vacuité et les exemptions sont tenues.');
};

const main = () => {
  if (process.argv.includes('--self-test')) return selfTest();
  const root = process.cwd();
  const report = audit(root);
  console.log(`Relevé : ${report.files.length} fichiers Kotlin, ${report.entities.size} entités Room, ${report.columns} colonnes, ${report.sites.length} sites de lecture.`);
  const { ok, errors } = verdict(report, EXEMPTIONS, root);
  if (!ok) {
    for (const error of errors) console.error(`ECHEC — ${error}`);
    console.error("\nRemède : un repli de lecture (`fromDiskValue` rendant `null`, puis une valeur qui ne prend aucune initiative) ou une purge déclarée.");
    process.exit(1);
  }
  console.log('OK — aucune conversion qui lève sur une colonne persistée.');
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
