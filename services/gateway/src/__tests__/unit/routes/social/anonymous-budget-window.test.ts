/**
 * @jest-environment node
 *
 * #26475 — le débit d'un lecteur sans compte se rouvre TOUJOURS au bout d'une minute. La fenêtre
 * n'était posée qu'au premier événement : cette pose ratée, le compteur ne redescendait plus
 * jamais, et plus aucune vue de ce lecteur ne comptait. Redis est un double qui tient ses
 * échéances, avec sa propre horloge.
 */
import { describe, it, expect } from '@jest/globals';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { admitAnonymousEvents, ANONYMOUS_READER_BUDGET } from '../../../../routes/social/anonymousReader';

const READER = { kind: 'anonymous', readerKey: 'a'.repeat(64) } as const;
const request = { ip: '203.0.113.7' } as FastifyRequest;
const MINUTE = 60_000;

function clockedRedis(options: { failedExpiries?: number } = {}) {
  const keys = new Map<string, { value: number; expiresAt: number | null }>();
  let now = 0;
  let failures = options.failedExpiries ?? 0;
  const live = (key: string) => {
    const entry = keys.get(key);
    if (entry && entry.expiresAt !== null && entry.expiresAt <= now) keys.delete(key);
    return keys.get(key);
  };
  return {
    advance: (ms: number) => { now += ms; },
    incrby: async (key: string, increment: number) => {
      const entry = live(key) ?? { value: 0, expiresAt: null };
      keys.set(key, { ...entry, value: entry.value + increment });
      return entry.value + increment;
    },
    pexpire: async (key: string, ms: number, mode?: 'NX') => {
      if (failures > 0) {
        failures -= 1;
        throw new Error('connexion perdue');
      }
      const entry = live(key);
      if (!entry || (mode === 'NX' && entry.expiresAt !== null)) return 0;
      keys.set(key, { ...entry, expiresAt: now + ms });
      return 1;
    },
    zincrby: async () => '1',
    expire: async () => 1,
  };
}

const door = (redis: ReturnType<typeof clockedRedis>) => {
  const fastify = { redis } as unknown as FastifyInstance;
  return (events: number) => admitAnonymousEvents(fastify, request, READER, events);
};

describe('la fenêtre du débit anonyme (#26475)', () => {
  it('une échéance qui n’a pas pu être posée l’est à l’événement suivant', async () => {
    const redis = clockedRedis({ failedExpiries: 2 }); // le lecteur, et son adresse
    const admit = door(redis);

    expect(await admit(ANONYMOUS_READER_BUDGET)).toBe(ANONYMOUS_READER_BUDGET);
    expect(await admit(1)).toBe(0);
    redis.advance(MINUTE);

    expect(await admit(1)).toBe(1);
  });

  it('la fenêtre part du premier événement : le trafic ne la repousse pas', async () => {
    const redis = clockedRedis();
    const admit = door(redis);

    await admit(ANONYMOUS_READER_BUDGET);
    redis.advance(MINUTE - 1);
    expect(await admit(1)).toBe(0);
    redis.advance(1);

    expect(await admit(1)).toBe(1);
  });
});
