#!/usr/bin/env node
// GARDE DU VERDICT PLANIFIÉ DE `dev` (#21661)
//
// `ci.yml` porte un cron dont le seul rôle est de rendre un verdict COMPLET sur
// la branche d'intégration, que la cadence de fusion ne laisse plus arriver :
// mesuré le 2026-12-05, 43 des 50 derniers runs de poussée sur `dev` ont été
// évincés avant de démarrer, 0 vert, dernier vert 13 h 30 plus tôt.
//
// Ce verdict tient à TROIS propriétés, dont deux ne se voient pas en lisant le
// cron — et c'est pour cela que cette garde existe :
//
//   1. un `schedule:` existe, et sa période est d'au moins une heure : un cron
//      plus rapide qu'un run (19 à 149 min mesurées) s'évince lui-même ;
//   2. l'événement planifié a son PROPRE groupe de concurrence — dans celui des
//      poussées, la fusion suivante l'évince comme les 43 autres ;
//   3. il n'est JAMAIS annulable en cours — un fire qui tue un run à 90 %
//      rejoue la famine qu'on répare.
//
// Et la garde relit AUSSI la décision du 2026-09-01 (#4395) que ce lot ne doit
// pas défaire : une poussée sur `dev` ou `main` n'est pas annulable, une
// poussée sur une branche de travail l'est.
//
// Usage :
//   node scripts/ci/check-verdict-planifie.mjs --self-test
//   node scripts/ci/check-verdict-planifie.mjs

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ExpressionInconnue, render } from '../lib/lecture-workflow.mjs';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOW = '.github/workflows/ci.yml';

const contexte = (event_name, ref) => ({ github: { event_name, ref, ref_name: ref.replace('refs/heads/', '') } });

const rendu = (expression, event_name, ref) => {
  try {
    return render(expression, contexte(event_name, ref));
  } catch (erreur) {
    return erreur instanceof ExpressionInconnue ? `<illisible: ${erreur.message}>` : `<illisible>`;
  }
};

const blocConcurrence = (texte) => {
  const bloc = /^concurrency:\s*\n((?:[ \t]+.*\n?)+)/m.exec(texte);
  if (bloc === null) return null;
  const groupe = /^[ \t]+group:\s*(.+?)\s*$/m.exec(bloc[1]);
  const annulation = /^[ \t]+cancel-in-progress:\s*(.+?)\s*$/m.exec(bloc[1]);
  return { groupe: groupe?.[1] ?? null, annulation: annulation?.[1] ?? null };
};

const crons = (texte) => {
  const bloc = /^\s{2}schedule:\s*\n((?:\s{4,}.*\n?)+)/m.exec(texte);
  if (bloc === null) return [];
  return [...bloc[1].matchAll(/^\s*-\s*cron:\s*['"]?([^'"\n]+?)['"]?\s*$/gm)].map((trouve) => trouve[1].trim());
};

const MINUTE_FIXE = /^\d+$/;

export const violations = (texte) => {
  const trouves = crons(texte);
  const manques = [];
  if (trouves.length === 0)
    manques.push(`${WORKFLOW} : aucun \`schedule:\` — \`dev\` n'obtient plus de verdict quand les poussées s'évincent (#21661)`);
  trouves
    .filter((cron) => !MINUTE_FIXE.test(cron.split(/\s+/)[0] ?? ''))
    .forEach((cron) =>
      manques.push(`${WORKFLOW} : cron « ${cron} » tire plus d'une fois par heure — un fire plus rapide qu'un run s'évince lui-même (#21661)`),
    );

  const bloc = blocConcurrence(texte);
  if (bloc === null) return [...manques, `${WORKFLOW} : aucun bloc \`concurrency:\` au niveau du workflow`];
  if (bloc.groupe === null) return [...manques, `${WORKFLOW} : \`concurrency:\` sans \`group:\``];

  const groupePlanifie = rendu(bloc.groupe, 'schedule', 'refs/heads/dev');
  const groupePoussee = rendu(bloc.groupe, 'push', 'refs/heads/dev');
  if (groupePlanifie === groupePoussee)
    manques.push(
      `${WORKFLOW} : le verdict planifié partage le groupe des poussées (« ${groupePlanifie} ») — la fusion suivante l'évincera (#21661)`,
    );

  const annulation = bloc.annulation;
  if (annulation === null)
    manques.push(`${WORKFLOW} : \`concurrency:\` sans \`cancel-in-progress:\` — l'annulation par défaut tuerait le verdict planifié`);
  else {
    const dit = (event_name, ref) => rendu(annulation, event_name, ref);
    if (dit('schedule', 'refs/heads/dev') !== 'false')
      manques.push(`${WORKFLOW} : le verdict planifié est annulable en cours — un fire tuerait un run à 90 % (#21661)`);
    if (dit('push', 'refs/heads/dev') !== 'false')
      manques.push(`${WORKFLOW} : une poussée sur \`dev\` est annulable — c'est la famine de #4395, tranchée le 2026-09-01`);
    if (dit('push', 'refs/heads/main') !== 'false')
      manques.push(`${WORKFLOW} : une poussée sur \`main\` est annulable — c'est la famine de #4395, tranchée le 2026-09-01`);
    if (dit('push', 'refs/heads/claude/un-lot') !== 'true')
      manques.push(`${WORKFLOW} : une poussée sur une branche de travail n'est plus annulable — chaque poussée paierait un run complet (#4395)`);
  }
  return manques;
};

const JUSTE = [
  'on:',
  '  push:',
  '    branches: [main, dev]',
  '  schedule:',
  "    - cron: '15 */2 * * *'",
  'concurrency:',
  "  group: ci-${{ github.event_name == 'schedule' && 'verdict-planifie' || github.ref }}",
  "  cancel-in-progress: ${{ github.ref != 'refs/heads/dev' && github.ref != 'refs/heads/main' }}",
  '',
  'jobs:',
  '',
].join('\n');

const MUTATIONS = [
  ['schedule retiré', JUSTE.replace("  schedule:\n    - cron: '15 */2 * * *'\n", '')],
  ['cron toutes les 5 minutes', JUSTE.replace("'15 */2 * * *'", "'*/5 * * * *'")],
  ['groupe partagé avec les poussées', JUSTE.replace("ci-${{ github.event_name == 'schedule' && 'verdict-planifie' || github.ref }}", 'ci-${{ github.ref }}')],
  // Une clause `github.event_name != 'schedule'` dans l'annulation serait MORTE
  // (un `schedule` tourne sur la branche par défaut, donc la clause de `ref`
  // suffit) : la mutation qui l'enlève n'est pas un défaut, et ce garde ne
  // prétend pas la voir. Celle-ci en est un, et seule l'assertion planifiée la
  // nomme — les trois assertions de poussée la laissent passer.
  ['annulation gouvernée par l\'événement', JUSTE.replace("${{ github.ref != 'refs/heads/dev' && github.ref != 'refs/heads/main' }}", "${{ github.event_name == 'schedule' }}")],
  ['poussée sur dev annulable', JUSTE.replace("github.ref != 'refs/heads/dev' && ", '')],
  ['branche de travail plus annulable', JUSTE.replace('cancel-in-progress: ${{ ', 'cancel-in-progress: ${{ false && ')],
  ['bloc de concurrence absent', JUSTE.replace(/^concurrency:[\s\S]*?\n\njobs:/m, 'jobs:')],
];

const autoTest = () => {
  const refusee = violations(JUSTE);
  if (refusee.length > 0) {
    console.error(`self-test : la forme juste est refusée — ${refusee.join(' · ')}`);
    return 1;
  }
  // Une mutation qui ne MUTE pas est un témoin vide : `String.replace` dont le
  // motif ne se trouve plus rend le texte inchangé, sans rien dire.
  const inertes = MUTATIONS.filter(([, texte]) => texte === JUSTE).map(([nom]) => nom);
  if (inertes.length > 0) {
    console.error(`self-test : mutations inertes (le motif ne se trouve plus) — ${inertes.join(', ')}`);
    return 1;
  }
  const ratees = MUTATIONS.filter(([, texte]) => violations(texte).length === 0).map(([nom]) => nom);
  if (ratees.length > 0) {
    console.error(`self-test : mutations non détectées — ${ratees.join(', ')}`);
    return 1;
  }
  console.log(`self-test : forme juste acceptée, ${MUTATIONS.length}/${MUTATIONS.length} mutations détectées.`);
  return 0;
};

const main = () => {
  if (process.argv.includes('--self-test')) return autoTest();
  const manques = violations(readFileSync(join(RACINE, WORKFLOW), 'utf8'));
  manques.forEach((manque) => console.error(`::error title=Verdict planifié::${manque}`));
  if (manques.length > 0) return 1;
  console.log('Verdict planifié : cron présent, groupe de concurrence à part, jamais annulable (#21661).');
  return 0;
};

process.exit(main());
