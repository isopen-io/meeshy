/**
 * Aucun déploiement n'efface de lui-même les fichiers du Kernel sans ligne
 * (#26615) : le premier passage en production compte, l'effacement attend
 * l'accord du porteur. La variable est pourtant TRANSMISE, sans quoi la poser sur
 * l'hôte ne ferait rien.
 *
 * Lit les fichiers du dépôt, comme `world-seed-off-in-production.test.ts`.
 *
 * @jest-environment node
 */
import fs from 'node:fs';
import path from 'node:path';
import { kernelOrphanEraseArmed } from '../../../services/kernel/kernel-orphan-files';

const INFRASTRUCTURE = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'infrastructure');
const NAME = 'KERNEL_ORPHAN_ERASE_ENABLED';
const linesOf = (file: string) => fs.readFileSync(path.join(INFRASTRUCTURE, file), 'utf8').split('\n').map((line) => line.trim());

describe(`${NAME} dans l’infrastructure`, () => {
  it.each(['docker/compose/docker-compose.prod.yml', 'docker/compose/docker-compose.staging.yml'])('%s la transmet, éteinte quand l’hôte ne pose rien', (file) => {
    const [line, ...others] = linesOf(file).filter((candidate) => candidate.startsWith(`- ${NAME}=`));
    expect(others).toEqual([]);
    const [, withoutHost] = /=\$\{KERNEL_ORPHAN_ERASE_ENABLED:-([^}]*)\}$/.exec(line ?? '') ?? [];
    expect(withoutHost).toBeDefined();
    expect(kernelOrphanEraseArmed({ [NAME]: withoutHost })).toBe(false);
  });

  it.each(['docker/compose/.env.staging.template', 'envs/.env.example'])('%s la propose éteinte', (file) => {
    expect(linesOf(file).filter((line) => line.startsWith(NAME))).toEqual([`${NAME}=false`]);
  });
});
