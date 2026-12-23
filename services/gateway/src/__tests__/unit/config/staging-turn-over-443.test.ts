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
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { publishedTurnSecrets } from '../../helpers/published-turn-secrets';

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
    expect(edge).toContain(`exec socat -d -T 600 TCP-LISTEN:3480,fork,reuseaddr,max-children=100 TCP:$$TURN_EXTERNAL_IP:${confValue(conf, 'listening-port')}`);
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

  it('ne porte aucun secret dans le dépôt', () => {
    expect(confValue(conf, 'static-auth-secret')).toBe('__TURN_SECRET__');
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

const RESERVED_PEER_RANGES: ReadonlyArray<readonly [string, string]> = [
  ['0.0.0.0/8 (« ce réseau »)', '0.0.0.0-0.255.255.255'],
  ['10.0.0.0/8 (privé)', '10.0.0.0-10.255.255.255'],
  ['100.64.0.0/10 (CGNAT, RFC 6598)', '100.64.0.0-100.127.255.255'],
  ['127.0.0.0/8 (boucle locale)', '127.0.0.0-127.255.255.255'],
  ['169.254.0.0/16 (lien local, métadonnées cloud)', '169.254.0.0-169.254.255.255'],
  ['172.16.0.0/12 (privé, réseaux Docker)', '172.16.0.0-172.31.255.255'],
  ['192.0.0.0/24 (protocoles IETF, RFC 6890)', '192.0.0.0-192.0.0.255'],
  ['192.168.0.0/16 (privé)', '192.168.0.0-192.168.255.255'],
  ['198.18.0.0/15 (bancs de mesure, RFC 2544)', '198.18.0.0-198.19.255.255'],
  ['240.0.0.0/4 (réservé, 255.255.255.255 compris)', '240.0.0.0-255.255.255.255'],
  ['::1 (boucle locale IPv6)', '::1-::1'],
  ['fc00::/7 (adresses locales uniques)', 'fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
  ['fe80::/10 (lien local IPv6)', 'fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
];

describe.each(['turnserver.prod.conf', 'turnserver.staging.conf', 'turnserver.conf'])(
  'les plages que %s interdit au relais (#24258)',
  (file) => {
    const denied = fs
      .readFileSync(path.join(INFRA, 'config', file), 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('denied-peer-ip='));

    it.each(RESERVED_PEER_RANGES)('refuse %s', (_nom, range) => {
      expect(denied).toContain(`denied-peer-ip=${range}`);
    });
  },
);

function entrypointScript(block: string): string {
  const lines = block.split('\n');
  const start = lines.indexOf('      - |');
  if (start === -1) throw new Error('script de démarrage introuvable');
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.trim() !== '' && !line.startsWith('        '));
  return (end === -1 ? rest : rest.slice(0, end)).map((line) => line.slice(8)).join('\n').replace(/\$\$/g, '$');
}

const TEMPLATE = fs.readFileSync(path.join(COMPOSE_DIR, '.env.staging.template'), 'utf8');
const templateValue = (name: string): string => {
  const line = TEMPLATE.split('\n').find((l) => l.startsWith(`${name}=`));
  if (line === undefined) throw new Error(`${name} absent de .env.staging.template`);
  return line.slice(name.length + 1);
};

/**
 * Le script de démarrage de coturn-staging, JOUÉ par /bin/sh : `turnserver`
 * est remplacé par un témoin qui dit qu'il a été lancé, et les deux chemins
 * du conteneur par un dossier temporaire. Le secret du gabarit (#24188,
 * seconde relecture) fait 35 caractères : seul un refus du MARQUEUR l'arrête.
 */
function startCoturn(env: { TURN_SECRET?: string; TURN_EXTERNAL_IP?: string }): { started: boolean; stderr: string; rendered: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coturn-staging-'));
  try {
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'turnserver'), '#!/bin/sh\necho STARTED\n', { mode: 0o755 });
    const rendered = path.join(dir, 'turnserver.conf');
    const script = entrypointScript(serviceBlock('docker-compose.staging.yml', 'coturn-staging'))
      .replace('/etc/turnserver.template.conf', path.join(INFRA, 'config', 'turnserver.staging.conf'))
      .split('/tmp/turnserver.conf')
      .join(rendered);
    const run = spawnSync('/bin/sh', ['-c', script], {
      env: { PATH: `${bin}:/usr/bin:/bin`, ...env },
      encoding: 'utf8',
    });
    return {
      started: run.status === 0 && run.stdout.includes('STARTED'),
      stderr: run.stderr,
      rendered: fs.existsSync(rendered) ? fs.readFileSync(rendered, 'utf8') : '',
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('coturn-staging refuse de démarrer sur un secret publié ou faible (#24188)', () => {
  const ip = '203.0.113.7';
  const strong = '0123456789abcdef'.repeat(4);

  it('refuse chaque valeur de TURN_SECRET que le dépôt publie (dérivées des fichiers suivis par git)', () => {
    const published = publishedTurnSecrets();
    expect(published.map((entry) => entry.file)).toEqual(
      expect.arrayContaining(['infrastructure/docker/compose/.env.staging.template', 'services/gateway/.env.example']),
    );
    const started = published.filter((entry) => startCoturn({ TURN_SECRET: entry.value, TURN_EXTERNAL_IP: ip }).started);
    expect(started.map((entry) => `${entry.file}:${entry.line}`)).toEqual([]);
  });

  it.each([
    ['le marqueur du gabarit .env.staging.template', templateValue('TURN_SECRET')],
    ['la phrase de services/gateway/.env.example', 'your-turn-secret-key-here-change-in-production'],
    ['un marqueur CHANGEME collé', `CHANGEME${'0'.repeat(56)}`],
    ['le défaut public du code', 'meeshy-turn-secret-CHANGE-IN-PRODUCTION'],
    ['32 caractères hexadécimaux', 'ab'.repeat(16)],
    ['63 caractères hexadécimaux', 'a'.repeat(63)],
    ['65 caractères hexadécimaux', 'a'.repeat(65)],
    ['64 hexadécimaux en majuscules', 'AB'.repeat(32)],
    ['64 espaces', ' '.repeat(64)],
    ['une esperluette, que sed réécrirait', `${'ab'.repeat(31)}a&`],
    ['un secret vide', ''],
  ])('%s', (_cas, secret) => {
    const run = startCoturn({ TURN_SECRET: secret, TURN_EXTERNAL_IP: ip });
    expect(run.started).toBe(false);
    expect(run.stderr).toContain('[FATAL] TURN_SECRET');
    expect(run.rendered).toBe('');
  });

  it.each([
    ['absente', undefined],
    ['vide', ''],
    ['0.0.0.0', '0.0.0.0'],
    ['IPv6', '2001:db8::1'],
    ['un nom', 'turn.staging.meeshy.me'],
    ['trois octets', '203.0.113'],
    ['cinq octets', '203.0.113.7.1'],
    ['un point final', '203.0.113.7.'],
    ['un octet vide', '203..113.7'],
    ['un octet au-delà de 255', '203.0.113.256'],
    ['un octet démesuré', '203.0.113.99999999999999999999'],
    ['une injection sed', '203.0.113.7|g;s|a'],
  ])('refuse une adresse publique %s', (_cas, address) => {
    const run = startCoturn({ TURN_SECRET: strong, ...(address === undefined ? {} : { TURN_EXTERNAL_IP: address }) });
    expect(run.started).toBe(false);
    expect(run.stderr).toContain('[FATAL] TURN_EXTERNAL_IP');
    expect(run.rendered).toBe('');
  });

  it('témoin positif : démarre avec la sortie de openssl rand -hex 32, substituée dans la configuration', () => {
    const run = startCoturn({ TURN_SECRET: strong, TURN_EXTERNAL_IP: ip });
    expect(run.stderr).toBe('');
    expect(run.started).toBe(true);
    expect(confValue(run.rendered, 'static-auth-secret')).toBe(strong);
    expect(confValue(run.rendered, 'listening-ip')).toBe(ip);
    expect(confValue(run.rendered, 'relay-ip')).toBe(ip);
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

  it('la production ne déclare le relais 443 que VIDE tant que le porteur n’a pas donné son feu vert (#11910)', () => {
    const prod = serviceBlock('docker-compose.prod.yml', 'gateway');
    expect(prod).toContain('- TURN_TLS_SERVERS=${TURN_TLS_SERVERS:-}');
  });
});
