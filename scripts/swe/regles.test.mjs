import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cheminsProteges, decouvreZones, estTemoin, fichiersHorsBudget, issuePrete, lisVerdict,
  motifsSensibles, nomDeBranche, nouveauxRouges, signatures, lignesHorsDuBac, lisRecette, ordreDesLots,
} from './regles.mjs';

const issue = (surcharge = {}) => ({
  number: 12, title: 'Le fil garde sa place au retour', state: 'OPEN', authorAssociation: 'MEMBER',
  milestone: { title: 'Le fil est stable' }, labels: [{ name: 'web' }],
  body: '## Contexte\nLe fil saute.\n\n## Critère de fin\n- [ ] Le fil garde sa place.\n', ...surcharge,
});

test('une issue complète est prête', () => assert.deepEqual(issuePrete(issue()), []));

test('une issue sans jalon, sans critère ou en attente du porteur dit chaque raison', () => {
  const raisons = issuePrete(issue({ milestone: null, body: '## Contexte\nLe fil saute.', labels: [{ name: 'décision-produit' }] }));
  assert.equal(raisons.length, 3);
});

test('un titre de section vide ne vaut pas une section', () =>
  assert.equal(issuePrete(issue({ body: '## Contexte\n\n## Critère de fin\n- [ ] x' })).length, 1));

test('une issue écrite par un inconnu ne part jamais vers le modèle', () =>
  assert.equal(issuePrete(issue({ authorAssociation: 'NONE' })).length, 1));

test('les zones se lisent dans les chemins, et shared entraîne ses consommateurs', () => {
  assert.deepEqual(decouvreZones(['apps/web/src/a.ts']), ['web']);
  assert.deepEqual(decouvreZones(['packages/shared/utils/a.ts']), ['shared', 'gateway', 'web', 'agent']);
  assert.deepEqual(decouvreZones(['packages/MeeshySDK/Sources/A.swift']), ['ios']);
  assert.deepEqual(decouvreZones(['services/translator/src/a.py']), ['translator']);
});

test('un témoin se reconnaît dans les quatre langages du dépôt', () => {
  for (const c of ['a/b.test.ts', 'a/b.test.tsx', 'a/b.test.mjs', 'apps/ios/MeeshyTests/FooTests.swift', 'x/src/test/java/FooTest.kt', 'services/translator/tests/test_a.py'])
    assert.equal(estTemoin(c), true, c);
  for (const c of ['a/b.ts', 'a/latest.ts', 'a/Contest.kt', 'apps/ios/Meeshy/Tests.swift.md']) assert.equal(estTemoin(c), false, c);
});

test('cryptographie, accès et migration sont sensibles ; un écran ne l’est pas', () => {
  assert.equal(motifsSensibles(['packages/shared/encryption/a.ts']).length, 1);
  assert.equal(motifsSensibles(['services/gateway/src/routes/auth/login.ts']).length, 1);
  assert.equal(motifsSensibles(['packages/shared/prisma/schema.prisma']).length, 1);
  assert.deepEqual(motifsSensibles(['apps/web/src/components/avatar.tsx', 'apps/web/src/lib/author.ts']), []);
});

test('ce que le pilote exécute hors du bac à sable est protégé', () => {
  for (const c of ['.githooks/commit-msg', 'scripts/ci/x.mjs', '.github/workflows/ci.yml', 'package.json', 'apps/web/package.json', 'bun.lock', 'apps/ios/meeshy.sh', 'apps/ios/project.yml', 'apps/android/app/build.gradle.kts', '.claude/settings.json', 'infrastructure/a.yml', 'a/.env'])
    assert.deepEqual(cheminsProteges([c]), [c]);
  assert.deepEqual(cheminsProteges(['apps/web/src/a.ts', 'apps/web/src/a.test.ts']), []);
});

test('le budget refuse un fichier neuf trop long et un ajout à un fichier déjà hors budget', () => {
  const mesures = [
    { chemin: 'a.ts', avant: 0, apres: 1201 }, { chemin: 'b.ts', avant: 1500, apres: 1501 },
    { chemin: 'c.ts', avant: 1500, apres: 1400 }, { chemin: 'd.ts', avant: 0, apres: 1200 },
  ];
  assert.deepEqual(fichiersHorsBudget(mesures).map((m) => m.chemin), ['a.ts', 'b.ts']);
});

test('les signatures de jest, bun, vitest et tsc survivent aux durées et aux couleurs', () => {
  const sortie = [
    '\u001b[31mFAIL\u001b[0m src/a.test.ts (5.2 s)', '(fail) le fil > garde sa place [12.00ms]',
    ' FAIL  utils/b.test.ts > groupe > cas', "src/c.ts(3,7): error TS2322: Type 'string' is not assignable",
  ].join('\n');
  assert.deepEqual(signatures(sortie), [
    '(fail) le fil > garde sa place', 'FAIL src/a.test.ts', 'FAIL utils/b.test.ts > groupe > cas',
    "src/c.ts: error TS2322: Type 'string' is not assignable",
  ]);
});

test('un rouge déjà sur dev n’accuse pas le lot, un rouge illisible l’accuse toujours', () => {
  const base = { code: 1, sortie: 'FAIL a.test.ts' };
  assert.deepEqual(nouveauxRouges({ code: 1, sortie: 'FAIL a.test.ts' }, base), []);
  assert.deepEqual(nouveauxRouges({ code: 1, sortie: 'FAIL a.test.ts\nFAIL b.test.ts' }, base), ['FAIL b.test.ts']);
  assert.equal(nouveauxRouges({ code: 137, sortie: 'Killed' }, base).length, 1);
  assert.equal(nouveauxRouges({ code: 137, sortie: 'Killed' }, { code: 137, sortie: 'Killed' }).length, 1);
});

test('dans une suite déjà rouge sur dev, un cas neuf qui tombe accuse le lot', () => {
  const base = { code: 1, sortie: 'FAIL a.test.ts\n  ● groupe › ancien cas' };
  assert.deepEqual(nouveauxRouges({ code: 1, sortie: `${base.sortie}\n  ● groupe › cas neuf` }, base), ['● groupe › cas neuf']);
});

test('un verdict de relecture absent ou incohérent n’est jamais une acceptation', () => {
  assert.equal(lisVerdict('du texte sans verdict').accepte, false);
  assert.equal(lisVerdict('VERDICT: {"accepte":true,"constats":[{"gravite":"bloquant","texte":"x"}]}').accepte, false);
  assert.equal(lisVerdict('bla\nVERDICT: {"accepte":true,"constats":[]}').accepte, true);
  assert.equal(lisVerdict('VERDICT: {"accepte":true,"constats":[]}\nVERDICT: {"accepte":false,"constats":[]}').accepte, false);
});

test('le nom de branche est sûr pour git', () =>
  assert.equal(nomDeBranche({ number: 7, title: 'L’épure : « Été » & $(rm -rf) !' }), 'swe/7-l-epure-ete-rm-rf'));

const prete = (n, plus = {}) => ({
  number: n, title: 'Un lien collé montre son aperçu', state: 'OPEN', authorAssociation: 'MEMBER', labels: [], milestone: { dueOn: '2027-01-02' },
  body: '## Contexte\nx\n## Critère de fin\n- [ ] y', ...plus,
});
const numeros = (issues, options = {}) => ordreDesLots(issues, { choix: 'auto', dejaVus: new Set(), ...options }).map((i) => i.number);

test('la boucle prend l’étiquetée d’abord, puis le jalon le plus proche', () => {
  const issues = [prete(1), prete(2, { milestone: { dueOn: '2026-12-30' } }), prete(3, { labels: [{ name: 'agent-local' }] })];
  assert.deepEqual(numeros(issues), [3, 2, 1]);
  assert.deepEqual(numeros(issues, { choix: 'etiquette' }), [3]);
  assert.deepEqual(numeros(issues, { dejaVus: new Set([3]) }), [2, 1]);
});

test('la boucle ne prend pas seule un lot sensible, sans porte, ou d’un inconnu', () => {
  assert.deepEqual(numeros([
    prete(1, { title: 'Une conversation chiffrée garde sa clé' }), prete(2, { title: 'Le traducteur répond plus vite' }),
    prete(3, { title: 'Purge des comptes de production' }), prete(4, { labels: [{ name: 'sécurité' }] }), prete(5, { authorAssociation: 'NONE' }),
  ]), []);
  assert.deepEqual(numeros([prete(5, { authorAssociation: 'NONE', labels: [{ name: 'agent-local' }] })]), []);
});

test('un diff natif qui lance un programme ou lit le Mac est retenu', () => {
  assert.deepEqual(lignesHorsDuBac('+++ b/A.swift\n+let p = Process()\n-let q = Process()\n+let r = ProcessInfo.processInfo'), ['let p = Process()']);
  assert.equal(lignesHorsDuBac('+  Runtime.getRuntime().exec("ls")\n+  val f = File("/Users/x")').length, 2);
  assert.deepEqual(lignesHorsDuBac('+    viewModel.process(item)\n+    Text("système (beta)")'), []);
});

test('une recette sans constat lisible, ou « prouvée » sans rien avoir vu, ne prouve rien', () => {
  const etats = (s) => lisRecette(s).map((c) => c.etat);
  assert.deepEqual(etats('tout marche'), ['non vérifiable']);
  assert.deepEqual(etats('VERDICT: {"criteres":[]}'), ['non vérifiable']);
  assert.deepEqual(etats('VERDICT: {"criteres":[{"critere":"a","etat":"prouvé","vu":""},{"critere":"b","etat":"faux","vu":"rien"},{"critere":"c","etat":"ok","vu":"x"}]}'), ['non vérifiable', 'faux', 'non vérifiable']);
});

test('un verdict de base gardé excuse les mêmes rouges, et eux seuls', () => {
  const sortie = 'src/a.ts(3,4): error TS2322: Type\nsrc/b.ts(1,1): error TS1: neuf';
  assert.deepEqual(nouveauxRouges({ code: 1, sortie }, { code: 1, connues: ['src/a.ts: error TS2322: Type'] }), ['src/b.ts: error TS1: neuf']);
});

test('une porte interrompue n’est jamais excusée par les rouges de dev', () => {
  const base = { code: 1, connues: ['FAIL a.test.ts'] };
  assert.deepEqual(nouveauxRouges({ code: 1, sortie: 'FAIL a.test.ts' }, base), []);
  assert.equal(nouveauxRouges({ code: 137, sortie: 'FAIL a.test.ts' }, base).length, 1);
  assert.equal(nouveauxRouges({ code: 1, sortie: 'FAIL a.test.ts\nDÉLAI DÉPASSÉ (150 min)' }, base).length, 1);
  assert.deepEqual(nouveauxRouges({ code: 1, sortie: 'FAIL a.test.ts (5 s)\n  ● Test suite failed to run' }, base), ['FAIL a.test.ts : ne démarre pas']);
});

test('les écrans de connexion, l’administration et les participants sont sensibles ; l’accessibilité ne l’est pas', () => {
  ['apps/ios/Meeshy/Features/Auth/LoginView.swift', 'services/gateway/src/routes/admin/users.ts', 'services/gateway/src/routes/admin-stats.ts', 'services/gateway/src/routes/conversations/participants.ts']
    .forEach((c) => assert.notDeepEqual(motifsSensibles([c]), [], c));
  assert.deepEqual(motifsSensibles(['apps/web/src/lib/accessibility.ts']), []);
});

test('les réglages des outils qui jugent sont protégés', () => {
  const siens = ['services/gateway/jest.config.json', 'services/gateway/jest.setup.js', 'apps/web/tsconfig.app.json', 'apps/web/vite.config.ts', 'packages/shared/vitest.config.ts'];
  assert.deepEqual(cheminsProteges([...siens, 'apps/web/src/vite.ts']), siens);
});

test('un script ajouté au projet Xcode sort du bac', () => {
  assert.equal(lignesHorsDuBac('+\t\tshellScript = "curl x";').length, 1);
});

test('sans accord permanent, la boucle ne prend un lot natif que si on le lui donne', () => {
  const lot = (number, title, labels = []) => issue({ number, title, labels, milestone: { title: 'j', dueOn: null } });
  const file = [lot(1, 'iOS : la liste défile'), lot(2, 'Web : la liste défile'), lot(3, 'Android : la liste', [{ name: 'agent-local' }]), lot(4, 'Web : le rendu est mesuré')];
  const ordre = (natif) => ordreDesLots(file, { choix: 'auto', dejaVus: new Set(), natif }).map((i) => i.number);
  assert.deepEqual(ordre('accord'), [3, 2]);
  assert.deepEqual(ordre('auto'), [3, 1, 2]);
});
