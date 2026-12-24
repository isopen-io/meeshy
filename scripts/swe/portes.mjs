// LES PORTES d'un lot : ce que la CI jugerait, rejoué ici, zone par zone (#26358).
// Un rouge n'accuse le lot que s'il n'est pas déjà sur la base : la même porte y est alors rejouée.

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cheminsProteges, decouvreZones, estTemoin, fichiersHorsBudget, interrompue, lignesHorsDuBac, nouveauxRouges, PLAFOND_LIGNES, signatures } from './regles.mjs';
import { ARBRE, arrete, dis, essaieGit, ETATS, git, MAISON, panne, porte, poseNatif, prepareBac, reglages, tueLesRestes } from './poste.mjs';

const estFichier = (c) => lstatSync(join(ARBRE, c), { throwIfNoEntry: false })?.isFile() ?? false;
const cite = (c) => `'${c.replaceAll("'", "'\\''")}'`;
const sous = (chemins, racine) => chemins.filter((c) => c.startsWith(racine)).map((c) => cite(c.slice(racine.length)));

const PREPARE = 'bun install --ignore-scripts --no-save && cd packages/shared && npx prisma generate --generator client && bun run build';

// Dépendances, produits et cache sont ignorés par git, donc hors du diff, et l'agent peut les écrire :
// ce qui juge un lot se réinstalle à neuf avant de le juger.
export const remetsANeuf = async (trace) => {
  tueLesRestes();
  ['cache', 'tmp', 'data', 'state'].forEach((d) => rmSync(join(MAISON, d), { recursive: true, force: true }));
  prepareBac();
  git('clean', '-ffdxq', '-e', '/.swe');
  dis('dépendances, client Prisma et shared, à neuf');
  const p = await porte(PREPARE, { trace });
  return p.code === 0 ? null : p.sortie.trim().slice(-3000);
};

const lanceTemoins = {
  web: (f) => `cd apps/web && bun test ${sous(f, 'apps/web/').map((c) => `./${c.slice(1, -1)}`).map(cite).join(' ')}`,
  gateway: (f) => `cd services/gateway && npx jest --config=jest.config.json --runTestsByPath ${sous(f, 'services/gateway/').join(' ')}`,
  agent: (f) => `cd services/agent && npx jest --config=jest.config.json --runTestsByPath ${sous(f, 'services/agent/').join(' ')}`,
  shared: (f) => `cd packages/shared && npx vitest run ${sous(f, 'packages/shared/').join(' ')}`,
};
const PREFIXE = { web: 'apps/web/', gateway: 'services/gateway/', agent: 'services/agent/', shared: 'packages/shared/' };

export const portesDesTemoins = (temoins) => Object.entries(PREFIXE)
  .map(([zone, prefixe]) => [zone, temoins.filter((t) => t.startsWith(prefixe))])
  .filter(([, siens]) => siens.length > 0)
  .map(([zone, siens]) => ({ nom: `témoins ${zone}`, shell: lanceTemoins[zone](siens) }));

const portesDe = (zone, chemins) => {
  const sources = sous(chemins.filter((c) => /\.tsx?$/.test(c) && estFichier(c)), PREFIXE[zone] ?? '\0');
  const partages = zone === 'gateway' ? chemins.filter((c) => /^packages\/shared\/.*\.ts$/.test(c)).map((c) => cite(`../../${c}`)) : [];
  const lies = [...sources, ...partages].join(' ');
  return {
    shared: [['types shared', 'cd packages/shared && bun run type-check'], ['suite shared', 'cd packages/shared && npx vitest run']],
    gateway: [
      ['types passerelle', 'cd services/gateway && bun run type-check'],
      ...(lies ? [['suites liées passerelle', `cd services/gateway && npx jest --config=jest.config.json -w 4 --passWithNoTests --findRelatedTests ${lies}`]] : []),
      ['cliquets passerelle', 'node scripts/ci/gates-transverses.mjs gateway', [0, 3]],
    ],
    agent: [['types agent', 'cd services/agent && bun run type-check'], ['suite agent', 'cd services/agent && npx jest --config=jest.config.json -w 4']],
    web: [
      ['types web', 'cd apps/web && bun run type-check'], ['suite web', 'cd apps/web && bun test'],
      ['build web', 'cd apps/web && bun run build && node scripts/check-utilities.mjs && node scripts/measure-weight.mjs'],
      ['design web', 'cd apps/web && bun run check:tokens && node scripts/check-design-harmony.mjs && node scripts/check-theme-engine.mjs'],
    ],
    ios: [
      ['gardes iOS', 'for g in check_house_rules check_cohesion_budget check_test_registration check_pbxproj_consistency; do bash apps/ios/scripts/$g.sh || exit 1; done; python3 apps/ios/scripts/check_localization.py && node scripts/check-accent-color-hardcoding.mjs'],
      ['suite iOS', './apps/ios/meeshy.sh test', [0], true],
    ],
    android: [['suite Android', 'cd apps/android && ./gradlew assembleDebug testDebugUnitTest --continue --no-daemon', [0], true]],
  }[zone];
};

const lignes = (texte) => (texte === '' ? 0 : texte.split('\n').length - (texte.endsWith('\n') ? 1 : 0));

export const verifieForme = (base, chemins) => {
  const etranges = chemins.filter((c) => /[\u0000-\u001f\u007f"\\]/.test(c));
  if (etranges.length > 0) arrete(`noms de fichiers refusés : ${JSON.stringify(etranges)}`);
  const proteges = cheminsProteges(chemins);
  if (proteges.length > 0) arrete(`le lot touche des fichiers que seul un humain change ici : ${proteges.join(', ')}`);
  const liens = chemins.filter((c) => lstatSync(join(ARBRE, c), { throwIfNoEntry: false })?.isSymbolicLink());
  if (liens.length > 0) arrete(`le lot ajoute des liens symboliques : ${liens.join(', ')}`);
  const mesures = chemins.filter((c) => /\.(tsx?|mjs|swift|kt|py)$/.test(c) && estFichier(c)).map((chemin) => {
    const avant = essaieGit('show', `${base}:${chemin}`);
    return { chemin, avant: avant.code === 0 ? lignes(`${avant.texte}\n`) : 0, apres: lignes(readFileSync(join(ARBRE, chemin), 'utf8')) };
  });
  return fichiersHorsBudget(mesures).map((m) => `${m.chemin} : ${m.apres} lignes (plafond ${PLAFOND_LIGNES}, ${m.avant} avant)`);
};

// La base ne change pas d'un essai à l'autre : son verdict se garde, le temps du même commit.
const rejoueSurLaBase = async (base, p, trace) => {
  const dossier = join(ETATS, 'base');
  const garde = join(dossier, `${base.slice(0, 12)}-${createHash('sha256').update(p.shell).digest('hex').slice(0, 16)}.json`);
  if (existsSync(garde)) return JSON.parse(readFileSync(garde, 'utf8'));
  const rendu = await joueSurLaBase(base, p, trace);
  mkdirSync(dossier, { recursive: true });
  readdirSync(dossier).filter((f) => !f.startsWith(base.slice(0, 12))).forEach((f) => rmSync(join(dossier, f)));
  // Un délai dépassé ou une panne ne dit rien de la base : cela ne se garde pas.
  const connues = signatures(rendu.sortie);
  if (!interrompue(rendu) && (connues.length > 0 || rendu.code === 0)) writeFileSync(garde, JSON.stringify({ code: rendu.code, connues }));
  return rendu;
};

const joueSurLaBase = async (base, p, trace) => {
  if (p.hote) { poseNatif(base); return porte(p.shell, { hote: true, trace }); }
  const branche = git('symbolic-ref', '--short', 'HEAD');
  const partageChange = git('diff', '--name-only', base, 'HEAD', '--', 'packages/shared') !== '';
  try {
    git('checkout', '-q', '--detach', base);
    if (partageChange) await porte(PREPARE, { trace });
    return await porte(p.shell, { hote: p.hote, trace });
  } finally {
    git('checkout', '-q', '-f', branche);
    if (partageChange) await porte(PREPARE, { trace });
  }
};

// Rend la liste des rouges du lot. `admis` : les codes de sortie verts de la porte (3 = verdict
// partiel des cliquets quand un binaire de la CI manque au poste).
export const jugePortes = async (base, chemins, trace, natif, { sansHote = false } = {}) => {
  const zones = decouvreZones(chemins);
  if (zones.includes('translator')) arrete('le traducteur (Python, modèles) n’a pas encore de porte locale : ce lot demande un humain');
  const hors = verifieForme(base, chemins);
  if (hors.length > 0) return { rouges: [{ nom: 'taille des fichiers', details: hors.join('\n') }], preuves: [] };

  const portes = [
    ...zones.flatMap((z) => portesDe(z, chemins)), ['dette « any »', 'bash scripts/check-any-debt.sh'],
  ].map(([nom, shell, admis = [0], hote = false]) => ({ nom, shell, admis, hote })).filter((p) => !(sansHote && p.hote));
  if (chemins.some((c) => c.startsWith('packages/shared/'))) {
    const p = await porte(PREPARE, { trace });
    if (p.code !== 0) return { rouges: [{ nom: 'construction de shared', details: p.sortie.slice(-6000) }], preuves: [] };
  }

  // Xcode et Gradle ne tournent pas dans le bac : leur suite exécute le code du modèle avec
  // les droits du porteur. Un humain l'a donc lu, et son accord vaut pour CE commit.
  if (portes.some((p) => p.hote)) {
    // Sans simulateur nommé, la suite prendrait celui d'une autre session.
    if (zones.includes('ios') && !process.env.MEESHY_SWE_UDID) panne('le simulateur Meeshy-SWE manque : relance « meeshy-auto installer »');
    const tete = git('rev-parse', 'HEAD');
    const louches = lignesHorsDuBac(git('diff', '--no-color', '-U0', base, 'HEAD', '--', 'apps/ios', 'apps/android', 'packages/MeeshySDK'));
    if (natif !== tete && louches.length > 0) arrete(`ce lot natif ajoute des lignes qui sortent d’une app : lis-les avant de l’exécuter.\n${louches.slice(0, 10).join('\n')}\n  node scripts/swe/pilote.mjs faire <issue> --natif ${tete}`);
    if (natif !== tete && reglages().natif !== 'auto') arrete(`ce lot natif s’exécute hors du bac à sable. Lis le diff :\n  git diff ${base.slice(0, 10)} ${tete.slice(0, 10)}\npuis, si tu acceptes de l’exécuter :\n  node scripts/swe/pilote.mjs faire <issue> --natif ${tete}`);
  }

  const rouges = []; const preuves = [];
  for (const p of portes) {
    const debut = Date.now();
    if (p.hote) poseNatif(git('rev-parse', 'HEAD'));
    const lot = await porte(p.shell, { hote: p.hote, trace });
    if (lot.code === 75) panne('le verrou de compilation est resté pris 90 minutes');
    const secondes = Math.round((Date.now() - debut) / 1000);
    if (p.admis.includes(lot.code)) {
      preuves.push({ nom: p.nom, etat: lot.code === 0 ? 'vert' : 'vert, verdict partiel', secondes, hote: p.hote });
      dis(`  ✓ ${p.nom} (${secondes} s)`);
      continue;
    }
    if (!interrompue(lot)) dis(`  … ${p.nom} est rouge : je rejoue la même porte sur la base`);
    const neufs = nouveauxRouges(lot, interrompue(lot) ? { connues: [] } : await rejoueSurLaBase(base, p, trace));
    if (neufs.length === 0) {
      preuves.push({ nom: p.nom, etat: 'mêmes rouges que dev, aucun nouveau', secondes, hote: p.hote });
      dis(`  ✓ ${p.nom} : mêmes rouges que dev`);
      continue;
    }
    rouges.push({ nom: p.nom, details: `À corriger, et rien d’autre :\n${neufs.slice(0, 40).join('\n')}\n\nFin du journal. Tout échec absent de la liste ci-dessus existe déjà sur dev : ignore-le.\n${lot.sortie.slice(-6000)}` });
    dis(`  ✗ ${p.nom} : ${neufs.length} rouge(s) du lot`);
  }
  return { rouges, preuves };
};

export const separe = (chemins) => ({ temoins: chemins.filter(estTemoin), sources: chemins.filter((c) => !estTemoin(c)) });
