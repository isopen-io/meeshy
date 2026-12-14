#!/usr/bin/env node
// Le VERDICT d'une chaîne de CI : l'agrégateur ne conclut vert que si tout ce dont il dépend a
// été jugé et l'a été favorablement.
//
// Un agrégateur `if: always()` qui ne fait qu'écrire un tableau conclut « success » même quand
// un job a échoué : le tableau dit la vérité, la case à cocher non. Ici, l'agrégateur lit
// `toJSON(needs)` et sort NON NUL en nommant ce qui l'empêche de conclure.
//
// Seuls `success` et `skipped` sont verts. `skipped` l'est parce qu'un job sauté par sa zone n'a
// rien à prouver, et le sauter parce qu'un amont a échoué rougit déjà cet amont.
//
// ─── TROIS SORTIES, PARCE QU'UN JOB ANNULÉ N'A RIEN PROUVÉ (#23802) ─────────────────────────
//
// Tout ce qui n'est pas vert empêche de conclure — c'est fail-closed, et ça ne bouge pas : un
// agrégateur qui verdirait sur `cancelled` laisserait FUSIONNER en annulant des jobs. Mais
// « je n'ai pas de verdict » et « un job a échoué » sont deux phrases, et les dire toutes les
// deux « rouge — <liste de jobs> » NOMME COMME FAUTIFS des jobs qui n'ont rien fait de mal.
//
//   échec        au moins un `failure`        → ROUGE,     code 1
//   non jugé     `cancelled` / inconnu seuls  → INCOMPLET, code 3
//   rien         que du vert                  → vert,      code 0
//
// L'ORDRE est une propriété : un `failure` À CÔTÉ d'une annulation reste ROUGE. Sans cette
// priorité, une éviction MASQUERAIT un vrai échec — strictement pire que le défaut corrigé.
//
// Le dépôt porte déjà cette distinction du côté qui LIT (`dev-verte.mjs`, #21661 : « une
// ANNULATION n'est pas un verdict rouge, c'est l'ABSENCE de verdict ») ; elle manquait du côté
// qui l'ÉCRIT. Le coût mesuré est un faux rouge sur la PR et un réveil d'agent intitulé
// « CI check failed » — deux fois en une heure le 2026-12-13, car la cadence de fusion évince
// sans cesse (#23473), et **annuler soi-même un run devenu caduc pour économiser du runner est
// précisément ce qui pose ce faux rouge**.
//
// CE QUE CE SCRIPT NE PEUT PAS SAVOIR, et il faut le dire : POURQUOI un job a été annulé.
// `needs` ne porte pas l'âge du run, et le discriminant d'une vraie famine est
// `run_started_at - created_at` qui GRANDIT d'un run à l'autre
// (`tasks/lessons/2026-11-15-un-run-annule-n-est-ni-un-verdict-ni-une-panne.md`). D'où le mot
// « annulé » et jamais « évincé » : le script rapporte un FAIT, pas une cause.
//
// Et la CONCLUSION du check reste `failure` dans les deux cas non verts : GitHub la dérive du
// statut de sortie du job, et aucun code de sortie ne fait conclure un job `cancelled`. La
// distinction vit donc dans le MESSAGE — c'est la limite de ce lot, écrite plutôt que promise.
//
// Usage (dans le job, NEEDS_JSON posé) :
//   node scripts/ci/needs-verdict.mjs
//   node scripts/ci/needs-verdict.mjs --self-test

import assert from 'node:assert/strict';

const VERTS = new Set(['success', 'skipped']);

const nomsAvec = (needs, predicat) =>
  Object.entries(needs)
    .filter(([, job]) => predicat(job?.result))
    .map(([nom]) => nom)
    .sort();

/** Les jobs qui ont PROUVÉ un défaut. Eux seuls sont des fautifs. */
export const echecs = (needs) => nomsAvec(needs, (r) => r === 'failure');

/**
 * Les jobs qui n'ont rien prouvé : annulés, ou dont le résultat est absent ou
 * inconnu. Ils empêchent de conclure sans être en cause.
 */
export const nonJuges = (needs) => nomsAvec(needs, (r) => r !== 'failure' && !VERTS.has(r));

/**
 * Conservé : `rouges` est la réunion des deux, c'est-à-dire « tout ce qui
 * n'est pas vert ». La garde fail-closed se lit encore d'une seule fonction, et
 * son nom historique ne change pas de sens — il cesse seulement d'être ce que
 * le MESSAGE nomme.
 */
export const rouges = (needs) => [...echecs(needs), ...nonJuges(needs)].sort();

const verdict = (needs) => {
  const enEchec = echecs(needs);
  const enAttente = nonJuges(needs);

  if (enEchec.length > 0) {
    const suite = enAttente.length > 0 ? ` (et non jugés : ${enAttente.join(', ')})` : '';
    return { code: 1, message: `Verdict : rouge — ${enEchec.join(', ')}${suite}` };
  }
  if (enAttente.length > 0) {
    return {
      code: 3,
      message:
        `Verdict : INCOMPLET — aucun échec, mais ${enAttente.length} job(s) n'ont pas été jugés : ` +
        `${enAttente.join(', ')}. Un job annulé n'a rien prouvé : ces noms ne sont pas des fautifs. ` +
        `Cause la plus fréquente sur ce dépôt : une poussée plus récente a évincé ce run (#23473).`,
    };
  }
  return { code: 0, message: `Verdict : vert (${Object.keys(needs).length} jobs jugés).` };
};

const autoTest = () => {
  // ─── La garde fail-closed, inchangée : tout ce qui n'est pas vert compte ───
  assert.deepEqual(rouges({}), []);
  assert.deepEqual(rouges({ a: { result: 'success' }, b: { result: 'skipped' } }), []);
  assert.deepEqual(rouges({ b: { result: 'failure' }, a: { result: 'cancelled' }, c: { result: 'success' } }), ['a', 'b']);
  assert.deepEqual(rouges({ a: null, b: {} }), ['a', 'b']);
  assert.deepEqual(rouges({ a: { result: 'neutral' }, b: { result: 'success' } }), ['a']);
  assert.equal(verdict({ prisma: { result: 'failure' }, build: { result: 'skipped' } }).code, 1);
  assert.match(verdict({ prisma: { result: 'failure' } }).message, /prisma/);
  assert.equal(verdict({ x: { result: 'success' }, y: { result: 'skipped' } }).code, 0);

  // ─── #23802 — LE TRI : un fautif est un `failure`, et rien d'autre ─────────
  assert.deepEqual(echecs({ a: { result: 'failure' }, b: { result: 'cancelled' }, c: { result: 'success' } }), ['a']);
  assert.deepEqual(nonJuges({ a: { result: 'failure' }, b: { result: 'cancelled' }, c: { result: 'success' } }), ['b']);
  // Un résultat absent, vide ou inconnu n'a rien prouvé non plus : il n'accuse personne.
  assert.deepEqual(nonJuges({ a: null, b: {}, c: { result: 'neutral' } }), ['a', 'b', 'c']);
  assert.deepEqual(echecs({ a: null, b: {}, c: { result: 'neutral' } }), []);

  // ─── Les TROIS sorties ─────────────────────────────────────────────────────
  assert.equal(verdict({ a: { result: 'success' } }).code, 0);
  assert.equal(verdict({ a: { result: 'failure' } }).code, 1);
  assert.equal(verdict({ a: { result: 'cancelled' } }).code, 3);

  // Un run ENTIÈREMENT évincé rend INCOMPLET, jamais « rouge — <tous les jobs> ».
  const evince = verdict({ build: { result: 'cancelled' }, test: { result: 'cancelled' }, python: { result: 'cancelled' } });
  assert.equal(evince.code, 3);
  assert.match(evince.message, /INCOMPLET/);
  assert.doesNotMatch(evince.message, /rouge/);
  // Et il DIT que ces noms ne sont pas des fautifs — c'est tout l'objet du lot.
  assert.match(evince.message, /ne sont pas des fautifs/);

  // ─── L'ORDRE est une propriété : un échec À CÔTÉ d'une annulation reste ROUGE
  // Sans cette priorité, une éviction MASQUERAIT un vrai échec.
  const mixte = verdict({ build: { result: 'cancelled' }, test: { result: 'failure' } });
  assert.equal(mixte.code, 1);
  assert.match(mixte.message, /rouge — test/);
  assert.doesNotMatch(mixte.message, /INCOMPLET/);
  // Le job annulé est quand même NOMMÉ, mais du bon côté de la phrase.
  assert.match(mixte.message, /non jugés : build/);

  // ─── La garde ne s'est pas RELÂCHÉE : aucune des trois sorties non vertes
  // ne rend 0. C'est ce qui empêcherait de fusionner en annulant des jobs.
  for (const resultat of ['failure', 'cancelled', 'neutral', undefined]) {
    assert.notEqual(verdict({ a: { result: resultat } }).code, 0);
  }

  console.log('needs-verdict --self-test : 27 cas tenus (dont les trois sorties et la priorité échec > annulation)');
};

const main = () => {
  if (process.argv.includes('--self-test')) return autoTest();
  const brut = process.env.NEEDS_JSON;
  if (!brut) {
    console.error('::error title=Verdict::NEEDS_JSON absent : le job doit poser env NEEDS_JSON: ${{ toJSON(needs) }}');
    process.exit(2);
  }
  const { code, message } = verdict(JSON.parse(brut));
  console.log(message);
  if (code !== 0) console.error(`::error title=Verdict::${message}`);
  process.exit(code);
};

if (import.meta.url === `file://${process.argv[1]}`) main();
