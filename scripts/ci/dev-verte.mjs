#!/usr/bin/env node
// `dev` EST-ELLE VERTE, ET DE QUAND DATE LA MESURE ? (#21661)
//
// Rien à voir avec `pr-verte.mjs`, qui juge les checks d'un SHA de tête. Ici la
// question est l'autre : la branche d'intégration reçoit une fusion toutes les
// quelques minutes, un run complet met de 19 à 149 minutes (mesuré), et la file
// de concurrence ne garde qu'UN run en attente — le reste est évincé avant de
// démarrer. Une session qui demande « `dev` est-elle verte ? » doit donc
// remonter des dizaines de runs annulés pour trouver une conclusion, et c'est
// cette remontée que ce script fait une fois pour toutes.
//
// LA RÈGLE
//
//   • Un run n'est un VERDICT que s'il a CONCLU `success`, `failure` ou
//     `timed_out`. `cancelled` n'est pas un verdict rouge : c'est l'absence de
//     verdict (le run a été évincé, souvent sans un seul job). `skipped` et
//     `neutral` disent « je n'ai pas jugé » — la leçon d'#18045, appliquée au
//     niveau du run.
//   • Le verdict retenu est le plus RÉCENT, quel que soit son événement : une
//     poussée, le verdict planifié de `dev`, un `workflow_dispatch` délibéré.
//   • UN VERDICT PORTE SUR UN SHA, PAS SUR UNE BRANCHE. La sortie dit donc
//     toujours de combien de commits `dev` a avancé depuis : un vert à sept
//     commits de la tête ne dit rien des sept.
//
// Sorties : 0 vert, 1 rouge, 3 aucun verdict (famine), 2 l'outil n'a pas pu
// lire. Une panne de lecture n'est jamais un verdict.
//
// Usage :
//   node scripts/ci/dev-verte.mjs
//   node scripts/ci/dev-verte.mjs --branche main --json
//   node scripts/ci/dev-verte.mjs --self-test

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const CONCLUSIONS_JUGEES = new Set(['success', 'failure', 'timed_out']);

export const estVerdict = (run) =>
  run?.status === 'completed' && CONCLUSIONS_JUGEES.has(run?.conclusion);

export const choisirVerdict = (runs) =>
  (runs ?? [])
    .filter(estVerdict)
    .sort((a, b) => (a.created_at === b.created_at ? b.id - a.id : a.created_at < b.created_at ? 1 : -1))[0] ?? null;

// Ce que la famine a coûté DEPUIS le verdict retenu : les runs évincés avant
// d'avoir pu conclure. Sans verdict, c'est tout ce que la fenêtre porte.
export const evinces = (runs, verdict) =>
  (runs ?? []).filter(
    (run) => run?.conclusion === 'cancelled' && (verdict === null || run.created_at > verdict.created_at),
  ).length;

const ageMinutes = (verdict, maintenant) => Math.round((maintenant - Date.parse(verdict.created_at)) / 60_000);

const ligneDistance = (distance) => {
  if (distance === null || distance === undefined) return 'distance inconnue : le sha du verdict est absent du clone (git fetch origin).';
  if (distance === 0) return 'ce verdict porte sur la tête de la branche.';
  return `la branche a avancé de ${distance} commits depuis ce verdict — il ne dit rien d'eux.`;
};

export const resume = ({ verdict, maintenant, distance, rouges, evincesDepuis = 0, branche = 'dev' }) => {
  if (verdict === null || verdict === undefined)
    return {
      etat: 'aucun verdict',
      code: 3,
      lignes: [
        `${branche} : AUCUN VERDICT — aucun run de ce workflow n'a conclu dans la fenêtre lue.`,
        `${evincesDepuis} runs évincés avant d'avoir pu conclure (#21661).`,
      ],
    };
  const vert = verdict.conclusion === 'success';
  const lignes = [
    `${branche} : ${vert ? 'VERT' : 'ROUGE'} — verdict ${verdict.conclusion} du ${verdict.created_at}`
    + ` (il y a ${ageMinutes(verdict, maintenant)} min), sha ${String(verdict.head_sha ?? '').slice(0, 8)}`
    + `, événement ${verdict.event ?? 'inconnu'}, run ${verdict.id}.`,
    ligneDistance(distance),
  ];
  if (!vert && rouges !== undefined && rouges !== null)
    lignes.push(rouges.length === 0 ? 'aucun job rouge nommé (le run a conclu rouge sans job en échec).' : `jobs rouges : ${rouges.join(', ')}.`);
  if (evincesDepuis > 0) lignes.push(`${evincesDepuis} runs évincés depuis ce verdict (#21661).`);
  return { etat: vert ? 'vert' : 'rouge', code: vert ? 0 : 1, lignes };
};

const CAS_RUNS = [
  { id: 9, event: 'push', status: 'completed', conclusion: 'cancelled', head_sha: 'aaaaaaaa', created_at: '2026-12-05T02:40:00Z' },
  { id: 8, event: 'push', status: 'in_progress', conclusion: null, head_sha: 'bbbbbbbb', created_at: '2026-12-05T02:31:00Z' },
  { id: 7, event: 'push', status: 'completed', conclusion: 'cancelled', head_sha: 'cccccccc', created_at: '2026-12-05T02:25:00Z' },
  { id: 6, event: 'push', status: 'completed', conclusion: 'failure', head_sha: 'dddddddd', created_at: '2026-12-05T01:24:00Z' },
  { id: 5, event: 'schedule', status: 'completed', conclusion: 'success', head_sha: 'eeeeeeee', created_at: '2026-12-05T00:15:00Z' },
];

const autoTest = () => {
  assert.equal(estVerdict({ status: 'completed', conclusion: 'success' }), true);
  assert.equal(estVerdict({ status: 'completed', conclusion: 'failure' }), true);
  assert.equal(estVerdict({ status: 'completed', conclusion: 'timed_out' }), true);
  // Une ANNULATION n'est pas un verdict rouge : c'est l'absence de verdict.
  assert.equal(estVerdict({ status: 'completed', conclusion: 'cancelled' }), false);
  assert.equal(estVerdict({ status: 'completed', conclusion: 'skipped' }), false);
  assert.equal(estVerdict({ status: 'completed', conclusion: 'neutral' }), false);
  assert.equal(estVerdict({ status: 'in_progress', conclusion: null }), false);
  assert.equal(estVerdict(null), false);

  // Le verdict retenu est le plus RÉCENT qui a conclu — ici un rouge, alors que
  // trois runs plus frais existent et qu'un vert plus ancien est disponible.
  assert.equal(choisirVerdict(CAS_RUNS)?.id, 6);
  // L'ordre d'arrivée ne change pas le choix.
  assert.equal(choisirVerdict([...CAS_RUNS].reverse())?.id, 6);
  // À date égale, le run le plus récemment créé gagne.
  assert.equal(
    choisirVerdict([
      { id: 1, status: 'completed', conclusion: 'success', created_at: '2026-12-05T00:00:00Z' },
      { id: 2, status: 'completed', conclusion: 'failure', created_at: '2026-12-05T00:00:00Z' },
    ])?.id,
    2,
  );
  // Famine totale : aucun run n'a conclu.
  assert.equal(choisirVerdict(CAS_RUNS.filter((r) => !estVerdict(r))), null);
  assert.equal(choisirVerdict([]), null);

  // Ce que la famine a coûté : les runs évincés DEPUIS le verdict retenu.
  assert.equal(evinces(CAS_RUNS, choisirVerdict(CAS_RUNS)), 2);
  assert.equal(evinces(CAS_RUNS, null), 2);

  const vert = { id: 5, event: 'schedule', status: 'completed', conclusion: 'success', head_sha: 'eeeeeeee', created_at: '2026-12-05T00:15:00Z' };
  const t = Date.parse('2026-12-05T02:45:00Z');

  assert.equal(resume({ verdict: choisirVerdict(CAS_RUNS), maintenant: t }).code, 1);
  assert.equal(resume({ verdict: vert, maintenant: t }).code, 0);
  assert.equal(resume({ verdict: null, maintenant: t }).code, 3);
  // Un verdict A UN ÂGE, et il est dit.
  assert.match(resume({ verdict: vert, maintenant: t }).lignes.join('\n'), /150 min/);
  // UN VERDICT PORTE SUR UN SHA : la distance est dite, et son absence aussi.
  assert.match(resume({ verdict: vert, maintenant: t, distance: 7 }).lignes.join('\n'), /7 commits/);
  assert.match(resume({ verdict: vert, maintenant: t, distance: null }).lignes.join('\n'), /distance inconnue/);
  // Un vert à distance nulle est le seul qui parle de la TÊTE de la branche.
  assert.match(resume({ verdict: vert, maintenant: t, distance: 0 }).lignes.join('\n'), /la t\u00eate/);
  // Les jobs rouges d'un verdict rouge sont nommés quand on les a lus.
  assert.match(
    resume({ verdict: choisirVerdict(CAS_RUNS), maintenant: t, rouges: ['Qualité TS (bun)'] }).lignes.join('\n'),
    /Qualit\u00e9 TS \(bun\)/,
  );
  console.log('dev-verte --self-test : 23 cas tenus');
};

const depot = () => {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  const trouve = /[:/]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(url);
  if (trouve === null) throw new Error(`origin illisible : ${url}`);
  return trouve[1];
};

const lireGh = (chemin) =>
  JSON.parse(execFileSync('gh', ['api', chemin, '--paginate=false'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));

const distanceDepuis = (sha, branche) => {
  try {
    return Number(
      execFileSync('git', ['rev-list', '--count', `${sha}..origin/${branche}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(),
    );
  } catch {
    return null;
  }
};

const jobsRouges = (repo, run) => {
  try {
    return lireGh(`repos/${repo}/actions/runs/${run}/jobs?per_page=100`)
      .jobs.filter((job) => job.conclusion === 'failure')
      .map((job) => job.name)
      .sort();
  } catch {
    return null;
  }
};

const main = () => {
  if (process.argv.includes('--self-test')) return autoTest();
  const branche = process.argv[process.argv.indexOf('--branche') + 1] ?? 'dev';
  const brancheLue = process.argv.includes('--branche') ? branche : 'dev';
  let runs;
  let repo;
  try {
    repo = depot();
    runs = lireGh(`repos/${repo}/actions/workflows/ci.yml/runs?branch=${brancheLue}&per_page=100`).workflow_runs;
  } catch (erreur) {
    console.error(`dev-verte : lecture impossible — ${erreur.message.split('\n')[0]}`);
    return 2;
  }
  const verdict = choisirVerdict(runs);
  const { etat, code, lignes } = resume({
    verdict,
    maintenant: Date.now(),
    distance: verdict === null ? undefined : distanceDepuis(verdict.head_sha, brancheLue),
    rouges: verdict !== null && verdict.conclusion !== 'success' ? jobsRouges(repo, verdict.id) : undefined,
    evincesDepuis: evinces(runs, verdict),
    branche: brancheLue,
  });
  if (process.argv.includes('--json')) console.log(JSON.stringify({ etat, code, branche: brancheLue, verdict, lignes }, null, 2));
  else lignes.forEach((ligne) => console.log(ligne));
  return code;
};

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main() ?? 0);
