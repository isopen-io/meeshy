#!/usr/bin/env node
/**
 * Un fichier propre sous les options strictes de TypeScript le reste (#26482).
 *
 * tsconfig.json ne porte pas encore ces options : le code hérité n'y passe pas. `strict-types-baseline.json` garde
 * le nombre d'erreurs de chaque fichier en dette ; un fichier qui n'y figure pas n'en a aucune. Un compte qui
 * dépasse sa ligne rend 1.
 *
 *   node scripts/strict-types-ratchet.mjs              vérifie
 *   node scripts/strict-types-ratchet.mjs --update     abaisse les comptes, n'en relève jamais un (sans référence, l'écrit)
 *   node scripts/strict-types-ratchet.mjs --self-test  prouve que la garde voit une erreur
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const GATEWAY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = path.join(GATEWAY, 'strict-types-baseline.json');
const STRICT = {
  strictNullChecks: true,
  strictFunctionTypes: true,
  strictBindCallApply: true,
  noImplicitThis: true,
  alwaysStrict: true,
};

/** Les erreurs par fichier. Une erreur sans fichier (option refusée, bibliothèque absente) n'est jamais un compte nul. */
const strictCounts = (files, options, root) => {
  const program = ts.createProgram(files, { ...options, ...STRICT, noEmit: true, incremental: false });
  const errors = ts
    .getPreEmitDiagnostics(program)
    .filter(({ category }) => category === ts.DiagnosticCategory.Error);
  const orphan = errors.find(({ file }) => file === undefined);
  if (orphan) throw new Error(`aucun verdict : ${ts.flattenDiagnosticMessageText(orphan.messageText, '\n')}`);
  const counts = new Map();
  for (const { file } of errors) {
    const name = path.relative(root, file.fileName).split(path.sep).join('/');
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
};

const gatewayCounts = () => {
  const host = {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: ({ messageText }) => {
      throw new Error(ts.flattenDiagnosticMessageText(messageText, '\n'));
    },
  };
  const config = ts.getParsedCommandLineOfConfigFile(path.join(GATEWAY, 'tsconfig.json'), {}, host);
  if (config.errors.length > 0) throw new Error(ts.flattenDiagnosticMessageText(config.errors[0].messageText, '\n'));
  if (config.fileNames.length === 0) throw new Error('aucun fichier à lire');
  return strictCounts(config.fileNames, config.options, GATEWAY);
};

const regressions = (counts, baseline) =>
  Object.entries(counts).filter(([file, count]) => count > (baseline[file] ?? 0));

const lowered = (counts, baseline) =>
  Object.fromEntries(
    Object.keys(baseline)
      .map((file) => [file, Math.min(baseline[file], counts[file] ?? 0)])
      .filter(([, count]) => count > 0),
  );

const total = (counts) => Object.values(counts).reduce((sum, count) => sum + count, 0);

const write = (counts) => {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([left], [right]) => (left < right ? -1 : 1)));
  writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`${total(sorted)} erreurs dans ${Object.keys(sorted).length} fichiers, écrites.`);
};

const throws = (run) => {
  try {
    run();
    return false;
  } catch {
    return true;
  }
};

const selfTest = () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'strict-types-'));
  try {
    const probe = (name, text, options = {}) => {
      const file = path.join(directory, name);
      writeFileSync(file, text);
      return strictCounts([file], { types: [], ...options }, directory);
    };
    const faulty = probe('faute.ts', 'export const length = (text: string | null) => text.length;\n');
    const clean = probe('propre.ts', 'export const length = (text: string) => text.length;\n');
    const checks = [
      ['une valeur nulle lue sans garde est vue', regressions(faulty, {}).length === 1],
      ['une dette déjà comptée passe', regressions(faulty, { 'faute.ts': 1 }).length === 0],
      ['un fichier propre ne dit rien', regressions(clean, {}).length === 0],
      ['une compilation sans verdict lève', throws(() => probe('types.ts', 'export {};\n', { types: ['absente'] }))],
      ['--update ne relève jamais un compte', lowered({ a: 3, b: 1 }, { a: 2, b: 5, c: 1 }).a === 2],
      ['--update retire un fichier soldé', !('c' in lowered({ a: 3 }, { a: 2, c: 1 }))],
    ];
    const failed = checks.filter(([, passed]) => !passed);
    failed.forEach(([name]) => console.error(`auto-test rouge : ${name}`));
    if (failed.length === 0) console.log(`auto-test vert (${checks.length} témoins)`);
    return failed.length === 0 ? 0 : 1;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

const run = (mode) => {
  const counts = gatewayCounts();
  const known = existsSync(BASELINE);
  if (mode === '--update' && !known) {
    write(counts);
    return 0;
  }
  const baseline = known ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
  if (mode === '--update') write(lowered(counts, baseline));
  const over = regressions(counts, baseline);
  over.forEach(([file, count]) =>
    console.error(`${file} : ${count} erreurs strictes, ${baseline[file] ?? 0} admises`),
  );
  if (over.length > 0) {
    const flags = Object.keys(STRICT).map((option) => `--${option}`).join(' ');
    console.error(`\nVoir le détail : npx tsc --noEmit ${flags}`);
    return 1;
  }
  console.log(`types stricts : ${total(counts)} erreurs, ${total(baseline)} admises`);
  return 0;
};

process.exitCode = process.argv[2] === '--self-test' ? selfTest() : run(process.argv[2]);
