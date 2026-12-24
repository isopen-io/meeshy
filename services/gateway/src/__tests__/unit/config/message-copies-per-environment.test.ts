/**
 * CE QUE CHAQUE ENVIRONNEMENT GARDE D'UN MESSAGE (#26336, décision ouverte #26375).
 *
 * La production ne garde aucune copie tant que le porteur n'a pas tranché ; le
 * staging en garde, comptes de test seulement. Le bloc `environment:` est une
 * liste EXPLICITE, sans `env_file` : un réglage absent de la liste n'atteint
 * jamais le conteneur, quoi que l'hôte pose.
 *
 * @jest-environment node
 */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from '@jest/globals';
import { evidencePolicy } from '../../../services/evidence/evidencePolicy';

const COMPOSE_DIR = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'infrastructure', 'docker', 'compose');
const SETTINGS = ['LAPSED_MESSAGES_KEPT', 'REPORT_EVIDENCE_ENABLED'] as const;

/** Ce que le conteneur reçoit quand l'hôte ne pose rien ; `undefined` si la composition ne transmet pas le réglage. */
function receivedWithoutHostEnv(compose: string): Record<string, string | undefined> {
  const source = fs.readFileSync(path.join(COMPOSE_DIR, compose), 'utf8');
  return Object.fromEntries(
    SETTINGS.map((name) => [name, new RegExp(`^\\s*-\\s*${name}=\\$\\{${name}:-([^}]*)\\}\\s*$`, 'm').exec(source)?.[1]]),
  );
}

describe('les copies de messages, par environnement', () => {
  it('la production transmet les deux réglages, éteints quand l’hôte ne pose rien', () => {
    const received = receivedWithoutHostEnv('docker-compose.prod.yml');
    expect(received).toEqual({ LAPSED_MESSAGES_KEPT: 'false', REPORT_EVIDENCE_ENABLED: 'false' });
    expect(evidencePolicy(received)).toEqual({ keepsLapsed: false, takesReportEvidence: false });
  });

  it('le staging les allume', () => {
    expect(evidencePolicy(receivedWithoutHostEnv('docker-compose.staging.yml'))).toEqual({ keepsLapsed: true, takesReportEvidence: true });
  });
});
