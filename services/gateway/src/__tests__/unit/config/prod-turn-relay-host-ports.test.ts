/**
 * UN RELAIS TURN DE PRODUCTION NE JOINT PAS LES AUTRES PORTS DE L'HÔTE (#26141).
 *
 * `denied-peer-ip` ne peut pas refuser l'adresse publique de l'hôte : deux
 * clients relayés par le même coturn se joignent par elle. Il reste deux
 * portes, fermées à deux endroits : le relais TCP (RFC 6062), refusé par le
 * gabarit (`no-tcp-relay`, WebRTC ne relaie qu'en UDP) ; l'UDP, coupé par le
 * pare-feu de l'hôte, HORS du dépôt. Ce témoin garde le gabarit et la règle
 * DOCUMENTÉE, dérivée de la plage que le gabarit ouvre. Il ne prouve pas que
 * l'hôte la porte : seule la sonde le dit (infrastructure/turn-staging.md).
 *
 * @jest-environment node
 */
import fs from 'fs';
import path from 'path';

const INFRA = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'infrastructure');
const PROD = fs.readFileSync(path.join(INFRA, 'config', 'turnserver.prod.conf'), 'utf8');
const RUNBOOK = fs.readFileSync(path.join(INFRA, 'turn-staging.md'), 'utf8');

const confValue = (key: string): string => {
  const value = new RegExp(`^${key}=(.*)$`, 'm').exec(PROD)?.[1]?.trim();
  if (value === undefined) throw new Error(`${key} absent de turnserver.prod.conf`);
  return value;
};

describe('le relais TURN de production ne joint pas les autres ports de son hôte (#26141)', () => {
  const range = `${confValue('min-port')}:${confValue('max-port')}`;

  it('refuse le relais TCP (RFC 6062)', () => {
    expect(PROD).toMatch(/^no-tcp-relay$/m);
  });

  it('ne coupe aucun transport entre le client et le relais : UDP, TCP et TLS restent écoutés', () => {
    expect(PROD).not.toMatch(/^no-(udp|tcp|tls|udp-relay)$/m);
    expect(PROD).toMatch(/^listening-port=3478$/m);
    expect(PROD).toMatch(/^tls-listening-port=5349$/m);
  });

  it.each([
    ['IPv4', 'ufw-before-output', '157\\.230\\.15\\.51'],
    ['IPv6', 'ufw6-before-output', '<IPv6 publique de l’hôte>'],
  ])('documente la règle UDP %s qui coupe la plage de relais vers tout autre port de l’hôte', (_famille, chain, host) => {
    expect(RUNBOOK).toMatch(
      new RegExp(`^-A ${chain} -p udp -s ${host} --sport ${range} -d ${host} ! --dport ${range} .*-j DROP$`, 'm'),
    );
  });

  it('annonce que la production attend le feu vert du porteur, avec sauvegarde et retour arrière', () => {
    const section = RUNBOOK.split(/^## /m).find((part) => part.startsWith('Production : fermer')) ?? '';
    expect(section).toContain('feu vert du porteur');
    expect(section).toContain('Sauvegarder');
    expect(section).toContain('Retour arrière');
  });
});
