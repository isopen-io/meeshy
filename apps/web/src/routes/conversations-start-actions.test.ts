import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

import { actionsDeDemarrage, START_ACTION_PATHS } from './conversations-start-actions';

const here = dirname(fileURLToPath(import.meta.url));
const table = readFileSync(join(here, 'route-table.tsx'), 'utf8');

/**
 * **LES ACCÈS RAPIDES SUIVENT LES NEUF D'iOS, MOINS CE QUE LE WEB N'A PAS** (#21704) —
 * `ConversationListQuickActions.Action` : chercher des membres, ses contacts, ses filleuls (héros), puis nouveau
 * message, story, mood, post, inviter, lien raccourci. « Mes contacts » n'a pas d'écran web, et l'envoyer sur
 * `/discover` doublerait « chercher des membres » et la porte « Amis » de l'en-tête : il n'est pas peint.
 */
describe('les accès rapides du démarrage', () => {
  test('l’ordre d’iOS, sans « mes contacts »', () => {
    expect(actionsDeDemarrage('fr').map((action) => action.key)).toEqual([
      'findMembers',
      'myAffiliates',
      'newMessage',
      'story',
      'humeur',
      'post',
      'inviter',
      'shortcutLink',
    ]);
  });

  test('les héros sont ceux d’iOS ; inviter redevient une tuile', () => {
    const heroes = actionsDeDemarrage('fr').filter((action) => action.hero === true).map((action) => action.key);
    expect(heroes).toEqual(['findMembers', 'myAffiliates']);
  });

  test('inviter ne partage plus le glyphe du lien de partage de l’en-tête', () => {
    const inviter = actionsDeDemarrage('fr').find((action) => action.key === 'inviter');
    expect(inviter?.glyph).toBe('userPlus');
  });

  test('chaque porte qui navigue mène à une adresse RÉELLE de la table de routes', () => {
    const paths = Object.values(START_ACTION_PATHS);
    expect(paths.length).toBe(7);
    paths.forEach((path) => expect(table).toContain(`pattern: '${path}'`));
  });

  test('chaque porte porte un libellé du catalogue ; seules story, humeur et inviter gardent leur indice d’hier', () => {
    actionsDeDemarrage('fr').forEach((action) => expect(action.label.length).toBeGreaterThan(0));
    expect(actionsDeDemarrage('fr').filter((action) => action.hint !== undefined).map((action) => action.key)).toEqual(['story', 'humeur', 'inviter']);
  });

  test('aucun texte d’explication n’est ajouté : inviter, rangé en tuile, perd son (i) et garde son indice en `title`', () => {
    expect(actionsDeDemarrage('fr').filter((action) => action.hintQuestion !== undefined)).toEqual([]);
  });
});
