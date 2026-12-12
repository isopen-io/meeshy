// packages/shared/__tests__/ci/redis-server-installed-where-the-gateway-suite-runs.test.ts
//
// #21126 — deux suites de la passerelle exigent un `redis-server` RÉEL, et
// l'une d'elles prouve une propriété de SÉCURITÉ : qu'un lecteur que la loi des
// cercles refuse ne reçoit pas la frappe quand il est connecté à un AUTRE nœud
// (#21081, #16800). Aucun double ne peut la prouver — un double d'`io` rend
// l'exclusion qu'on lui demande, et la question est justement de savoir si
// l'adaptateur la fait respecter chez le voisin.
//
// Jusqu'à #21126, la CI n'installait pas ce binaire et les deux suites se
// sautaient elles-mêmes. Mesuré sur le run 47342959710 (`dev` à `76ba07bb3`,
// 2026-12-04) : les tranches 2/3 et 3/3 du job passerelle rendaient chacune
// « Test Suites: 1 skipped » — exactement ces deux fichiers, les seuls du dépôt
// qui portaient ce motif. **Une suite sautée est VERTE** : l'absence de rouge
// ne disait rien, et c'est ce qui a permis à l'état de durer.
//
// Ce que ce garde protège, et c'est l'autre moitié du lot : la suite rougit
// désormais sous CI quand le binaire manque (`describeWithRedisServer`), donc
// retirer la ligne apt casse le gate de façon BRUYANTE. Mais un rouge qui
// apparaît à la tranche 2 d'un job de quinze minutes se lit mal ; celui-ci se
// lit tout de suite, et il NOMME la ligne à remettre.
//
// Placement : la suite `shared` tourne sur chaque PR (`ci.yml`, matrice
// `test`), comme pour `ios-pr-compile-gate.test.ts` — même famille, même
// raison.
//
// #23490 — CE GARDE A UN JUMEAU, ET IL FAUT LE SAVOIR AVANT DE TOUCHER À LA
// LIGNE APT. `scripts/__tests__/apt-install.test.mjs` INTERDIT qu'un workflow
// appelle `apt-get` en direct (site unique `scripts/ci/apt-install.sh`, #23474) ;
// celui-ci EXIGE que `redis-server` figure sur la ligne qui l'installe. Les deux
// se sont contredits pendant un run, parce que celui-ci jugeait la FORME du
// verbe. Il juge désormais la PROPRIÉTÉ, et reconnaît les deux formes.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WORKFLOW_PATH = fileURLToPath(new URL('../../../../.github/workflows/ci.yml', import.meta.url));

/**
 * Les commentaires du workflow CITENT `redis-server` et le run mesuré. Les
 * retirer avant toute assertion évite qu'une PROSE satisfasse un garde que le
 * YAML ne satisfait plus — c'est la règle de `ios-pr-compile-gate.test.ts`, et
 * elle mord ici précisément parce que ce lot a écrit cette prose.
 */
const withoutComments = (yaml: string): string =>
  yaml
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');

const WORKFLOW = readFileSync(WORKFLOW_PATH, 'utf8');
const EXECUTABLE = withoutComments(WORKFLOW);

/** Le bloc d'UN job, de sa clé à la clé du job suivant (indentation 2). */
const jobBlock = (yaml: string, key: string): string => {
  const lines = yaml.split('\n');
  const start = lines.findIndex((line) => line === `  ${key}:`);
  if (start < 0) return '';
  const after = lines.slice(start + 1).findIndex((line) => /^  [A-Za-z0-9_-]+:\s*$/.test(line));
  return (after < 0 ? lines.slice(start) : lines.slice(start, start + 1 + after)).join('\n');
};

const TEST_JOB = jobBlock(EXECUTABLE, 'test');

describe('#21126 — le job qui lance la suite passerelle installe redis-server', () => {
  it('trouve bien le job de la matrice de tests, et il lance la passerelle en tranches', () => {
    expect(TEST_JOB).not.toBe('');
    expect(TEST_JOB).toContain("'services/gateway'");
    expect(TEST_JOB).toContain('--shard=');
  });

  /**
   * LA PROPRIÉTÉ, PAS LA FORME (#23490). Ce garde a cherché `apt-get … install`
   * jusqu'au 2026-12-12, et #23474 a cassé le rouge en déplaçant la ligne vers le
   * site unique `scripts/ci/apt-install.sh` — la propriété intacte,
   * `redis-server` toujours installé dans la même étape, et le garde à `0`.
   *
   * **Une refactorisation qui PRÉSERVE une propriété mais CHANGE sa forme casse
   * tout garde qui assertait la forme.** Et le cliquet de #23474 ne pouvait pas
   * l'attraper : il INTERDIT qu'un workflow appelle `apt-get` en direct, donc les
   * deux gardes se contredisaient — l'un exigeait la forme que l'autre refusait.
   *
   * Les deux formes sont donc reconnues, et c'est `redis-server` sur la ligne
   * d'installation qui est jugé, jamais le verbe qui l'installe.
   */
  it('installe `redis-server`, dans l’étape conditionnée sur la passerelle', () => {
    const installs = TEST_JOB.split('\n').filter(
      (line) => (line.includes('apt-get') && line.includes('install')) || line.includes('scripts/ci/apt-install.sh'),
    );
    expect(installs.length).toBeGreaterThan(0);
    expect(installs.some((line) => /(^|\s)redis-server(\s|\\|$)/.test(line))).toBe(true);
  });

  it('VÉRIFIE le binaire après l’installation — un apt qui réussit à moitié ne se voit pas autrement', () => {
    expect(TEST_JOB).toMatch(/command -v redis-server/);
  });

  // Les deux suites montent LEUR redis sur un port libre. Le service qu'apt
  // démarre n'est pas seulement inutile : il ferait diverger la CI du
  // conteneur où ces témoins ont été prouvés — binaire présent, rien à
  // l'écoute — pour toute suite qui se branche pour de vrai au lieu de doubler
  // ioredis. L'arrêt se garde ici parce qu'un `apt install` futur le
  // redémarrerait sans que rien ne le dise.
  it('ARRÊTE le service qu’apt démarre, et VÉRIFIE que 6379 est fermé', () => {
    expect(TEST_JOB).toMatch(/redis-server\s+2>\/dev\/null|service redis-server stop/);
    expect(TEST_JOB).toContain('/dev/tcp/127.0.0.1/6379');
  });

  it('garde les quatre binaires déjà exigés : ce lot en AJOUTE un, il n’en remplace aucun', () => {
    for (const binary of ['ffmpeg', 'libjpeg-turbo-progs', 'libavif-bin', 'libheif-examples']) {
      expect(TEST_JOB).toContain(binary);
    }
  });
});
