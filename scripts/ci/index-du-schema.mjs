#!/usr/bin/env node
// LES INDEX DÉCLARÉS AU SCHÉMA EXISTENT-ILS EN BASE ? (#26557)
//
// Un `@@index` ou un `@@unique` ajouté au schéma Prisma n'existe dans MongoDB que si quelqu'un joue
// à la main son fichier de `packages/shared/prisma/migrations/` : `prisma db push` est interdit
// (#9035). #7705 et #9035 ont chacune comblé l'écart, et il s'est reformé : 38 index manquants sur
// staging et 37 en production le 2026-12-26, dont des UNIQUES. Sans son index, une garde qui attend
// P2002 ne garde rien.
//
// Deux questions, une seule lecture du schéma :
//   - cette base a-t-elle tous les index déclarés ? (`--releve`, puis `--comparer`)
//   - un index vient-il d'arriver au schéma sans sa migration ? (`--migrations`, joué par la CI)
//
// Le relevé est en LECTURE SEULE. L'accès reste sur l'hôte et n'est jamais affiché : une adresse déjà
// ouverte (staging), ou le compte `reader` (production). Sans accès, le relevé ne rend pas « 0 index »,
// il ne rend RIEN, et la comparaison sort en 2. C'est le piège mesuré sur les migrations : sans
// authentification, leur sortie finissait par « Créés (0), Déjà présents (0) », qui a l'air d'un succès.
//
// Un index se reconnaît à sa CLÉ (champs, ordre et sens), jamais à son nom.
//
// Usage :
//   node scripts/ci/index-du-schema.mjs --releve | ssh <hôte> '<accès>' | node scripts/ci/index-du-schema.mjs --comparer
//     staging    : export U=$(docker exec meeshy-gateway-staging printenv DATABASE_URL)
//                  docker exec -i -e U meeshy-database-staging sh -c 'mongosh "$U" --quiet'
//     production : export MONGO_READER_PASSWORD=<lu dans /opt/meeshy/production/.env, jamais affiché>
//                  docker exec -i -e MONGO_READER_PASSWORD meeshy-database mongosh --quiet
//   … | node scripts/ci/index-du-schema.mjs --comparer --base staging   (sans les absences admises de cette base)
//     Le déploiement du staging la joue à chaque poussée (docker.yml).
//   node scripts/ci/index-du-schema.mjs --migrations
//   node scripts/ci/index-du-schema.mjs --ecrire-la-dette   (après avoir donné sa migration à un index)
//   node scripts/ci/index-du-schema.mjs --self-test
//
// Sorties : 0 rien ne manque, 1 il manque un index ou une migration (nommés), 2 la base ou le schéma
// n'a pas pu être lu. Une lecture qui échoue n'est jamais un verdict.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCHEMA = join(ROOT, 'packages/shared/prisma/schema.prisma');
const MIGRATIONS = [join(ROOT, 'packages/shared/prisma/migrations'), join(ROOT, 'scripts/migrations/mongodb')];
const DEBT = join(ROOT, 'scripts/ci/index-sans-migration.json');
const ADMITTED = join(ROOT, 'scripts/ci/index-absents-admis.json');
const DEPLOY = join(ROOT, 'infrastructure/scripts/meeshy-deploy-staging.sh');
const PLAYER = 'infrastructure/scripts/jouer-migration-mongo.sh';
const MARK = 'INDEX_DU_SCHEMA';

const label = ({ collection, key }) =>
  `${collection}(${Object.entries(key).map(([field, way]) => (way === -1 ? `${field} desc` : field)).join(', ')})`;

export const declaredIndexes = (schema) => {
  const uncommented = schema.replace(/\/\/.*$/gm, '');
  return [...uncommented.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)].flatMap(([, model, body]) => {
    const collection = body.match(/^\s*@@map\("([^"]+)"\)/m)?.[1] ?? model;
    const fields = [...body.matchAll(/^\s+(\w+)\s+\S+(.*)$/gm)];
    const stored = Object.fromEntries(fields.map(([, name, rest]) => [name, rest.match(/(?<!@)@map\("([^"]+)"\)/)?.[1] ?? name]));
    const single = fields
      .filter(([, , rest]) => /(?<!@)@unique\b/.test(rest))
      .map(([, name]) => ({ collection, key: { [stored[name]]: 1 }, unique: true }));
    const composed = [...body.matchAll(/^\s*@@(index|unique)\(\s*(?:fields:\s*)?\[([\s\S]*?)\]/gm)].map(([, kind, list]) => ({
      collection,
      key: Object.fromEntries(
        [...list.matchAll(/([\w.]+)(\([^)]*\))?/g)].map(([, name, options]) => [stored[name] ?? name, options?.includes('Desc') ? -1 : 1]),
      ),
      unique: kind === 'unique',
    }));
    return [...single, ...composed];
  });
};

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const surveyScript = () =>
  `(function(){ const p = process.env.MONGO_READER_PASSWORD; if (p) db.getSiblingDB('admin').auth('reader', p); ` +
  `const m = db.getName() === 'test' ? db.getSiblingDB('meeshy') : db; const out = {}; m.getCollectionNames().forEach(function(c){ if (c.startsWith('system.')) return; ` +
  `out[c] = m.getCollection(c).getIndexes().map(function(i){ return { key: i.key, unique: i.unique === true }; }); }); ` +
  `print('${MARK} ' + JSON.stringify(out)); })()\n`;

export const readSurvey = (output) => {
  const line = output.split('\n').find((candidate) => candidate.includes(`${MARK} {`));
  if (!line) return null;
  const survey = JSON.parse(line.slice(line.indexOf(`${MARK} `) + MARK.length + 1));
  return Object.keys(survey).length > 0 ? survey : null;
};

export const compare = (declared, survey) =>
  declared.reduce(
    (verdict, index) => {
      const present = survey[index.collection];
      if (!present) return { ...verdict, absent: [...new Set([...verdict.absent, index.collection])] };
      const match = present.filter((candidate) => sameKey(candidate.key, index.key));
      if (match.length === 0) return { ...verdict, missing: [...verdict.missing, index] };
      if (index.unique && !match.some((candidate) => candidate.unique)) return { ...verdict, notUnique: [...verdict.notUnique, index] };
      return { ...verdict, present: verdict.present + 1 };
    },
    { present: 0, missing: [], notUnique: [], absent: [] },
  );

export const withAdmitted = ({ missing, ...verdict }, admitted) => ({
  ...verdict,
  missing: missing.filter((index) => !admitted.includes(label(index))),
  admitted: missing.filter((index) => admitted.includes(label(index))),
  settled: admitted.filter((name) => !missing.some((index) => label(index) === name)),
});

/** `mongosh meeshy < fichier` : sans accès, il finit par « Créés (0) » et a l’air d’un succès. */
export const playsBlind = ({ name, text }) => name >= '2026-12-26' && /^\d{4}-/.test(name) && /mongosh meeshy --quiet/.test(text);

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const isMigrated = ({ collection, key }, files) => {
  const fields = Object.entries(key).map(([field, way]) => `['"]?${escaped(field)}['"]?\\s*:\\s*${way}\\b`);
  const literal = new RegExp(`\\{\\s*${fields.join('\\s*,\\s*')}\\s*,?\\s*\\}`);
  const named = new RegExp(`(['"\`]${escaped(collection)}['"\`]|\\bdb\\.${escaped(collection)}\\b|\\bbase\\.${escaped(collection)}\\b)`);
  return files.some((file) => named.test(file) && literal.test(file));
};

export const migrationVerdict = (declared, files, debt) => {
  const orphans = [...new Set(declared.filter((index) => !isMigrated(index, files)).map(label))].sort();
  return {
    orphans,
    fresh: orphans.filter((name) => !debt.includes(name)),
    settled: debt.filter((name) => !orphans.includes(name)),
  };
};

const migrationFiles = () =>
  MIGRATIONS.flatMap((folder) =>
    readdirSync(folder).filter((name) => name.endsWith('.js')).map((name) => ({ name, text: readFileSync(join(folder, name), 'utf8') })));

const declaredHere = () => {
  const declared = declaredIndexes(readFileSync(SCHEMA, 'utf8'));
  if (declared.length < 100) {
    console.error(`ILLISIBLE : ${declared.length} index lus dans le schéma, il en porte des centaines.`);
    process.exit(2);
  }
  return declared;
};

const admittedFor = (base) => {
  if (!base) return [];
  const known = JSON.parse(readFileSync(ADMITTED, 'utf8'))[base];
  if (known) return Object.keys(known);
  console.error(`Base inconnue de index-absents-admis.json : ${base}`);
  process.exit(2);
};

const runCompare = () => {
  const [, , , option, base] = process.argv;
  const survey = readSurvey(readFileSync(0, 'utf8'));
  if (!survey) {
    console.error('ILLISIBLE : la base n’a rendu aucun relevé (accès refusé, conteneur absent ou base vide). Ce n’est pas un verdict.');
    process.exit(2);
  }
  const { present, missing, notUnique, absent, admitted, settled } = withAdmitted(compare(declaredHere(), survey), admittedFor(option === '--base' ? base : null));
  missing.forEach((index) => console.log(`MANQUE   ${index.unique ? 'unique ' : ''}${label(index)}`));
  notUnique.forEach((index) => console.log(`NON UNIQUE ${label(index)}`));
  admitted.forEach((index) => console.log(`ABSENCE ADMISE ${label(index)}`));
  settled.forEach((name) => console.log(`ENTRÉE MORTE ${name} : l’index est là, retirez-la de scripts/ci/index-absents-admis.json`));
  if (missing.length > 0) console.log(`Jouez la migration de chacun : ${PLAYER} staging <fichier>`);
  if (absent.length > 0) console.log(`Collections pas encore créées (rien à juger) : ${absent.join(', ')}`);
  console.log(`${present} index présents, ${missing.length} manquants, ${notUnique.length} posés sans leur unicité.`);
  process.exit(missing.length + notUnique.length + settled.length > 0 ? 1 : 0);
};

const runMigrations = () => {
  const debt = JSON.parse(readFileSync(DEBT, 'utf8'));
  const files = migrationFiles();
  const blind = files.filter(playsBlind);
  const { fresh, settled, orphans } = migrationVerdict(declaredHere(), files.map(({ text }) => text), debt);
  blind.forEach(({ name }) => console.log(`COMMANDE AVEUGLE ${name} : sans accès, « mongosh meeshy » a l’air d’un succès. Donnez ${PLAYER}.`));
  fresh.forEach((name) => console.log(`SANS MIGRATION ${name}`));
  settled.forEach((name) => console.log(`ENTRÉE MORTE   ${name} (migrée ou retirée du schéma)`));
  if (fresh.length > 0) {
    console.log('Un index du schéma n’arrive en base que par un fichier de packages/shared/prisma/migrations/ : ajoutez le sien (modèle : 2026-12-26-forgotten-schema-indexes.mongodb.js).');
  }
  if (settled.length > 0) console.log('Retirez les entrées mortes : node scripts/ci/index-du-schema.mjs --ecrire-la-dette');
  console.log(`${orphans.length} index sans fichier de migration, ${debt.length} admis (antérieurs à la règle).`);
  process.exit(fresh.length + settled.length + blind.length > 0 ? 1 : 0);
};

const runWriteDebt = () => {
  const known = JSON.parse(readFileSync(DEBT, 'utf8'));
  const { orphans, fresh } = migrationVerdict(declaredHere(), migrationFiles().map(({ text }) => text), known);
  if (known.length > 0 && fresh.length > 0) {
    console.error(`REFUSÉ : la dette ne grandit pas. Ajoutez une migration pour ${fresh.join(', ')}.`);
    process.exit(1);
  }
  writeFileSync(DEBT, `${JSON.stringify(orphans, null, 2)}\n`);
  console.log(`${orphans.length} index écrits.`);
};

const selfTest = () => {
  const schema = [
    'model Post {',
    '  id     String @id @map("_id")',
    '  slug   String @unique',
    '  owner  String @map("ownerId")',
    '  // ghost String @unique',
    '  at     DateTime',
    '',
    '  @@index([owner, at(sort: Desc)])',
    '  @@unique(fields: [owner, slug], name: "une_fois")',
    '}',
    'model Log {',
    '  id  String @id',
    '  day String',
    '  @@index([day])',
    '  @@map("logs")',
    '}',
    '',
  ].join('\n');
  const declared = declaredIndexes(schema);
  assert.deepEqual(declared.map(label), ['Post(slug)', 'Post(ownerId, at desc)', 'Post(ownerId, slug)', 'logs(day)']);
  assert.deepEqual(declared.map((index) => index.unique), [true, false, true, false]);

  const full = {
    Post: [
      { key: { slug: 1 }, unique: true },
      { key: { ownerId: 1, at: -1 }, unique: false },
      { key: { ownerId: 1, slug: 1 }, unique: true },
    ],
    logs: [{ key: { day: 1 }, unique: false }],
  };
  assert.equal(compare(declared, full).present, 4, 'une base complète est complète');
  const wrongWay = { ...full, Post: [full.Post[0], { key: { ownerId: 1, at: 1 }, unique: false }, full.Post[2]] };
  assert.deepEqual(compare(declared, wrongWay).missing.map(label), ['Post(ownerId, at desc)'], 'le sens fait partie de la clé');
  const loose = { ...full, Post: [{ key: { slug: 1 }, unique: false }, full.Post[1], full.Post[2]] };
  assert.deepEqual(compare(declared, loose).notUnique.map(label), ['Post(slug)'], 'un unique posé sans unicité est vu');
  assert.deepEqual(compare(declared, { Post: full.Post }).absent, ['logs'], 'une collection pas encore créée n’est pas un manque');

  assert.equal(readSurvey('MongoServerError: requires authentication\n'), null, 'un refus n’est pas un relevé');
  assert.equal(readSurvey(`rs0> ${MARK} {}\n`), null, 'une base vide n’est pas un verdict');
  assert.deepEqual(readSurvey(`rs0 [direct: primary] test> ${MARK} ${JSON.stringify(full)}\n`), full, 'l’invite de mongosh est tolérée');
  assert.equal(surveyScript().trim().split('\n').length, 1, 'mongosh lit son entrée ligne par ligne');
  assert.ok(!/create|drop|insert|update|delete/i.test(surveyScript()), 'le relevé ne fait que lire');

  const lacking = compare(declared, { ...full, Post: [full.Post[0]] });
  const judged = withAdmitted(lacking, ['Post(ownerId, slug)', 'Post(slug)']);
  assert.deepEqual(judged.missing.map(label), ['Post(ownerId, at desc)'], 'une absence admise ne cache que la sienne');
  assert.deepEqual(judged.settled, ['Post(slug)'], 'une absence admise dont l’index est posé est une entrée morte');
  assert.ok(readFileSync(DEPLOY, 'utf8').includes(`\n${surveyScript()}JS\n`), 'l’hôte joue la requête que cet outil sait lire');
  const blind = (name) => playsBlind({ name, text: 'docker exec -i base mongosh meeshy --quiet < fichier' });
  assert.deepEqual([blind('2026-12-25-a.js'), blind('2027-01-02-a.js'), blind('rename_a.js')], [false, true, false], 'la commande aveugle ne revient pas');

  const files = ["{ collection: 'Post', key: { ownerId: 1, at: -1 } }", "db.logs.createIndex({ 'day': 1 }, {})"];
  assert.deepEqual(migrationVerdict(declared, files, ['Post(slug)']).fresh, ['Post(ownerId, slug)'], 'un index neuf sans migration est nommé');
  assert.deepEqual(migrationVerdict(declared, files, ['logs(day)']).settled, ['logs(day)'], 'une dette soldée est une entrée morte');
  assert.equal(isMigrated(declared[1], ["{ collection: 'Post', key: { ownerId: 1, at: 1 } }"]), false, 'le mauvais sens ne compte pas');
  assert.equal(isMigrated(declared[3], ["{ collection: 'Post', key: { day: 1 } }"]), false, 'la même clé ailleurs ne compte pas');
  console.log('Auto-test réussi.');
};

const [mode] = process.argv.slice(2);
const modes = {
  '--releve': () => process.stdout.write(surveyScript()),
  '--comparer': runCompare,
  '--migrations': runMigrations,
  '--ecrire-la-dette': runWriteDebt,
  '--self-test': selfTest,
};
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!modes[mode]) {
    console.error(`Usage : node scripts/ci/index-du-schema.mjs ${Object.keys(modes).join(' | ')}`);
    process.exit(2);
  }
  modes[mode]();
}
