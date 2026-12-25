/**
 * Une erreur passée au journal y laisse sa cause (#26451).
 *
 * Les témoins lisent la LIGNE écrite sur la sortie, pas la valeur de
 * `redactPII` : c'est la ligne que quelqu'un lira pendant une panne.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, afterEach } from '@jest/globals';
import { enhancedLogger, redactPII } from '../../../utils/logger-enhanced';

const written = (act: () => void): string => {
  const lines: string[] = [];
  const spy = jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  }) as never);
  try {
    act();
  } finally {
    spy.mockRestore();
  }
  return lines.join('');
};

afterEach(() => jest.restoreAllMocks());

const redisDown = () => Object.assign(new Error("Stream isn't writeable"), { code: 'ECONNREFUSED' });

describe('une erreur portée par le contexte', () => {
  it.each([
    ['warn', () => enhancedLogger.warn('battement manqué', { error: redisDown() })],
    ['info', () => enhancedLogger.info('battement manqué', { error: redisDown() })],
    ['child.warn', () => enhancedLogger.child({ module: 'Census' }).warn('battement manqué', { err: redisDown() })],
    ['error, sous la forme { error }', () => enhancedLogger.error('battement manqué', { error: redisDown() })],
    ['imbriquée', () => enhancedLogger.warn('battement manqué', { attempts: [{ cause: redisDown() }] })],
  ])('%s écrit son message et son code', (_name, act) => {
    const line = written(act);
    expect(line).toContain("Stream isn't writeable");
    expect(line).toContain('ECONNREFUSED');
  });

  it("garde la chaîne des causes, jusqu'à la première", () => {
    const wrapped = new Error('éventail perdu', { cause: redisDown() });
    const line = written(() => enhancedLogger.error('envoi', wrapped));
    expect(line).toContain('éventail perdu');
    expect(line).toContain("Stream isn't writeable");
    expect(line).toContain('ECONNREFUSED');
  });

  it("masque toujours une donnée personnelle attachée à l'erreur", () => {
    const refused = Object.assign(new Error('refus'), { meta: { email: 'quelqu.un@example.test' } });
    expect(written(() => enhancedLogger.warn('refus', { error: refused }))).not.toContain('quelqu.un@example.test');
  });
});

describe('les autres objets que Object.entries vide', () => {
  it('écrit une Map et un Set', () => {
    expect(redactPII({ perLot: new Map([['reply', 2]]), kinds: new Set(['apns']) })).toEqual({
      perLot: { reply: 2 },
      kinds: ['apns'],
    });
  });

  it("masque une donnée personnelle rangée dans une Map", () => {
    const { byField } = redactPII({ byField: new Map([['email', 'quelqu.un@example.test']]) });
    expect(byField.email).not.toContain('@');
  });

  it("dit la taille d'un Buffer sans en écrire le contenu", () => {
    expect(redactPII({ frame: Buffer.from('secret') })).toEqual({ frame: '[Buffer 6 o]' });
  });

  it('laisse un objet qui sait se sérialiser le faire', () => {
    class ObjectIdLike {
      private readonly bytes = [100, 176];
      toJSON() {
        return this.bytes.length === 2 ? '64b0f0f0f0f0f0f0f0f0f0f0' : '';
      }
    }
    expect(JSON.stringify(redactPII({ id: new ObjectIdLike() }))).toBe('{"id":"64b0f0f0f0f0f0f0f0f0f0f0"}');
  });
});

describe('un objet qui se sérialise lui-même', () => {
  it('ne contourne pas le masquage', () => {
    class Account {
      toJSON() {
        return { email: 'quelqu.un@example.test' };
      }
    }
    expect(JSON.stringify(redactPII({ account: new Account() }))).not.toContain('quelqu.un@example.test');
  });
});

describe('un objet qui se référence lui-même', () => {
  it("n'emporte pas l'appelant", () => {
    const socket: Record<string, unknown> = { id: 's1' };
    socket.self = socket;
    expect(redactPII({ socket })).toEqual({ socket: { id: 's1', self: '[circulaire]' } });
  });

  it('écrit deux fois un objet cité deux fois sans cycle', () => {
    const shared = { id: 'm1' };
    expect(redactPII({ first: shared, second: shared })).toEqual({ first: { id: 'm1' }, second: { id: 'm1' } });
  });

  it('ne lit pas mille fois des objets qui se citent tous entre eux', () => {
    const reads = { count: 0 };
    const nodes = Array.from({ length: 9 }, () => ({}));
    nodes.forEach((node, index) => nodes.forEach((other, peer) => {
      if (peer !== index) Object.defineProperty(node, `n${peer}`, { enumerable: true, get: () => { reads.count += 1; return other; } });
    }));
    expect(JSON.stringify(redactPII({ nodes }))).toContain('[tronqué]');
    expect(reads.count).toBeLessThan(50_000);
  });

  it('écrit en entier un long tableau ordinaire', () => {
    const rows = Array.from({ length: 1_000 }, (_, index) => ({ id: index }));
    expect(redactPII({ rows })).toEqual({ rows });
  });
});
