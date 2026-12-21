import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueRefs, bodyDates, planFromEvent, dispatchPlan, resolveOption } from './projet.mjs';

const REPO = 'isopen-io/meeshy';

test('une PR cite ses issues par Closes, Fixes, Resolves ou Refs, une seule fois chacune', () => {
  const body = 'Closes #24158\nfixes #12, refs #13 et #14\nResolved isopen-io/meeshy#15\nRefs #24158';
  assert.deepEqual(issueRefs(body, REPO), [24158, 12, 13, 14, 15]);
});

test("un numéro sans mot-clé, ou d'un autre dépôt, n'est pas une référence", () => {
  assert.deepEqual(issueRefs('voir #99 ; Closes other/repo#7 ; PR #24030', REPO), []);
  assert.deepEqual(issueRefs(null, REPO), []);
});

test('Début et Échéance se lisent dans le corps, accent, casse et gras indifférents', () => {
  const body = 'texte\n**Début** : 2026-12-16\nEcheance: 2027-01-01\n';
  assert.deepEqual(bodyDates(body), { 'Début': '2026-12-16', 'Échéance': '2027-01-01' });
});

test("une date impossible ou absente ne se pose pas", () => {
  assert.deepEqual(bodyDates('Début : 2026-02-30\nÉchéance : demain'), {});
  assert.deepEqual(bodyDates(undefined), {});
});

test("une issue ouverte entre au projet en Todo si elle n'a pas de statut, avec ses dates", () => {
  const plan = planFromEvent('issues', { action: 'opened', issue: { number: 5, body: 'Échéance : 2026-12-31' } }, REPO);
  assert.deepEqual(plan, [{ number: 5, set: { 'Échéance': '2026-12-31' }, setIfEmpty: { Status: 'Todo' } }]);
});

test('une issue modifiée ne repose que ses dates ; sans date, rien à faire', () => {
  assert.deepEqual(planFromEvent('issues', { action: 'edited', issue: { number: 5, body: 'Début : 2026-12-20' } }, REPO),
    [{ number: 5, set: { 'Début': '2026-12-20' }, setIfEmpty: {} }]);
  assert.deepEqual(planFromEvent('issues', { action: 'edited', issue: { number: 5, body: 'rien' } }, REPO), []);
});

test('fermée ⇒ Done, rouverte ⇒ In Progress', () => {
  assert.deepEqual(planFromEvent('issues', { action: 'closed', issue: { number: 5 } }, REPO),
    [{ number: 5, set: { Status: 'Done' }, setIfEmpty: {} }]);
  assert.deepEqual(planFromEvent('issues', { action: 'reopened', issue: { number: 5 } }, REPO),
    [{ number: 5, set: { Status: 'In Progress' }, setIfEmpty: {} }]);
});

test('une PR ouverte, rouverte ou modifiée met en cours chaque issue citée', () => {
  const pr = { body: 'Closes #1\nRefs #2' };
  ['opened', 'reopened', 'edited', 'ready_for_review'].forEach((action) => {
    assert.deepEqual(planFromEvent('pull_request', { action, pull_request: pr }, REPO), [
      { number: 1, set: { Status: 'In Progress' }, setIfEmpty: {} },
      { number: 2, set: { Status: 'In Progress' }, setIfEmpty: {} },
    ]);
  });
});

test("une PR fermée ne touche rien : la fermeture de l'issue s'en charge", () => {
  assert.deepEqual(planFromEvent('pull_request', { action: 'closed', pull_request: { body: 'Closes #1' } }, REPO), []);
});

test('le dispatch pose les champs donnés sur chaque issue, sans champ vide', () => {
  const plan = dispatchPlan({ issues: '24158, #12', status: 'In Progress', debut: '2026-12-16', echeance: '', priorite: '', horizon: '1' });
  assert.deepEqual(plan, [
    { number: 24158, set: { Status: 'In Progress', 'Début': '2026-12-16', Horizon: '1' }, setIfEmpty: {} },
    { number: 12, set: { Status: 'In Progress', 'Début': '2026-12-16', Horizon: '1' }, setIfEmpty: {} },
  ]);
});

test('le dispatch refuse une date mal formée et une liste sans numéro', () => {
  assert.throws(() => dispatchPlan({ issues: '1', echeance: '31/12/2026' }), /Échéance/);
  assert.throws(() => dispatchPlan({ issues: 'aucune' }), /issue/);
});

test("une option se trouve par son nom, sa casse et ses accents indifférents, ou par le préfixe d'un horizon", () => {
  const options = [{ id: 'a', name: 'In Progress' }, { id: 'b', name: '1 · Fiable et honnête' }, { id: 'c', name: '2 · Fluide' }];
  assert.equal(resolveOption(options, 'in progress').id, 'a');
  assert.equal(resolveOption(options, '1').id, 'b');
  assert.equal(resolveOption(options, 'fiable et HONNETE').id, 'b');
  assert.equal(resolveOption(options, '3'), undefined);
});
