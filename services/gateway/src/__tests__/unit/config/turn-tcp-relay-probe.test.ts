/**
 * LA SONDE DIT SI UN RELAIS OUVRE LE TCP VERS UN PAIR (#26141).
 *
 * `turn-allocate-probe.py … tcp-relais <ip:port>` demande une allocation TCP
 * (RFC 6062). Elle ne sort en 0 que si le relais la refuse par 442 (transport
 * non supporté) APRÈS avoir admis une allocation UDP des mêmes identifiants :
 * un refus d'identifiants ne prouve rien. Le relais est ici un double STUN en
 * TCP : ce témoin garde le VERDICT de la sonde, pas la configuration de coturn.
 *
 * @jest-environment node
 */
import { execFile } from 'child_process';
import net from 'net';
import path from 'path';

const PROBE = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'infrastructure', 'scripts', 'turn-allocate-probe.py');

const attribute = (type: number, value: Buffer): Buffer => {
  const header = Buffer.alloc(4);
  header.writeUInt16BE(type, 0);
  header.writeUInt16BE(value.length, 2);
  return Buffer.concat([header, value, Buffer.alloc((4 - (value.length % 4)) % 4)]);
};

const reply = (request: Buffer, type: number, attributes: readonly Buffer[]): Buffer => {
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

const address = attribute(0x0016, Buffer.from([0, 1, 0, 0, 0, 0, 0, 0]));
const mapped = attribute(0x0020, Buffer.from([0, 1, 0, 0, 0, 0, 0, 0]));
const errorCode = (value: number): Buffer => attribute(0x0009, Buffer.from([0, 0, Math.floor(value / 100), value % 100]));

type Relay = { readonly tcpAllocation: number | 'admit'; readonly udpAllocation?: number };

async function probeAgainst(relay: Relay): Promise<{ status: number; stdout: string; connects: number }> {
  let connects = 0;
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 20 && pending.length >= 20 + pending.readUInt16BE(2)) {
        const request = pending.subarray(0, 20 + pending.readUInt16BE(2));
        pending = pending.subarray(request.length);
        const type = request.readUInt16BE(0);
        const attributes = readAttributes(request);
        const send = (kind: number, values: readonly Buffer[]) => socket.write(reply(request, kind, values));
        const wantsTcp = attributes.get(0x0019)?.[0] === 6;
        if (type === 0x0003 && !attributes.has(0x0006)) {
          send(0x0113, [errorCode(401), attribute(0x0014, Buffer.from('realm')), attribute(0x0015, Buffer.from('nonce'))]);
        } else if (type === 0x0003) {
          const refusal = wantsTcp ? relay.tcpAllocation : relay.udpAllocation;
          if (typeof refusal === 'number') send(0x0113, [errorCode(refusal)]);
          else send(0x0103, [address, mapped]);
        } else if (type === 0x000a) {
          connects += 1;
          send(0x010a, []);
        } else if (type === 0x0004) {
          send(0x0104, []);
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  try {
    return await new Promise((resolve) => {
      execFile(
        'python3',
        ['-I', PROBE, '127.0.0.1', String(port), 'tcp', 'tcp-relais', '203.0.113.10:39990'],
        { env: { PATH: process.env.PATH, TURN_PROBE_USERNAME: 'u', TURN_PROBE_CREDENTIAL: 'c' }, timeout: 20000 },
        (error, stdout) =>
          resolve({ status: error === null ? 0 : typeof error.code === 'number' ? error.code : -1, stdout, connects }),
      );
    });
  } finally {
    server.close();
  }
}

describe('turn-allocate-probe.py en mode tcp-relais (#26141)', () => {
  it('sort en 0 quand le relais admet l’UDP et refuse le TCP par 442', async () => {
    const run = await probeAgainst({ tcpAllocation: 442 });
    expect(run.stdout).toContain('Allocate TCP refuse 442');
    expect(run.connects).toBe(0);
    expect(run.status).toBe(0);
  });

  it('sort en 1 quand le relais admet l’allocation TCP, et dit s’il joint le pair', async () => {
    const run = await probeAgainst({ tcpAllocation: 'admit' });
    expect(run.stdout).toContain('Allocate TCP ADMIS');
    expect(run.stdout).toContain('JOINT');
    expect(run.connects).toBe(1);
    expect(run.status).toBe(1);
  });

  it('sort en 1 sur un refus qui n’est pas celui du transport (quota, droits)', async () => {
    const run = await probeAgainst({ tcpAllocation: 486 });
    expect(run.stdout).toContain('Allocate TCP refuse 486');
    expect(run.status).toBe(1);
  });

  it('sort en 1 quand les identifiants sont refusés aussi en UDP : rien n’est prouvé', async () => {
    const run = await probeAgainst({ tcpAllocation: 442, udpAllocation: 401 });
    expect(run.stdout).not.toContain('Allocate TCP refuse');
    expect(run.status).toBe(1);
  });
});
