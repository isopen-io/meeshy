/**
 * L'IMAGE QUI TOURNE EN PRODUCTION PORTE CE QUE L'IMAGE D'APERÇU DESSINE (#22637).
 *
 * L'image d'aperçu dessine l'émoji de l'humeur (Pango, donc une police que fontconfig
 * connaît) et les films des cadres illustrés (lus au magasin des packs). Les deux
 * doivent être dans l'étage qui DEVIENT l'image publiée — le DERNIER `FROM` du
 * Dockerfile, que `docker.yml` construit sans `target` — et pas seulement dans une
 * étape de construction, qui ne part jamais en production.
 *
 * Lit le FICHIER du dépôt, sans parseur — même patron que les autres témoins de
 * configuration.
 *
 * @jest-environment node
 */

import fs from 'fs';
import path from 'path';
import { describe, expect, it } from '@jest/globals';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const DOCKERFILE = path.join(ROOT, 'services', 'gateway', 'Dockerfile');
const DOCKER_WORKFLOW = path.join(ROOT, '.github', 'workflows', 'docker.yml');

const withoutComments = (text: string): string =>
  text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');

const stages = (): readonly { readonly name: string; readonly body: string }[] => {
  const text = withoutComments(fs.readFileSync(DOCKERFILE, 'utf8'));
  const starts = [...text.matchAll(/^FROM [^\n]*?(?: AS (\S+))?$/gm)].map((match) => ({ name: match[1] ?? '', index: match.index ?? 0 }));
  return starts.map((start, i) => ({ name: start.name, body: text.slice(start.index, starts[i + 1]?.index ?? text.length) }));
};

const finalStage = () => {
  const all = stages();
  return all[all.length - 1];
};

/** Les paquets d'une commande `apt-get install` de l'étage, continuations comprises. */
const aptInstalled = (body: string): readonly string[] =>
  body
    .replace(/\\\n/g, ' ')
    .split(/&&|\n/)
    .filter((command) => /apt-get\s+install/.test(command))
    .flatMap((command) => command.replace(/.*apt-get\s+install/, '').split(/\s+/))
    .filter((word) => word.length > 0 && !word.startsWith('-') && !word.startsWith('"') && !word.includes('$'));

describe('L’image publiée de la passerelle', () => {
  it('est le dernier étage, celui que le workflow construit sans cible', () => {
    expect(finalStage().name).toBe('runner');
    const workflow = fs.readFileSync(DOCKER_WORKFLOW, 'utf8');
    expect(workflow).not.toMatch(/^\s*target:\s*(?!runner\b)/m);
  });

  it('installe la police d’émojis en couleur par apt-get dans cet étage final', () => {
    expect(aptInstalled(finalStage().body)).toContain('fonts-noto-color-emoji');
  });

  it('aucune étape de construction ne la porte à la place de l’étage final', () => {
    const builders = stages().slice(0, -1);
    builders.forEach((stage) => expect(aptInstalled(stage.body)).not.toContain('fonts-noto-color-emoji'));
  });

  it('copie le magasin des packs, où vivent les films des cadres, dans l’étage final', () => {
    expect(finalStage().body).toMatch(/^COPY [^\n]*services\/gateway\/assets\/ \.\/assets\/$/m);
  });
});
