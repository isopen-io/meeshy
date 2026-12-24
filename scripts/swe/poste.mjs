// LE POSTE : chemins, commandes et bac à sable du pilote SWE (#26358).
//
// Tout ce que le modèle écrit s'exécute DANS le bac à sable (`dansLeBac`), tests
// compris. Le pilote, lui, tourne dehors avec GitHub : il n'exécute donc aucun
// fichier de la branche (hooks git neutralisés, scripts pris dans le dépôt principal).

import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync, closeSync, constants, cpSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { AGENTS, commandeAgent } from './agents.mjs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ICI = dirname(fileURLToPath(import.meta.url));
export const DEPOT = 'isopen-io/meeshy';
export const MODELE = 'unsloth/Muse-Glimmer-1.5-30B-GGUF:UD-IQ4_XS';
export const PORT = 8010;
export const VERROU = '/tmp/meeshy-build.lock';

export class Arret extends Error {}
export const arrete = (raison) => { throw new Arret(raison); };
// Une panne vient du poste (réseau, disque, simulateur, modèle), pas du lot : la boucle réessaie.
export class Panne extends Arret {}
export const panne = (raison) => { throw new Panne(raison); };

export const lance = (cmd, args, { cwd, env, entree, delai = 600_000 } = {}) => {
  const r = spawnSync(cmd, args, { cwd, env, input: entree, encoding: 'utf8', timeout: delai, maxBuffer: 256 * 1024 * 1024 });
  return { code: r.status ?? 1, sortie: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`, brut: r.stdout ?? '', texte: (r.stdout ?? '').trim() };
};
export const exige = (cmd, args, options) => {
  const r = lance(cmd, args, options);
  return r.code === 0 ? r.texte : panne(`${cmd} ${args.slice(0, 4).join(' ')} : ${r.sortie.trim().slice(-600)}`);
};

export const COMMUN = resolve(ICI, exige('git', ['-C', ICI, 'rev-parse', '--git-common-dir']));
export const PRINCIPAL = dirname(COMMUN);
export const ARBRE = join(dirname(PRINCIPAL), 'v2_meeshy-swe');
export const ETATS = join(COMMUN, 'swe');
export const MAISON = join(homedir(), '.meeshy-swe');

// Ce que le porteur règle. Un réglage illisible arrête : il ne devient jamais un défaut.
const CHOIX = { agent: AGENTS, choix: ['auto', 'etiquette'], fusion: ['brouillon', 'auto'], natif: ['accord', 'auto'] };
const DEFAUTS = { agent: 'opencode', choix: 'auto', fusion: 'brouillon', natif: 'accord' };
const FICHIER_REGLAGES = join(ETATS, 'reglages.json');
export const reglages = () => ({ ...DEFAUTS, ...(existsSync(FICHIER_REGLAGES) ? JSON.parse(readFileSync(FICHIER_REGLAGES, 'utf8')) : {}) });
export const regle = (cle, valeur) => {
  if (!Object.hasOwn(CHOIX, cle) || !CHOIX[cle].includes(valeur)) arrete(`réglages possibles :\n${Object.entries(CHOIX).map(([k, v]) => `  ${k} : ${v.join(' | ')}`).join('\n')}`);
  mkdirSync(ETATS, { recursive: true });
  writeFileSync(FICHIER_REGLAGES, `${JSON.stringify({ ...reglages(), [cle]: valeur }, null, 2)}\n`);
  return reglages();
};

// Le dépôt n'est jamais DÉCOUVERT depuis l'arbre, où l'agent peut remplacer `.git` : son
// dossier est nommé depuis le dépôt principal, que le bac ne laisse que lire.
const SUR = [
  '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'diff.ignoreSubmodules=all',
  `--git-dir=${join(COMMUN, 'worktrees', basename(ARBRE))}`, `--work-tree=${ARBRE}`,
];
export const git = (...args) => exige('git', [...SUR, ...args], { cwd: ARBRE });
export const essaieGit = (...args) => lance('git', [...SUR, ...args], { cwd: ARBRE });

// Séparés par NUL : git met entre guillemets un nom qui porte un saut de ligne ou une tabulation, et
// ce nom-là échapperait à toutes les règles de chemin. Il est de toute façon refusé.
export const gitListe = (...args) => {
  const r = lance('git', [...SUR, ...args], { cwd: ARBRE });
  if (r.code !== 0) panne(`git ${args[0]} : ${r.sortie.trim().slice(-600)}`);
  return r.brut.split('\0').filter(Boolean);
};

// Un fichier rendu par l'agent se lit sans suivre de lien : un lien vers un secret le
// ferait lire dehors, puis publier dans la PR.
export const octetsDuBac = (nom) => {
  const dossier = join(ARBRE, '.swe');
  if (!existsSync(join(dossier, nom)) && !lstatSync(join(dossier, nom), { throwIfNoEntry: false })) return null;
  if (realpathSync(dossier) !== join(realpathSync(ARBRE), '.swe')) arrete('le carnet .swe a été remplacé par un lien');
  const fd = openSync(join(dossier, nom), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!fstatSync(fd).isFile()) arrete(`.swe/${nom} n’est pas un fichier`);
    return readFileSync(fd);
  } finally { closeSync(fd); }
};
export const lisDuBac = (nom) => octetsDuBac(nom)?.toString('utf8') ?? null;

// Ce qui s'exécute hors du bac part d'un arbre que le bac ne peut pas écrire, posé au commit jugé :
// un fichier changé après le jugement, ou ignoré par git, n'y existe pas.
export const NATIF = join(dirname(PRINCIPAL), 'v2_meeshy-natif');
export const poseNatif = (sha) => {
  // Un verrou de git laissé par une coupure, ou un dossier effacé à la main, se répare ici.
  rmSync(join(COMMUN, 'worktrees', basename(NATIF), 'index.lock'), { force: true });
  if (!existsSync(NATIF)) lance('git', ['-C', PRINCIPAL, 'worktree', 'prune']);
  if (!existsSync(NATIF)) exige('git', ['-c', 'core.hooksPath=/dev/null', '-C', PRINCIPAL, 'worktree', 'add', '-q', '--detach', NATIF, sha]);
  const g = (...args) => exige('git', ['-c', 'core.hooksPath=/dev/null', '-C', NATIF, ...args]);
  g('checkout', '-q', '-f', '--detach', sha);
  g('clean', '-ffdxq');
  if (g('rev-parse', 'HEAD') !== sha || g('status', '--porcelain') !== '') arrete('l’arbre natif diffère du commit jugé');
};
export const gh = (...args) => exige('gh', args, { cwd: PRINCIPAL });

const chemins = () => {
  const noeud = dirname(process.execPath);
  return [join(homedir(), '.bun/bin'), noeud, join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
};
// Les suites natives ont leur simulateur et leurs produits : elles ne disputent rien aux autres sessions.
const environnementNatif = () => ({
  JAVA_HOME: '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home', ANDROID_HOME: join(homedir(), 'android-sdk'),
  MEESHY_DERIVED_DATA: join(homedir(), 'MeeshyAuto/derive-suite'),
  ...(process.env.MEESHY_SWE_UDID ? { MEESHY_DEVICE_ID: process.env.MEESHY_SWE_UDID } : {}),
});
const environnement = () => ({
  PATH: chemins(), HOME: homedir(), USER: process.env.USER ?? '', SHELL: '/bin/zsh', LANG: 'fr_FR.UTF-8', TERM: 'dumb', NO_COLOR: '1',
});
// Posé DANS le bac seulement : nono range son propre état sous XDG_STATE_HOME et refuse
// de démarrer si l'agent peut y écrire.
const environnementDuBac = () => ({
  MEESHY_SWE_BAC: '1',
  TMPDIR: join(MAISON, 'tmp'), XDG_CONFIG_HOME: join(MAISON, 'config'), XDG_DATA_HOME: join(MAISON, 'data'),
  XDG_CACHE_HOME: join(MAISON, 'cache'), XDG_STATE_HOME: join(MAISON, 'state'), BUN_INSTALL_CACHE_DIR: join(MAISON, 'cache/bun'),
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0',
  OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1', OPENCODE_DISABLE_FREE_MODELS: '1',
  NODE_OPTIONS: '--max-old-space-size=8192',
});

// `bun run` liste chaque dossier parent. `literal` ouvre la liste de ce dossier-là,
// jamais ce qu'il contient. Le profil vit hors de portée de l'agent.
const PROFIL = join(ETATS, 'bac-a-sable.json');
const parents = (d) => (dirname(d) === d ? [] : [dirname(d), ...parents(dirname(d))]);

// Rejoué avant chaque étape : l'agent peut écrire dans sa configuration, elle ne lui survit pas.
// Tout ce que le pilote y écrit part d'un dossier neuf : à travers un lien posé par l'agent, il écraserait ailleurs.
export const prepareBac = () => {
  tueLesRestes();
  mkdirSync(MAISON, { recursive: true });
  ['config', 'claude', 'codex', 'outils'].forEach((d) => rmSync(join(MAISON, d), { recursive: true, force: true }));
  ['tmp', 'config/opencode', 'data', 'cache', 'state', 'claude', 'codex', 'outils'].forEach((d) => mkdirSync(join(MAISON, d), { recursive: true }));
  writeFileSync(join(MAISON, 'config/opencode/opencode.jsonc'), readFileSync(join(ICI, 'opencode.jsonc'), 'utf8').replace('__MODELE__', MODELE));
  ['config/opencode/AGENTS.md', 'codex/AGENTS.md'].forEach((f) => cpSync(join(ICI, 'consignes/regles.md'), join(MAISON, f)));
  cpSync(join(ICI, 'outils'), join(MAISON, 'outils'), { recursive: true, force: true });
  mkdirSync(ETATS, { recursive: true });
  writeFileSync(PROFIL, JSON.stringify({
    ...JSON.parse(readFileSync(join(ICI, 'bac-a-sable.json'), 'utf8')),
    unsafe_macos_seatbelt_rules: [
      ...parents(ARBRE).map((d) => `(allow file-read-data (literal "${d}"))`),
      `(deny file-write* (literal "${join(ARBRE, '.git')}"))`,
      // `/tmp` porte les scripts et les verrous des autres sessions ; les sockets, leurs portes d'entrée.
      '(deny file-write* (subpath "/private/tmp"))',
      `(allow file-write* (subpath "/private/tmp/opencode-pty-${process.getuid()}"))`,
      '(deny file-read-data (regex #"^/private/tmp/(claude-|cc-socks)"))',
      '(deny network-outbound (remote unix-socket))',
      `(allow network-outbound (remote unix-socket (subpath "${MAISON}")))`,
      '(allow network-outbound (literal "/private/var/run/mDNSResponder"))',
      // Chrome, le temps de la recette web : ses processus se retrouvent par ce nom, et lui seul.
      '(allow mach-register (global-name-regex #"^com\\.google\\.Chrome\\.MachPortRendezvousServer\\.[0-9]+$"))',
      '(allow mach-lookup (global-name-regex #"^com\\.google\\.Chrome\\.MachPortRendezvousServer\\.[0-9]+$"))',
    ],
  }, null, 2));
};

const bac = (cmd, { env = {}, lire = [] } = {}) => [
  'run', '-s', '--profile', PROFIL, '--workdir', ARBRE, '--allow', ARBRE, '--allow', MAISON, '--read', COMMUN, ...lire.flatMap((d) => ['--read', d]), '--',
  '/usr/bin/env', ...Object.entries({ ...environnementDuBac(), ...env }).map(([k, v]) => `${k}=${v}`), ...cmd,
];

// Un processus détaché par l'agent lui survit, et pourrait réécrire l'arbre après le jugement. On ne
// vise que des orphelins partis de ces dossiers : le terminal du porteur, lui, a un parent.
export const tueLesRestes = () => {
  const table = lance('ps', ['-axo', 'pid=,ppid=']).texte.split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const dossiers = new Map();
  let pid = 0;
  lance('lsof', ['-a', '-u', String(process.getuid()), '-d', 'cwd', '-Fpn']).texte.split('\n').forEach((l) => { if (l[0] === 'p') pid = Number(l.slice(1)); else if (l[0] === 'n') dossiers.set(pid, l.slice(1)); });
  const dedans = (d = '') => [ARBRE, MAISON].some((r) => d === r || d.startsWith(`${r}/`));
  // Un orphelin a pu changer de dossier : son environnement le trahit encore.
  const marques = new Set(lance('ps', ['-Eww', '-axo', 'pid=,command=']).texte.split('\n').filter((l) => l.includes(' MEESHY_SWE_BAC=1')).map((l) => Number(l.trim().split(' ')[0])));
  const vises = new Set(table.filter(([p, parent]) => parent === 1 && (marques.has(p) || dedans(dossiers.get(p)))).map(([p]) => p));
  for (let avant = -1; avant !== vises.size;) { avant = vises.size; table.forEach(([p, parent]) => { if (vises.has(parent)) vises.add(p); }); }
  vises.forEach((p) => { try { process.kill(p, 'SIGKILL'); } catch { /* déjà fini */ } });
};

// Un enfant détaché survit à son parent : interrompre le pilote arrête aussi l'agent.
const enfants = new Set();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {
  enfants.forEach((pid) => { try { process.kill(-pid, 'SIGTERM'); } catch { /* déjà fini */ } });
  process.exit(130);
});

// Un programme qui reste ouvert le temps d'une recette : on le quitte, il ne se termine pas.
export const ouvre = (cmd, args, { hote = false, trace, env = {} }) => {
  const [c, a] = hote ? [cmd, args] : ['nono', bac([cmd, ...args], { env })];
  const fd = openSync(trace, 'w');
  const p = spawn(c, a, { cwd: hote ? homedir() : ARBRE, env: { ...environnement(), ...(hote ? { ...environnementNatif(), ...env } : {}) }, stdio: ['ignore', fd, fd], detached: true });
  closeSync(fd);
  enfants.add(p.pid);
  const signale = (s) => { try { process.kill(-p.pid, s); } catch { /* déjà fini */ } };
  let vivant = true;
  p.on('close', () => { vivant = false; enfants.delete(p.pid); });
  return { vivant: () => vivant, arrete: () => { signale('SIGTERM'); setTimeout(() => signale('SIGKILL'), 10_000).unref(); } };
};

const suis = (cmd, args, { cwd, env, delai, trace }) => new Promise((fin) => {
  let sortie = '';
  const p = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  if (p.pid) enfants.add(p.pid);
  const signale = (signal) => { try { process.kill(-p.pid, signal); } catch { /* déjà fini */ } };
  const minuterie = setTimeout(() => {
    sortie += `\nDÉLAI DÉPASSÉ (${delai / 60_000} min)`;
    signale('SIGTERM');
    setTimeout(() => signale('SIGKILL'), 20_000).unref();
  }, delai);
  const lis = (b) => { sortie += b; if (trace) appendFileSync(trace, b); };
  p.stdout.on('data', lis); p.stderr.on('data', lis);
  p.on('error', (e) => { clearTimeout(minuterie); fin({ code: 1, sortie: `${sortie}\n${e.message}` }); });
  const finis = (code) => { enfants.delete(p.pid); clearTimeout(minuterie); fin({ code: code ?? 137, sortie }); };
  p.on('close', finis);
  // Un petit-fils détaché peut garder la sortie ouverte sans fin : la mort du programme suffit.
  p.on('exit', (code) => setTimeout(() => { p.stdout.destroy(); p.stderr.destroy(); finis(code); }, 5000).unref());
});

export const dansLeBac = (cmd, { cwd = ARBRE, delai = 45 * 60_000, trace, env, lire } = {}) =>
  suis('nono', bac(cmd, { env, lire }), { cwd, env: environnement(), delai, trace });

export const agentLocal = (texte, { titre, lecture = false, delai = 60 * 60_000, trace }) => {
  const { cmd, env, lire } = commandeAgent(reglages().agent, { texte, titre, lecture, maison: MAISON, modele: MODELE, port: PORT });
  return dansLeBac(cmd, { env, lire, delai, trace });
};

// Une porte lourde attend son tour derrière les autres sessions, jamais à côté d'elles.
export const porte = (shell, { hote = false, trace } = {}) => {
  const cmd = ['/bin/sh', '-c', shell];
  const args = ['-k', '-t', '5400', VERROU, ...(hote ? cmd : ['nono', ...bac(cmd)])];
  return suis('/usr/bin/lockf', args, { cwd: hote ? (existsSync(NATIF) ? NATIF : homedir()) : ARBRE, env: { ...environnement(), ...(hote ? environnementNatif() : {}) }, delai: 150 * 60_000, trace });
};

// Un moteur figé liste encore son modèle : seule une génération prouve qu'il répond.
export const moteurPret = async () => {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer local' }, signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({ model: MODELE, max_tokens: 4, messages: [{ role: 'user', content: 'ok' }] }),
    });
    return r.ok && Array.isArray((await r.json()).choices);
  } catch { return false; }
};

export const dossierDe = (numero) => { const d = join(ETATS, String(numero)); mkdirSync(d, { recursive: true }); return d; };
export const lisEtat = (numero) => {
  const f = join(dossierDe(numero), 'etat.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : { etape: 'pret' };
};
// Écrit à côté, puis renommé : une coupure laisse l'ancien état, jamais une moitié.
export const ecrisEtat = (numero, etat) => {
  const f = join(dossierDe(numero), 'etat.json');
  writeFileSync(`${f}.neuf`, `${JSON.stringify(etat, null, 2)}\n`);
  renameSync(`${f}.neuf`, f);
  return etat;
};
export const dis = (texte) => console.log(`${new Date().toTimeString().slice(0, 8)}  ${texte}`);

// Un seul lot écrit dans l'arbre à la fois. Un verrou dont le processus est mort ne retient personne.
const VERROU_ARBRE = join(ETATS, 'arbre.pid');
// Après un redémarrage du Mac, ce numéro peut appartenir à un autre programme.
const vit = (pid) => /pilote\.mjs/.test(lance('ps', ['-o', 'command=', '-p', String(pid)]).texte);
export const seul = async (travail, { patiente = false } = {}) => {
  mkdirSync(ETATS, { recursive: true });
  const tenu = () => { const pid = existsSync(VERROU_ARBRE) ? Number(readFileSync(VERROU_ARBRE, 'utf8')) : 0; return pid && pid !== process.pid && vit(pid); };
  if (patiente && tenu()) dis('une commande manuelle occupe l’arbre : j’attends sa fin');
  while (patiente && tenu()) await new Promise((r) => setTimeout(r, 30_000));
  if (tenu()) arrete('un lot est déjà en cours : « meeshy-auto pause », puis attends sa fin');
  rmSync(VERROU_ARBRE, { force: true });
  writeFileSync(VERROU_ARBRE, String(process.pid), { flag: 'wx' });
  // Ce verrou tenu, un index.lock ne peut venir que d'une coupure.
  rmSync(join(COMMUN, 'worktrees', basename(ARBRE), 'index.lock'), { force: true });
  try { return await travail(); } finally { rmSync(VERROU_ARBRE, { force: true }); }
};
