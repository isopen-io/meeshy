/**
 * #21181 — la limite de sessions par compte n'éjecte plus le titulaire.
 *
 * Sans cette règle, un voleur du mot de passe ouvrait dix connexions neuves :
 * chacune portait une activité « maintenant », la session ancienne du
 * titulaire devenait la moins récemment active, et la limite la fermait —
 * sans aucune condition d'ancienneté, ce qui annulait la règle des 72 h.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { sessionsToEvict } from '../../../services/auth/session-eviction';

const NOW = new Date('2026-11-30T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 60 * 60 * 1000);
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60 * 1000);

const session = (id: string, createdHoursAgo: number, activeMinutesAgo: number) => ({
  id,
  createdAt: hoursAgo(createdHoursAgo),
  lastActivityAt: minutesAgo(activeMinutesAgo),
});

const byActivity = <T extends { lastActivityAt: Date }>(list: T[]) =>
  [...list].sort((a, b) => a.lastActivityAt.getTime() - b.lastActivityAt.getTime());

describe('sessionsToEvict — la limite de sessions épargne les appareils anciens', () => {
  it("ne ferme jamais la session du titulaire quand dix connexions neuves s'ouvrent", () => {
    const holder = session('holder', 400, 20);
    const attacker = Array.from({ length: 10 }, (_, i) => session(`attacker-${i}`, 0, i));

    const evicted = sessionsToEvict({
      sessions: byActivity([holder, ...attacker]),
      keepSessionId: 'attacker-0',
      max: 10,
      now: NOW,
    });

    expect(evicted.map((s) => s.id)).toEqual(['attacker-9']);
  });

  it('ferme la moins récemment active des anciennes quand toutes ont plus de 72 h', () => {
    const seasoned = Array.from({ length: 10 }, (_, i) => session(`old-${i}`, 200, 100 - i));
    const fresh = session('fresh', 0, 0);

    const evicted = sessionsToEvict({
      sessions: byActivity([...seasoned, fresh]),
      keepSessionId: 'fresh',
      max: 10,
      now: NOW,
    });

    expect(evicted.map((s) => s.id)).toEqual(['old-0']);
  });

  it('ne ferme jamais la session qui vient de se créer', () => {
    const all = Array.from({ length: 11 }, (_, i) => session(`s-${i}`, 1, 100 - i));

    const evicted = sessionsToEvict({ sessions: byActivity(all), keepSessionId: 's-0', max: 10, now: NOW });

    expect(evicted.map((s) => s.id)).toEqual(['s-1']);
  });

  it("ne ferme pas la session récente du titulaire (50 h) au profit de connexions plus neuves", () => {
    const owner = session('owner', 50, 30);
    const attacker = Array.from({ length: 11 }, (_, i) => session(`attacker-${i}`, 1, 6));

    const evicted = sessionsToEvict({
      sessions: byActivity([owner, ...attacker]),
      keepSessionId: 'attacker-10',
      max: 10,
      now: NOW,
    });

    expect(evicted.map((s) => s.id)).not.toContain('owner');
    expect(evicted).toHaveLength(2);
  });

  it('ne ferme rien sous la limite', () => {
    const all = [session('a', 400, 5), session('b', 1, 1)];

    expect(sessionsToEvict({ sessions: all, keepSessionId: 'b', max: 10, now: NOW })).toEqual([]);
  });
});
