/**
 * LA PASTILLE D'HUMEUR DE L'IMAGE D'APERÇU A UNE POLICE D'ÉMOJIS (#22628).
 *
 * L'image composée (`services/linkUnfurl/ogImage/compose.ts`) dessine l'humeur de
 * l'auteur — un émoji — avec Pango, qui ne voit que les polices que fontconfig
 * connaît. L'étage d'exécution de l'image de la passerelle n'avait que
 * `fonts-dejavu-core` : l'émoji y serait un carré vide. Ce témoin tombe si la
 * police d'émojis quitte l'étage d'exécution.
 *
 * Lit le FICHIER du dépôt, sans parseur — même patron que les autres témoins de
 * configuration.
 *
 * @jest-environment node
 */

import fs from 'fs';
import path from 'path';
import { describe, expect, it } from '@jest/globals';

const DOCKERFILE = path.resolve(__dirname, '..', '..', '..', '..', 'Dockerfile');

const runnerStage = (): string => {
  const text = fs.readFileSync(DOCKERFILE, 'utf8');
  const start = text.search(/^FROM [^\n]* AS runner$/m);
  expect(start).toBeGreaterThan(-1);
  return text
    .slice(start)
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
};

describe('L’étage d’exécution de la passerelle', () => {
  it('installe la police d’émojis en couleur que la pastille d’humeur nomme', () => {
    expect(runnerStage()).toMatch(/^\s*fonts-noto-color-emoji\s*\\$/m);
  });
});
