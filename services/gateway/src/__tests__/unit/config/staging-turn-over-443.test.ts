/**
 * LE STAGING A SON RELAIS TURN, ET IL RÉPOND SUR 443 (#11278, #24188).
 *
 * Un pare-feu d'entreprise ou d'hôtel qui ne laisse sortir que le web coupe
 * 3478 et 5349 : sans relais TLS sur 443, l'appel ne s'établit pas. Le staging
 * n'avait aucun coturn (`TURN_SERVERS` vide). Ce témoin garde ce qui le rend
 * possible SANS toucher à la production qui partage l'hôte (#9232) : aucun
 * port de la production réutilisé, aucun certificat de la production monté,
 * aucun secret dans le dépôt, et un routeur TCP qui ne capte que SON nom.
 *
 * Il tourne en réseau HÔTE (#24188) : en bridge, un appel relayé des deux
 * côtés échouait (coturn ramenait l'adresse publique du pair à son adresse de
 * conteneur, refusée par denied-peer-ip : 403 sur CreatePermission). Le
 * témoin garde donc les PORTS qu'il ouvre sur l'hôte, lus dans sa
 * configuration, et l'adresse à laquelle il se lie.
 *
 * Ce que ce témoin NE garde PAS : la DESTINATION des relais. Un relais de
 * staging peut viser l'adresse publique de l'hôte sur n'importe quel port
 * (coturn de production, ses relais 49152-65535), et ces paquets passent par
 * lo, hors d'ufw. Cette protection vit dans deux règles OUTPUT du pare-feu de
 * l'hôte, HORS du dépôt (#24188, infrastructure/turn-staging.md § pare-feu) :
 * elle se vérifie sur l'hôte, par la sonde en mode `fuite`, jamais ici.
 *
 * @jest-environment node
 */
import fs from 'fs';
import path from 'path';

const INFRA = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'infrastructure');
const COMPOSE_DIR = path.join(INFRA, 'docker', 'compose');

function serviceBlock(compose: string, serviceName: string): string {
  const lines = fs.readFileSync(path.join(COMPOSE_DIR, compose), 'utf8').split('\n');
  const startIdx = lines.findIndex((line) => line === `  ${serviceName}:`);
  if (startIdx === -1) throw new Error(`service "${serviceName}" introuvable dans ${compose}`);
  const rest = lines.slice(startIdx + 1);
  const endIdx = rest.findIndex((line) => /^ {2}\S/.test(line) || /^\S/.test(line));
  return (endIdx === -1 ? rest : rest.slice(0, endIdx)).filter((line) => !line.trim().startsWith('#')).join('\n');
}

type PortRange = { readonly from: number; readonly to: number; readonly protocol: string };

function confValue(conf: string, key: string): string | undefined {
  return new RegExp(`^${key}=(.*)$`, 'm').exec(conf)?.[1]?.trim();
}

const PRODUCTION_COTURN_HOST_PORTS: readonly PortRange[] = [
  { from: 3478, to: 3479, protocol: 'udp' },
  { from: 3478, to: 3479, protocol: 'tcp' },
  { from: 5349, to: 5350, protocol: 'tcp' },
  { from: 5349, to: 5350, protocol: 'udp' },
  { from: 49152, to: 65535, protocol: 'udp' },
];

function hostPortsOpenedBy(conf: string): readonly PortRange[] {
  const listening = Number(confValue(conf, 'listening-port'));
  const alternate = /^no-rfc5780$/m.test(conf) ? [] : [listening + 1];
  const tls = /^no-tls$/m.test(conf) ? [] : [Number(confValue(conf, 'tls-listening-port') ?? 5349)];
  const signalling = [listening, ...alternate, ...tls];
  return [
    ...signalling.flatMap((port) => [
      { from: port, to: port, protocol: 'udp' },
      { from: port, to: port, protocol: 'tcp' },
    ]),
    { from: Number(confValue(conf, 'min-port')), to: Number(confValue(conf, 'max-port')), protocol: 'udp' },
  ];
}

const overlaps = (a: PortRange, b: PortRange): boolean => a.protocol === b.protocol && a.from <= b.to && b.from <= a.to;

describe('le relais TURN de staging (#11278, #24188)', () => {
  const coturn = serviceBlock('docker-compose.staging.yml', 'coturn-staging');
  const edge = serviceBlock('docker-compose.staging.yml', 'turn-tls-staging');
  const conf = fs.readFileSync(path.join(INFRA, 'config', 'turnserver.staging.conf'), 'utf8');

  it('tourne en réseau hôte, lié à la seule adresse publique, sans aucun port de la production', () => {
    expect(coturn).toMatch(/^ {4}network_mode: host$/m);
    expect(coturn).not.toMatch(/^ {4}ports:/m);
    expect(confValue(conf, 'listening-ip')).toBe('__TURN_EXTERNAL_IP__');
    expect(confValue(conf, 'relay-ip')).toBe('__TURN_EXTERNAL_IP__');
    const opened = hostPortsOpenedBy(conf);
    expect(opened.filter((own) => PRODUCTION_COTURN_HOST_PORTS.some((prod) => overlaps(own, prod)))).toEqual([]);
  });

  it('n’ouvre ni TLS, ni DTLS, ni port alternatif, ni console, ni relais TCP', () => {
    expect(conf).toMatch(/^no-tcp-relay$/m);
    expect(conf).toMatch(/^no-tls$/m);
    expect(conf).toMatch(/^no-dtls$/m);
    expect(conf).toMatch(/^no-rfc5780$/m);
    expect(conf).toMatch(/^no-cli$/m);
  });

  it('route le 443 par un routeur TCP qui ne capte que turn.staging, TLS terminé par Traefik, vers le TURN en clair', () => {
    expect(edge).toContain('- "traefik.enable=true"');
    expect(edge).toContain('- "traefik.docker.network=meeshy-staging-edge"');
    expect(edge).toContain('traefik.tcp.routers.turn-staging.rule=HostSNI(`turn.staging.${DOMAIN:-meeshy.me}`)');
    expect(edge).toContain('traefik.tcp.routers.turn-staging.entrypoints=websecure');
    expect(edge).toContain('traefik.tcp.routers.turn-staging.tls.certresolver=letsencrypt');
    expect(edge).not.toMatch(/tls\.passthrough=true/);
    expect(edge).not.toMatch(/HostSNI\(`\*`\)/);
    expect(edge).toContain(`exec socat -d TCP-LISTEN:3480,fork,reuseaddr,max-children=100 TCP:$$TURN_EXTERNAL_IP:${confValue(conf, 'listening-port')}`);
    expect(edge).toMatch(/if \[ -z "\$\$TURN_EXTERNAL_IP" \]; then\n\s+echo "\[FATAL\][^\n]*\n\s+exit 1/);
    expect(edge).toContain('- TURN_EXTERNAL_IP=${TURN_EXTERNAL_IP:-}');
    expect(edge).toContain('- meeshy-staging-edge');
    expect(coturn).not.toMatch(/traefik\./);
  });

  it('ne lit aucun certificat ni aucune clé : rien de la production ne lui est monté', () => {
    expect(coturn).not.toMatch(/dumped_certs|traefik_certs|\/letsencrypt|\.key\b|\.crt\b|\.pem\b/);
    expect(edge).not.toMatch(/volumes:/);
    expect(confValue(conf, 'cert')).toBeUndefined();
    expect(confValue(conf, 'pkey')).toBeUndefined();
  });

  it('refuse de démarrer sans secret fort ni adresse publique, et ne porte aucun secret dans le dépôt', () => {
    expect(confValue(conf, 'static-auth-secret')).toBe('__TURN_SECRET__');
    expect(coturn).toMatch(/if \[ -z "\$\$TURN_SECRET" \][^\n]*meeshy-turn-secret-CHANGE-IN-PRODUCTION[^\n]*\n\s+echo "\[FATAL\][^\n]*\n\s+exit 1/);
    expect(coturn).toMatch(/if \[ -z "\$\$TURN_EXTERNAL_IP" \]; then\n\s+echo "\[FATAL\][^\n]*\n\s+exit 1/);
    expect(coturn).toContain('- TURN_SECRET=${TURN_SECRET}');
  });

  it('garde les refus de pairs de la production (aucun relais vers un réseau interne)', () => {
    const prod = fs.readFileSync(path.join(INFRA, 'config', 'turnserver.prod.conf'), 'utf8');
    const denied = (source: string) => source.split('\n').filter((line) => line.startsWith('denied-peer-ip='));
    expect(denied(conf)).toEqual(denied(prod));
    expect(conf).toMatch(/^no-loopback-peers$/m);
    expect(conf).toMatch(/^use-auth-secret$/m);
  });
});

describe('la passerelle de staging annonce ce relais (#11278, #24188)', () => {
  const gateway = serviceBlock('docker-compose.staging.yml', 'gateway-staging');
  const conf = fs.readFileSync(path.join(INFRA, 'config', 'turnserver.staging.conf'), 'utf8');

  it('annonce le TURN en clair sur le port où coturn-staging écoute', () => {
    expect(gateway).toContain(`- TURN_SERVERS=\${TURN_SERVERS:-turn.staging.\${DOMAIN:-meeshy.me}:${confValue(conf, 'listening-port')}}`);
  });

  it('annonce le TLS sur 443 et n’annonce pas un 5349 que le staging n’ouvre pas', () => {
    expect(gateway).toContain('- TURN_TLS_SERVERS=${TURN_TLS_SERVERS:-turn.staging.${DOMAIN:-meeshy.me}:443}');
    expect(gateway).toContain('- TURN_TLS_PORT=${TURN_TLS_PORT:-0}');
  });

  it('la production n’annonce aucun relais 443 tant que le porteur n’a pas donné son feu vert', () => {
    expect(serviceBlock('docker-compose.prod.yml', 'gateway')).not.toContain('TURN_TLS_SERVERS');
  });
});
