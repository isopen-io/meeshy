#!/usr/bin/env node
// Garde de l'installation figée de l'image du gateway [#11546]
//
// Le Dockerfile du gateway installait ses dépendances SANS lockfile
// (`bun install --no-save`, `pnpm install --no-frozen-lockfile`) : chaque
// construction résolvait à neuf chaque `^x.y.z`, et une version jamais revue
// pouvait partir en production (libsignal 0.105.3, qui exige Node 24 sur une
// image node:22 — évitée de justesse par un épinglage exact, audit #9438).
//
// La règle, lue sur `services/gateway/Dockerfile` :
//   1. toute installation (`bun install`, `pnpm install`) porte
//      `--frozen-lockfile`, et aucune ne porte `--no-frozen-lockfile` ni
//      `--no-save` ;
//   2. le lockfile de la racine est copié dans l'image (`bun.lock`, et
//      `pnpm-lock.yaml` dès qu'une installation pnpm existe) ;
//   3. l'image copie le manifeste de CHAQUE workspace que la racine déclare,
//      et d'aucun autre : un gel ne passe que si l'image porte exactement le
//      graphe que le lockfile décrit. Un workspace ajouté au dépôt sans être
//      ajouté ici rougit cette garde avant de rougir le build.
//   4. aucune autre installation (`npm install|ci|i`, `yarn`, `bun i|add`,
//      `pnpm add`) ne contourne le gel, et l'installation de production
//      refuse un module niché sous services/gateway ou packages/shared ;
//   5. `docker.yml` reconstruit le gateway quand un lockfile change seul, et
//      `ci.yml` refuse, avant la fusion, un lockfile en retard sur un manifeste.

import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCKERFILE = 'services/gateway/Dockerfile';

const logicalText = (text) =>
  text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n')
    .replace(/\\\n/g, ' ');

const installCommands = (text) =>
  [...logicalText(text).matchAll(/\b(bun|pnpm)\s+install\b[^;&|\n]*/g)].map((m) => ({
    tool: m[1],
    command: m[0].trim(),
  }));

const strayInstalls = (text) =>
  [
    ...logicalText(text).matchAll(/\b(?:(?:npm|yarn)\s+(?:install|ci|i|add)|yarn(?=\s*$|\s*[;&|])|(?:bun|pnpm)\s+(?:i|add))\b[^;&|\n]*/gm),
  ].map((m) => m[0].trim());

const productionInstallLines = (text) =>
  logicalText(text)
    .split('\n')
    .filter((line) => /\b(bun|pnpm)\s+install\b/.test(line) && /--prod(uction)?\b/.test(line));

const NESTED_DIRS = ['services/gateway/node_modules', 'packages/shared/node_modules'];

const copiedSources = (text) =>
  logicalText(text)
    .split('\n')
    .map((line) => /^\s*COPY\s+(.*)$/i.exec(line))
    .filter((m) => m !== null)
    .map((m) => m[1].split(/\s+/).filter((t) => t.length > 0 && !t.startsWith('--')))
    .filter((tokens) => tokens.length >= 2)
    .flatMap((tokens) => tokens.slice(0, -1));

export function workspacesOf(rootDir) {
  const manifest = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'));
  return manifest.workspaces
    .flatMap((glob) => {
      const base = glob.replace(/\/\*$/, '');
      return glob.endsWith('/*')
        ? readdirSync(join(rootDir, base), { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => `${base}/${d.name}`)
        : [base];
    })
    .filter((dir) => existsSync(join(rootDir, dir, 'package.json')))
    .sort();
}

export function violations(text, workspaces) {
  const installs = installCommands(text);
  const sources = copiedSources(text);
  const found = [];
  if (installs.length === 0) found.push(`${DOCKERFILE} : aucune installation trouvée`);
  installs
    .filter(({ command }) => !/--frozen-lockfile\b/.test(command) || /--no-frozen-lockfile\b/.test(command))
    .forEach(({ command }) => found.push(`${DOCKERFILE} : installation sans lockfile figé — \`${command}\``));
  installs
    .filter(({ command }) => /--no-save\b/.test(command))
    .forEach(({ command }) => found.push(`${DOCKERFILE} : \`--no-save\` ignore le lockfile — \`${command}\``));
  strayInstalls(text).forEach((command) =>
    found.push(`${DOCKERFILE} : installation hors de \`bun install\` / \`pnpm install\` figés — \`${command}\``),
  );
  productionInstallLines(text).forEach((line) =>
    NESTED_DIRS.filter((dir) => !line.includes(dir)).forEach((dir) =>
      found.push(`${DOCKERFILE} : l'installation de production ne contrôle pas que \`${dir}\` reste vide`),
    ),
  );
  if (!sources.includes('bun.lock')) found.push(`${DOCKERFILE} : \`bun.lock\` n'est pas copié dans l'image`);
  if (installs.some(({ tool }) => tool === 'pnpm') && !sources.includes('pnpm-lock.yaml'))
    found.push(`${DOCKERFILE} : \`pnpm-lock.yaml\` n'est pas copié alors qu'une installation pnpm existe`);
  const copiedManifests = new Set(
    sources
      .filter((s) => /^[^/]+\/[^/]+\/(package\.json)?$/.test(s))
      .map((s) => s.replace(/\/(package\.json)?$/, '')),
  );
  workspaces
    .filter((ws) => !copiedManifests.has(ws))
    .forEach((ws) => found.push(`${DOCKERFILE} : le manifeste du workspace \`${ws}\` n'est pas copié — le gel échouera`));
  [...copiedManifests]
    .filter((ws) => !workspaces.includes(ws))
    .forEach((ws) => found.push(`${DOCKERFILE} : \`${ws}\` est copié mais n'est pas un workspace de la racine`));
  return found;
}

const LOCKFILES = ['bun.lock', 'pnpm-lock.yaml'];
const DOCKER_YML = '.github/workflows/docker.yml';
const CI_YML = '.github/workflows/ci.yml';

export function workflowViolations({ docker, ci }) {
  const found = [];
  LOCKFILES.filter((lock) => !new RegExp(`^\\s*-\\s*'${lock.replace('.', '\\.')}'\\s*$`, 'm').test(docker)).forEach((lock) =>
    found.push(`${DOCKER_YML} : \`${lock}\` n'est pas dans les paths — un lockfile changé seul ne reconstruit rien`),
  );
  const gatewayLine = docker.split('\n').find((line) => /echo "gateway=\$\(.*CHANGED/.test(line)) ?? '';
  LOCKFILES.filter((lock) => !gatewayLine.replace(/\\/g, '').includes(lock)).forEach((lock) =>
    found.push(`${DOCKER_YML} : \`${lock}\` n'entre pas dans le calcul \`gateway=\` — l'image garde l'ancien graphe`),
  );
  const freshness = ci.split('\n').find((line) => /git diff --exit-code/.test(line) && LOCKFILES.every((l) => line.includes(l)));
  if (!freshness)
    found.push(`${CI_YML} : aucune étape ne refuse un lockfile en retard sur les manifestes avant la fusion`);
  return found;
}

const WS = ['packages/shared', 'services/gateway'];
const OK = [
  'COPY package.json bun.lock pnpm-lock.yaml ./',
  'COPY packages/shared/ ./packages/shared/',
  'COPY services/gateway/package.json ./services/gateway/',
  'RUN if [ "$PM" = "bun" ]; then \\',
  '      bun install --frozen-lockfile --filter @meeshy/gateway; \\',
  '    else \\',
  '      pnpm install --frozen-lockfile --prod && pnpm store prune; \\',
  '    fi && \\',
  '    for d in services/gateway/node_modules packages/shared/node_modules; do test -z "$(ls -A $d)"; done',
  '',
].join('\n');
const MUTATIONS = [
  ['bun sans gel', OK.replace('bun install --frozen-lockfile', 'bun install')],
  ['bun --no-save', OK.replace('bun install --frozen-lockfile', 'bun install --frozen-lockfile --no-save')],
  ['pnpm --no-frozen-lockfile', OK.replace('pnpm install --frozen-lockfile', 'pnpm install --no-frozen-lockfile')],
  ['bun.lock absent', OK.replace(' bun.lock', '')],
  ['pnpm-lock.yaml absent', OK.replace(' pnpm-lock.yaml', '')],
  ['manifeste de workspace manquant', OK.replace('COPY services/gateway/package.json ./services/gateway/\n', '')],
  ['ancien Dockerfile', 'COPY services/gateway/package.json ./\nRUN bun install --no-save\n'],
  ['npm install ajouté', `${OK}RUN npm install left-pad\n`],
  ['npm ci ajouté', `${OK}RUN npm ci\n`],
  ['alias bun i', `${OK}RUN bun i left-pad\n`],
  ['bun add', `${OK}RUN bun add left-pad\n`],
  ['pnpm add', `${OK}RUN pnpm add left-pad\n`],
  ['yarn', `${OK}RUN yarn install\n`],
  ['imbrication de shared non contrôlée', OK.replace(' packages/shared/node_modules', '')],
];

const DOCKER_YML_OK = [
  "    paths:",
  "      - 'services/gateway/**'",
  "      - 'bun.lock'",
  "      - 'pnpm-lock.yaml'",
  `            echo "gateway=$([[ "$CHANGED" == *"services/gateway/"* ]] || grep -qxE 'bun\\.lock|pnpm-lock\\.yaml' <<< "$CHANGED" && echo true || echo false)" >> $GITHUB_OUTPUT`,
  '',
].join('\n');
const CI_YML_OK = [
  '      - name: Préparer Node et les dépendances',
  '        uses: ./.github/actions/preparer-js',
  '      - name: Lockfiles à jour des manifestes',
  '        run: git diff --exit-code -- bun.lock pnpm-lock.yaml',
  '',
].join('\n');
const WORKFLOW_MUTATIONS = [
  ['bun.lock hors des paths', { docker: DOCKER_YML_OK.replace("      - 'bun.lock'\n", ''), ci: CI_YML_OK }],
  ['pnpm-lock.yaml hors des paths', { docker: DOCKER_YML_OK.replace("      - 'pnpm-lock.yaml'\n", ''), ci: CI_YML_OK }],
  ['lockfile hors du calcul gateway=', { docker: DOCKER_YML_OK.replace(` || grep -qxE 'bun\\.lock|pnpm-lock\\.yaml' <<< "$CHANGED"`, ''), ci: CI_YML_OK }],
  ['fraîcheur du lockfile non contrôlée', { docker: DOCKER_YML_OK, ci: CI_YML_OK.replace('git diff --exit-code -- bun.lock pnpm-lock.yaml', 'true') }],
];

function selfTest() {
  const accepted = violations(OK, WS);
  if (accepted.length !== 0) throw new Error(`self-test : la forme juste est refusée : ${accepted.join(' ; ')}`);
  if (violations(`# bun install --no-save\n${OK}`, WS).length !== 0)
    throw new Error('self-test : un commentaire est lu comme une installation');
  if (violations(OK, [...WS, 'apps/web']).length === 0)
    throw new Error('self-test : un workspace non copié passe');
  const workflowsAccepted = workflowViolations({ docker: DOCKER_YML_OK, ci: CI_YML_OK });
  if (workflowsAccepted.length !== 0)
    throw new Error(`self-test : les workflows justes sont refusés : ${workflowsAccepted.join(' ; ')}`);
  const missed = [
    ...MUTATIONS.filter(([, t]) => violations(t, WS).length === 0).map(([n]) => n),
    ...WORKFLOW_MUTATIONS.filter(([, w]) => workflowViolations(w).length === 0).map(([n]) => n),
  ];
  if (missed.length > 0) throw new Error(`self-test : mutations non détectées : ${missed.join(', ')}`);
  const total = MUTATIONS.length + WORKFLOW_MUTATIONS.length;
  console.log(`self-test : ${total}/${total} mutations détectées.`);
  return 0;
}

function main() {
  if (process.argv.includes('--self-test')) return selfTest();
  const found = [
    ...violations(readFileSync(join(ROOT, DOCKERFILE), 'utf8'), workspacesOf(ROOT)),
    ...workflowViolations({
      docker: readFileSync(join(ROOT, DOCKER_YML), 'utf8'),
      ci: readFileSync(join(ROOT, CI_YML), 'utf8'),
    }),
  ];
  found.forEach((v) => console.error(v));
  if (found.length === 0) console.log(`${DOCKERFILE} : l'image s'installe depuis le lockfile, figé.`);
  return found.length === 0 ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exit(main());
}
