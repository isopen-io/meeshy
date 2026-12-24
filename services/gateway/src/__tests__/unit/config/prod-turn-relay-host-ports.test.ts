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

  const rule = (chain: string, match: string): RegExp =>
    new RegExp(`^-A ${chain} -p udp --sport ${range} ${match} -m comment --comment \\S+ -j DROP$`, 'm');

  it.each([
    ['IPv4', 'ufw-before-output', '157\\.230\\.15\\.51'],
    ['IPv6', 'ufw6-before-output', '<IPv6 publique de l’hôte>'],
  ])('documente la règle UDP %s qui coupe la plage de relais vers tout autre port de l’hôte', (_famille, chain, host) => {
    expect(RUNBOOK).toMatch(rule(chain, `-d ${host} ! --dport ${range}`));
  });

  it('la règle ne filtre aucune adresse SOURCE : un relais lié à une adresse privée de l’hôte est coupé aussi', () => {
    const rules = RUNBOOK.split('\n').filter((line) => line.startsWith('-A ') && line.includes('meeshy-26141-relais-prod'));
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.filter((line) => / -s /.test(line))).toEqual([]);
  });

  it.each([
    ['de production', range],
    ['de staging', '40000:40099'],
  ])('documente la règle qui coupe un relais %s vers un port PUBLIÉ par Docker (DNAT avant le filtre)', (_env, ports) => {
    expect(RUNBOOK).toMatch(
      new RegExp(
        `^-A ufw-before-output -p udp --sport ${ports} -m conntrack --ctstate DNAT --ctorigdst 157\\.230\\.15\\.51 ! --ctorigdstport ${ports} -m comment --comment \\S+ -j DROP$`,
        'm',
      ),
    );
  });

  const productionSection = (): string => RUNBOOK.split(/^## /m).find((part) => part.startsWith('Production : fermer')) ?? '';

  it('réserve au noyau la plage de relais AVANT la règle UDP : une socket éphémère de l’hôte (sonde de santé du staging) n’y tombe plus', () => {
    const section = productionSection();
    const reservation = `net.ipv4.ip_local_reserved_ports = 40000-40099,${range.replace(':', '-')}`;
    expect(section).toContain(reservation);
    expect(section).toContain('turnutils_stunclient -p 3480');
    expect(section.indexOf(reservation)).toBeLessThan(section.indexOf('iptables -I ufw-before-output'));
  });

  it('ajoute la seule ligne no-tcp-relay à la configuration de l’hôte, sans la remplacer par le gabarit', () => {
    const step = productionSection().split('\n').find((line) => line.startsWith('3. ')) ?? '';
    const block = productionSection().slice(productionSection().indexOf(step), productionSection().indexOf('\n4. '));
    expect(block).not.toMatch(/`cp`|cp du gabarit/);
    expect(block).toContain("grep -qx no-tcp-relay /opt/meeshy/production/config/turnserver.conf || echo no-tcp-relay >> /opt/meeshy/production/config/turnserver.conf");
  });

  it('retire la réservation en dernier au retour arrière, en gardant celle du staging', () => {
    const rollback = productionSection().split(/^### Retour arrière$/m)[1] ?? '';
    expect(rollback).toMatch(/ip_local_reserved_ports=40000-40099/);
    expect(rollback.indexOf('ip_local_reserved_ports')).toBeGreaterThan(rollback.indexOf('iptables -D ufw-before-output'));
  });

  it('annonce que la production attend le feu vert du porteur, avec sauvegarde et retour arrière', () => {
    const section = productionSection();
    expect(section).toContain('feu vert du porteur');
    expect(section).toContain('Sauvegarder');
    expect(section).toContain('Retour arrière');
  });
});
