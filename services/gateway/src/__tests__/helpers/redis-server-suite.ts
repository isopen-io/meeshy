/**
 * #21126 — une suite SAUTÉE est verte, donc son silence n'est pas une preuve.
 *
 * PLUSIEURS suites de la passerelle exigent un `redis-server` RÉEL, et aucun
 * double ne peut les remplacer : elles éprouvent ce que la passerelle VOISINE
 * voit, ou ce qu'un magasin partagé rend.
 *
 * Ce tableau est un REPÈRE, pas un inventaire qui fait foi : la population se
 * dérive de l'IMPORT de ce module, et c'est ainsi que
 * `redis-server-skip-single-site-guard.test.ts` la compte depuis #21946 —
 * jusque-là il en listait deux en dur et affirmait « les deux suites », donc il
 * est resté vert quand une troisième est arrivée.
 *
 * **Et cette première ligne annonçait « TROIS suites » alors qu'elles étaient
 * ONZE** (mesuré le 2026-12-13, #23599, cette suite comprise). Le paragraphe
 * disait juste — son tableau n'est qu'un repère — et portait pourtant un
 * COMPTE, que rien ne dérive et que rien ne fait rougir : un nombre en tête
 * d'un texte qui se dit non autoritatif se lit quand même comme un inventaire.
 * Il n'y en a plus, et le relevé est une commande :
 *
 * ```bash
 * grep -rln describeWithRedisServer services/gateway/src   # moins ce fichier et son cliquet
 * ```
 *
 * | suite | ce qu'elle prouve |
 * |---|---|
 * | `socketio/__tests__/redis-adapter-cross-instance.test.ts` | la fan-out inter-instances (#3723) |
 * | `socketio/handlers/__tests__/StatusHandler.crossNodeTypingAudience-21081.test.ts` | l'EXCLUSION à travers les nœuds (#21081, #16800) |
 * | `utils/__tests__/socket-rate-limiter-cross-instance-21946.test.ts` | le plafond d'un budget socket est celui de la GRAPPE (#21946) |
 * | `socketio/__tests__/viewing-cross-instance-23599.test.ts` | le sac d'une socket traverse la grappe, et un `Set` y arrive MUET (#23599) |
 *
 * La seconde prouve une propriété de **SÉCURITÉ** : qu'un lecteur que la loi
 * des cercles refuse ne reçoit pas la frappe quand il est connecté à un autre
 * nœud. Jusqu'à ce lot, les deux se sautaient elles-mêmes dès que
 * `redis-server` manquait du PATH — et la CI ne l'installait pas. Mesuré sur le
 * run 47342959710 (`dev` à `76ba07bb3`, 2026-12-04) : les tranches 2/3 et 3/3
 * du job passerelle rendent chacune « Test Suites: **1 skipped** », soit
 * exactement ces deux fichiers, les seuls du dépôt qui portent ce motif. **La
 * propriété de sécurité n'était gardée en CI par aucun témoin**, et aucun rouge
 * ne pouvait le dire.
 *
 * ## La règle, et pourquoi elle n'est pas « ne jamais sauter »
 *
 * Sauter est légitime là où personne n'a promis le binaire : un poste, un
 * conteneur de session. Sauter est une FAUTE là où il est promis — et la CI le
 * promet, puisque ce lot le lui fait installer. Le discriminant est donc
 * l'environnement, jamais la disponibilité :
 *
 * | `redis-server` sur le PATH | la CI tourne | verdict |
 * |---|---|---|
 * | oui | — | la suite TOURNE |
 * | non | non | sautée, en le DISANT |
 * | non | **oui** | **ROUGE**, en nommant l'étape qui l'installe |
 *
 * C'est le même arbitrage que `ffmpeg`, `jpegtran`, `avifenc` et
 * `heif-convert`, dont les suites ÉCHOUENT quand le binaire manque
 * (`ExifStrip.gain-map.test.ts`) : ce lot aligne le redis sur ses voisins, en
 * gardant le saut hors CI que ses voisins n'ont pas.
 *
 * Il n'y a **pas d'échappatoire** par variable d'environnement. Une variable
 * qui rend le saut acceptable en CI est exactement ce que quelqu'un posera le
 * jour où le rouge dérange, et la propriété redeviendrait non gardée en silence.
 * Un job de CI qui lance la suite de la passerelle installe `redis-server`.
 */

import { describe, it, expect } from '@jest/globals';
import { spawnSync } from 'child_process';

export type RedisServerSuiteVerdict =
  | { readonly kind: 'run' }
  | { readonly kind: 'skip'; readonly reason: string }
  | { readonly kind: 'fail'; readonly reason: string };

/**
 * `CI` est posée par GitHub Actions sur CHAQUE job. Les valeurs qu'un outil
 * pose pour dire « non » (`false`, `0`, chaîne vide) ne comptent pas comme une
 * promesse.
 */
export const ciDemandsRedisServer = (env: Readonly<Record<string, string | undefined>>): boolean => {
  const raw = (env.CI ?? '').trim().toLowerCase();
  return raw !== '' && raw !== 'false' && raw !== '0';
};

export const INSTALL_STEP_HINT =
  'l’étape « Install ffmpeg, jpegtran, avifenc, heif-convert and redis-server (gateway) » de .github/workflows/ci.yml l’installe';

export const redisServerSuiteVerdict = (input: {
  readonly onPath: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
}): RedisServerSuiteVerdict => {
  if (input.onPath) return { kind: 'run' };
  if (ciDemandsRedisServer(input.env)) {
    return {
      kind: 'fail',
      reason: `« redis-server » est absent du PATH alors que la CI le DEMANDE : ${INSTALL_STEP_HINT}. Une suite SAUTÉE est verte — ce rouge est volontaire (#21126).`,
    };
  }
  return {
    kind: 'skip',
    reason: '« redis-server » absent du PATH et hors CI — suite sautée.',
  };
};

export const redisServerOnPath = (): boolean => spawnSync('redis-server', ['--version']).status === 0;

/**
 * À appeler À LA PLACE de `describe` par toute suite qui exige un
 * `redis-server` réel. Site UNIQUE de la décision : les deux suites ne portent
 * plus ni sonde, ni `describe.skip`, ni message.
 */
export const describeWithRedisServer = (label: string, body: () => void): void => {
  const verdict = redisServerSuiteVerdict({ onPath: redisServerOnPath(), env: process.env });

  if (verdict.kind === 'run') {
    describe(label, body);
    return;
  }

  if (verdict.kind === 'skip') {
    console.warn(`[${label}] ${verdict.reason}`);
    describe.skip(label, body);
    return;
  }

  describe(label, () => {
    it('exige un « redis-server » réel, que la CI doit installer (#21126)', () => {
      expect(verdict.reason).toBe('');
    });
  });
};
