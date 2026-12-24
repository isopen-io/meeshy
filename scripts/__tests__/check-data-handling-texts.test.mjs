import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { KEPT_ON_SCREEN, interfaceTexts, tellOf, verdict, webEntries } from '../check-data-handling-texts.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const text = (platform, key, value) => ({ platform, key, value, where: 'ici' });

test('une phrase qui raconte le sort d’une donnée est reconnue, tournure par tournure', () => {
  const telling = [
    'Un coffre chiffré sur ton téléphone. Meeshy ne reçoit pas ce code.',
    "Meeshy n'en reçoit que des fichiers illisibles.",
    'Meeshy garde une copie pendant treize mois.',
    'Meeshy ne peut pas lire la copie gardée ici.',
    'Transcription gardée sur cet appareil et, pour les phrases finales, sur le serveur Meeshy.',
    'Vos appels passent par un relais Meeshy : votre correspondant ne voit pas votre adresse IP.',
    'Le texte est traité sur nos serveurs.',
    'Les notifications n’affichent pas le texte : le serveur ne le connaît pas.',
    'Les messages sont conservés pendant un an.',
    'Votre message est effacé après 24 heures.',
    'Ton code ne quitte jamais ton téléphone.',
    "Rien ne quitte l'appareil sans votre partage.",
    'Code enregistré sans être envoyé',
    'Aucune image n’est envoyée.',
  ];
  for (const sentence of telling) assert.notEqual(tellOf(sentence), null, sentence);
});

test('un réglage, un échec ou un résultat de geste ne sont pas pris pour un récit', () => {
  const plain = [
    'Un coffre chiffré sur ton téléphone, ouvert par ton code.',
    'Le serveur a refusé cette publication telle quelle.',
    'Transcrire via le serveur',
    'Relayé par le serveur',
    'Les messages disparaissent 24 h après leur réception.',
    'Votre correspondant ne voit pas votre adresse IP. La connexion peut être un peu plus lente.',
    'Enregistré dans l’album Meeshy',
    'Votre message n’est pas parti : vérifiez votre connexion.',
    'Meeshy a besoin de votre micro pour les messages vocaux.',
    'Gardé 3 fois aujourd’hui',
  ];
  for (const sentence of plain) assert.equal(tellOf(sentence), null, sentence);
});

test('les espaces insécables d’une phrase française ne la font pas passer inaperçue', () => {
  assert.notEqual(tellOf('Meeshy garde vos positions 30 jours.'), null);
});

test('le catalogue web se lit sur une ligne, sur deux, et avec ses apostrophes échappées', () => {
  const source = ["export const FR = {", "  'a.un': 'Une phrase.',", "  'a.deux':", "    'Sur la ligne d\\'après.',", '  "a.trois": "Entre guillemets.",', '};'].join('\n');
  assert.deepEqual(webEntries(source), [
    { key: 'a.un', value: 'Une phrase.' },
    { key: 'a.deux', value: "Sur la ligne d'après." },
    { key: 'a.trois', value: 'Entre guillemets.' },
  ]);
});

test('un texte neuf rougit, un texte inscrit passe, et une étoile couvre son panneau seulement', () => {
  const texts = [text('web', 'neuf.note', 'Meeshy garde vos photos.'), text('ios', 'panneau.un', 'Chiffré sur nos serveurs'), text('ios', 'autre.un', 'Chiffré sur nos serveurs')];
  const { told, stale } = verdict(texts, [{ because: 'essai', texts: ['ios:panneau.*'] }]);
  assert.deepEqual(told.map(({ id }) => id), ['web:neuf.note', 'ios:autre.un']);
  assert.deepEqual(stale, []);
});

test('une inscription qui ne couvre plus aucun texte rougit', () => {
  const { told, stale } = verdict([text('web', 'a.b', 'Meeshy garde vos photos.')], [{ because: 'essai', texts: ['web:a.b', 'web:a.c', 'ios:a.*'] }]);
  assert.deepEqual(told, []);
  assert.deepEqual(stale, ['web:a.c', 'ios:a.*']);
});

test('le dépôt tient la règle, et la lecture porte bien sur les trois plateformes', () => {
  const texts = interfaceTexts(ROOT);
  for (const platform of ['web', 'ios', 'android']) assert.ok(texts.filter((entry) => entry.platform === platform).length > 3000, platform);
  assert.deepEqual(verdict(texts, KEPT_ON_SCREEN), { told: [], stale: [] });
});
