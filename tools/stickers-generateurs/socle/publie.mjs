// LA PUBLICATION DU SOCLE (#24016), d'une commande : dessine les packs nommés puis rejoue, dans l'ordre, chaque
// étape que leurs stickers traversent jusqu'aux manifestes servis. Chaque étape est l'outil du dépôt qui la porte ;
// ce script ne fait que les enchaîner, et s'arrête à la première qui échoue.
//
//   node tools/stickers-generateurs/socle/publie.mjs --packs a,b [--base origin/dev]
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { REPO } from './kit.mjs';
import { SOCLE_PACKS } from './packs.mjs';
import { filesOf, kindsOf } from './build.mjs';

const args = process.argv.slice(2);
const only = args.includes('--packs') ? args[args.indexOf('--packs') + 1].split(',') : SOCLE_PACKS.map((p) => p.pack);
const base = args.includes('--base') ? args[args.indexOf('--base') + 1] : 'origin/dev';
const packs = SOCLE_PACKS.filter((p) => only.includes(p.pack));
const WEB = join(REPO, 'apps/web');
const SHARED = join(REPO, 'packages/shared');

const run = (cwd, cmd, ...rest) => {
  process.stdout.write(`\n▸ ${cmd} ${rest.join(' ').slice(0, 120)}\n`);
  execFileSync(cmd, rest, { cwd, stdio: 'inherit' });
};
const byDir = packs.reduce((acc, p) => acc.set(p.dir, [...(acc.get(p.dir) ?? []), ...kindsOf(p).map((kind) => `socle-${p.pack}-${kind}`)]), new Map());

run(REPO, 'node', 'tools/stickers-generateurs/socle/build.mjs', '--packs', packs.map((p) => p.pack).join(','));
run(REPO, 'bun', 'tools/stickers-generateurs/packs-thematiques/decoupage.ts');
/** Les rayons d'un dossier : le sien, et dans un dossier écrit celui de chaque langue (#24037). */
const shelvesOf = (dir) => filesOf(dir, 'x').map((file) => file.slice(join(REPO, 'apps/web/public/stickers/catalogue/svg/').length, -'/x.svg'.length));
byDir.forEach((names, dir) => shelvesOf(dir).forEach((shelf) => run(WEB, 'bun', 'scripts/catalogue-films.ts', '--only', shelf, '--ids', names.join(','))));
run(WEB, 'bun', 'scripts/catalogue-instants.ts');
byDir.forEach((names, dir) => run(WEB, 'bun', 'scripts/catalogue-films.ts', '--instants', '--only', dir, '--ids', names.join(',')));
run(REPO, 'node', 'tools/stickers-generateurs/cadre/mesure.mjs', '--index');
run(WEB, 'bun', 'scripts/sticker-rescale/run.ts');
run(SHARED, 'bun', 'scripts/compose-sticker-pack-covers.ts');
run(SHARED, 'bun', 'scripts/generate-sticker-packs.ts', '--baseline', base);
run(WEB, 'bun', 'scripts/catalogue-embedded-core.ts');
run(REPO, 'node', 'scripts/build-ios-sticker-prefill.mjs');
process.stdout.write(`\nsocle publié : ${packs.length} packs.\n`);
