/**
 * LA PRODUCTION SAIT SERVIR UN RELAIS TURN SUR 443, ET NE LE FAIT QUE SUR ORDRE (#11910, #19792).
 *
 * Derrière un réseau qui n'ouvre que le 443, un appel de production n'a aucun
 * chemin : 3478 et 5349 sont coupés. Le code sait servir `turns:<hôte>:443`
 * (`TURN_TLS_SERVERS`), le staging l'active (#11278). Ce témoin garde ce qui
 * rend l'activation de PRODUCTION possible sans la déclencher : la variable est
 * déclarée vide, le routeur 443 vit derrière un profil Compose, et le gabarit
 * `.env` documente l'ordre des gestes et le retour arrière.
 *
 * L'activation elle-même est un changement d'infrastructure de production :
 * elle attend le feu vert du porteur (#19792).
 *
 * @jest-environment node
 */
import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { TURNCredentialService } from '../../../services/TURNCredentialService';

const INFRA = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'infrastructure');
const COMPOSE = fs.readFileSync(path.join(INFRA, 'docker', 'compose', 'docker-compose.prod.yml'), 'utf8');
const ENV_TEMPLATE = fs.readFileSync(path.join(INFRA, 'envs', '.env.example'), 'utf8');
const COTURN_CONF = fs.readFileSync(path.join(INFRA, 'config', 'turnserver.prod.conf'), 'utf8');

function confValue(key: string): string | undefined {
  const line = COTURN_CONF.split('\n').find((entry) => entry.startsWith(`${key}=`));
  return line?.slice(key.length + 1).trim();
}

function serviceBlock(name: string): string {
  const lines = COMPOSE.split('\n');
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start === -1) throw new Error(`service "${name}" introuvable`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^ {2}\S/.test(line) || /^\S/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).filter((line) => !line.trim().startsWith('#')).join('\n');
}

describe('la passerelle de production déclare TURN_TLS_SERVERS, vide par défaut', () => {
  const gateway = serviceBlock('gateway');

  it('pose la variable sans guillemets, avec un défaut VIDE (rien ne change tant que le porteur n’a pas parlé)', () => {
    expect(gateway).toContain('- TURN_TLS_SERVERS=${TURN_TLS_SERVERS:-}');
    expect(gateway).not.toMatch(/TURN_TLS_SERVERS="/);
  });

  it('garde le TURN en clair et le TLS 5349 tels qu’ils étaient', () => {
    expect(gateway).toContain('- TURN_SERVERS=${TURN_SERVERS:-meeshy.me:3478}');
    expect(gateway).not.toContain('TURN_TLS_PORT=');
  });
});

describe('l’écoute 443 de production : un routeur TCP SNI derrière un profil', () => {
  const relay = serviceBlock('turn-tls');

  it('ne démarre que sur demande : profil turn-443, jamais au `up` ordinaire', () => {
    expect(relay).toMatch(/profiles:\s*\n\s*- turn-443/);
  });

  it('ne capte que le nom turn.<domaine> et termine le TLS sur websecure', () => {
    expect(relay).toContain('traefik.tcp.routers.turn-tls.rule=HostSNI(`turn.${DOMAIN:-meeshy.me}`)');
    expect(relay).toContain('traefik.tcp.routers.turn-tls.entrypoints=websecure');
    expect(relay).toContain('traefik.tcp.routers.turn-tls.tls=true');
    expect(relay).toContain('traefik.tcp.routers.turn-tls.tls.certresolver=letsencrypt');
    expect(relay).not.toMatch(/HostSNI\(`\*`\)/);
  });

  it('relaie du TURN en clair vers le 3478 du coturn de production, borné en connexions et en silence', () => {
    expect(relay).toContain(`exec socat -d -T 600 TCP-LISTEN:3478,fork,reuseaddr,max-children=100 TCP:$$TURN_EXTERNAL_IP:${confValue('listening-port')}`);
    expect(relay).toContain('traefik.tcp.services.turn-tls.loadbalancer.server.port=3478');
  });

  it('joint coturn par l’adresse PUBLIQUE de l’hôte : sans relay-ip, coturn relaie depuis l’adresse où le client l’a joint', () => {
    expect(confValue('relay-ip')).toBeUndefined();
    expect(confValue('external-ip')).toBeUndefined();
    expect(relay).not.toContain('host.docker.internal');
    expect(relay).not.toContain('host-gateway');
    expect(relay).toContain('- TURN_EXTERNAL_IP=${TURN_EXTERNAL_IP:-}');
  });

  it('refuse de démarrer sans TURN_EXTERNAL_IP plutôt que de servir un relais injoignable', () => {
    expect(relay).toMatch(/if \[ -z "\$\$TURN_EXTERNAL_IP" \]; then\n\s+echo "\[FATAL\][^\n]*\n\s+exit 1/);
  });

  it('n’ouvre aucun port sur l’hôte (le 443 reste celui de Traefik) et n’emprunte pas le réseau hôte', () => {
    expect(relay).not.toMatch(/^\s*ports:/m);
    expect(relay).not.toContain('network_mode');
  });
});

describe('le gabarit .env de production documente l’activation', () => {
  it('déclare TURN_TLS_SERVERS vide, avec le profil, le DNS, le pare-feu et le retour arrière', () => {
    expect(ENV_TEMPLATE).toMatch(/^TURN_TLS_SERVERS=$/m);
    expect(ENV_TEMPLATE).toMatch(/^TURN_EXTERNAL_IP=$/m);
    expect(ENV_TEMPLATE).toContain('turn-443');
    expect(ENV_TEMPLATE).toContain('#19792');
    expect(ENV_TEMPLATE).toMatch(/retour arri[eè]re/i);
  });
});

describe('la liste servie (#11910)', () => {
  const KEYS = ['TURN_SERVERS', 'TURN_TLS_PORT', 'TURN_TLS_SERVERS', 'TURN_SECRET', 'NODE_ENV'] as const;
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  afterEach(() => {
    KEYS.forEach((key) => {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    });
  });

  const urlsWith = (tlsServers: string): string[] => {
    KEYS.forEach((key) => delete process.env[key]);
    process.env.NODE_ENV = 'test';
    process.env.TURN_SERVERS = 'meeshy.me:3478';
    process.env.TURN_TLS_SERVERS = tlsServers;
    return new TURNCredentialService().generateCredentials('u1').flatMap((server) => [server.urls].flat());
  };

  it('contient turns:turn.meeshy.me:443 quand la variable est posée', () => {
    expect(urlsWith('turn.meeshy.me:443')).toContain('turns:turn.meeshy.me:443?transport=tcp');
  });

  it('reste inchangée quand la variable est vide : aucun turns: sur 443', () => {
    const urls = urlsWith('');
    expect(urls.filter((url) => url.includes(':443'))).toEqual([]);
    expect(urls).toEqual(expect.arrayContaining(['turn:meeshy.me:3478', 'turn:meeshy.me:3478?transport=tcp', 'turns:meeshy.me:5349?transport=tcp']));
  });
});
