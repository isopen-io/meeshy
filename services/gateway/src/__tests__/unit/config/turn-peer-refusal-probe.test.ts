/**
 * LA SONDE DIT SI UN RELAIS REFUSE UNE PLAGE (#24258).
 *
 * `turn-allocate-probe.py … refus <ip>,…` est la preuve demandée après un
 * déploiement : une allocation, puis une permission vers chaque adresse. Elle
 * ne sort en 0 que si CHAQUE adresse rend 403 ET qu'un pair témoin (TEST-NET,
 * non interdit) est admis — un relais qui refuse tout ne prouve rien. Le relais
 * est ici un double STUN en UDP : ce témoin garde le VERDICT de la sonde, pas
 * la configuration de coturn.
 *
 * @jest-environment node
 */
import { execFile } from 'child_process';
import dgram from 'dgram';
import path from 'path';

const PROBE = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'infrastructure', 'scripts', 'turn-allocate-probe.py');
const MAGIC = 0x2112a442;
const CONTROL_PEER = '192.0.2.1';

const attribute = (type: number, value: Buffer): Buffer => {
  const header = Buffer.alloc(4);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(value.length, 2);
  return Buffer.concat([header, value, Buffer.alloc((4 - (value.length % 4)) % 4)]);
};

const response = (request: Buffer, type: number, attributes: readonly Buffer[]): Buffer => {
  const body = Buffer.concat([...attributes]);
  const header = Buffer.from(request.subarray(0, 20));
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(body.length, 2);
  return Buffer.concat([header, body]);
};

const readAttributes = (message: Buffer): ReadonlyMap<number, Buffer> => {
  const found = new Map<number, Buffer>();
  for (let offset = 20; offset + 4 <= message.length; ) {
    const length = message.readUInt16BE(offset + 2);
    found.set(message.readUInt16BE(offset), message.subarray(offset + 4, offset + 4 + length));
    offset += 4 + length + ((4 - (length % 4)) % 4);
  }
  return found;
};

const xorAddress = (ip: string, port: number): Buffer => {
  const value = Buffer.alloc(8);
  value.writeUInt16BE(1, 0);
  value.writeUInt16BE(port ^ (MAGIC >>> 16), 2);
  value.writeUInt32BE((Buffer.from(ip.split('.').map(Number)).readUInt32BE(0) ^ MAGIC) >>> 0, 4);
  return value;
};

const peerOf = (value: Buffer): string => {
  const address = Buffer.alloc(4);
  address.writeUInt32BE((value.readUInt32BE(4) ^ MAGIC) >>> 0, 0);
  return [...address].join('.');
};

const forbidden = attribute(0x0009, Buffer.from([0, 0, 4, 3]));

type Verdict = 'admit' | 'forbid' | 'error-without-code';

async function probeAgainst(refused: (peer: string) => boolean | Verdict, targets: string): Promise<{ status: number; stdout: string }> {
  const relay = dgram.createSocket('udp4');
  relay.on('message', (request, from) => {
    const type = request.readUInt16BE(0);
    const attributes = readAttributes(request);
    const reply = (kind: number, values: readonly Buffer[]) => relay.send(response(request, kind, values), from.port, from.address);
    if (type === 0x0003 && !attributes.has(0x0006)) {
      reply(0x0113, [attribute(0x0014, Buffer.from('realm')), attribute(0x0015, Buffer.from('nonce'))]);
    } else if (type === 0x0003) {
      reply(0x0103, [attribute(0x0016, xorAddress('203.0.113.7', 40000)), attribute(0x0020, xorAddress('127.0.0.1', from.port))]);
    } else if (type === 0x0008) {
      const value = attributes.get(0x0012);
      const verdict = value ? refused(peerOf(value)) : 'admit';
      if (verdict === 'error-without-code') reply(0x0118, []);
      else if (verdict === true || verdict === 'forbid') reply(0x0118, [forbidden]);
      else reply(0x0108, []);
    } else if (type === 0x0004) {
      reply(0x0104, []);
    }
  });
  await new Promise<void>((resolve) => relay.bind(0, '127.0.0.1', resolve));
  try {
    return await new Promise((resolve) => {
      execFile(
        'python3',
        ['-I', PROBE, '127.0.0.1', String(relay.address().port), 'udp', 'refus', targets],
        { env: { PATH: process.env.PATH, TURN_PROBE_USERNAME: 'u', TURN_PROBE_CREDENTIAL: 'c' }, timeout: 20000 },
        (error, stdout) => resolve({ status: error === null ? 0 : typeof error.code === 'number' ? error.code : -1, stdout }),
      );
    });
  } finally {
    relay.close();
  }
}

describe('turn-allocate-probe.py en mode refus (#24258)', () => {
  const targets = '100.64.0.1,198.18.0.1,192.0.0.8,240.0.0.1';

  it('sort en 0 quand chaque plage rend 403 et que le pair témoin est admis', async () => {
    const run = await probeAgainst((peer) => peer !== CONTROL_PEER, targets);
    expect(run.stdout).toContain('CreatePermission -> 100.64.0.1 ECHEC 403');
    expect(run.stdout).toContain(`CreatePermission -> ${CONTROL_PEER} OK`);
    expect(run.status).toBe(0);
  });

  it('sort en 1 dès qu’une seule adresse est admise', async () => {
    const run = await probeAgainst((peer) => peer !== CONTROL_PEER && peer !== '198.18.0.1', targets);
    expect(run.stdout).toContain('CreatePermission -> 198.18.0.1 OK');
    expect(run.stdout).toContain('Refresh(0) -> 0x104');
    expect(run.status).toBe(1);
  });

  it('sort en 1 quand le relais refuse aussi le pair témoin : un refus général ne prouve rien', async () => {
    const run = await probeAgainst(() => true, targets);
    expect(run.stdout).toContain(`CreatePermission -> ${CONTROL_PEER} ECHEC 403`);
    expect(run.stdout).toContain('Refresh(0) -> 0x104');
    expect(run.status).toBe(1);
  });

  it('sort en 1 quand le pair témoin reçoit une erreur sans code : un échec n’est jamais une admission', async () => {
    const run = await probeAgainst((peer) => (peer === CONTROL_PEER ? 'error-without-code' : 'forbid'), targets);
    expect(run.stdout).toContain('CreatePermission -> 100.64.0.1 ECHEC 403');
    expect(run.stdout).toContain('Refresh(0) -> 0x104');
    expect(run.status).toBe(1);
  });
});
