/**
 * #21192 — au plus dix sessions par compte. Une connexion de trop ferme la
 * session la MOINS UTILISÉE parmi celles qui n'ont aucun socket vivant ; une
 * session connectée n'est jamais évincée, et si toutes le sont, la connexion
 * neuve est refusée.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { planSessionLimit, type ConnectedSessions } from '../../../services/auth/session-eviction';

const NOW = new Date('2026-11-30T12:00:00Z');
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60 * 1000);

const session = (id: string, activeMinutesAgo: number, createdMinutesAgo = activeMinutesAgo) => ({
  id,
  createdAt: minutesAgo(createdMinutesAgo),
  lastActivityAt: minutesAgo(activeMinutesAgo),
});

const connected = (...ids: string[]): ConnectedSessions => ({ kind: 'known', ids: new Set(ids) });

const newcomer = session('newcomer', 0);

describe('planSessionLimit — le plafond de sessions ne ferme jamais une session connectée', () => {
  it('ferme la moins utilisée des sessions déconnectées quand une onzième arrive', () => {
    const existing = Array.from({ length: 10 }, (_, i) => session(`s-${i}`, 100 + i * 10));
    const plan = planSessionLimit({
      sessions: [...existing, newcomer],
      newcomerId: 'newcomer',
      connected: connected('s-9', 's-8', 's-2'),
      max: 10,
    });

    expect(plan).toEqual({ kind: 'evict', sessions: [existing[7]] });
  });

  it("ne ferme jamais le téléphone connecté du titulaire, même s'il est le plus ancien en activité", () => {
    const phone = session('phone', 5000, 6000);
    const others = Array.from({ length: 9 }, (_, i) => session(`other-${i}`, i + 1));
    const plan = planSessionLimit({
      sessions: [phone, ...others, newcomer],
      newcomerId: 'newcomer',
      connected: connected('phone'),
      max: 10,
    });

    expect(plan.kind).toBe('evict');
    expect(plan.kind === 'evict' && plan.sessions.map((s) => s.id)).toEqual(['other-8']);
  });

  it('ne ferme jamais le téléphone connecté du titulaire quand il est la session la plus récente', () => {
    const phone = session('phone', 0, 1);
    const thief = Array.from({ length: 9 }, (_, i) => session(`thief-${i}`, 2 + i, 2 + i));
    const plan = planSessionLimit({
      sessions: [...thief, phone, newcomer],
      newcomerId: 'newcomer',
      connected: connected('phone'),
      max: 10,
    });

    expect(plan.kind === 'evict' && plan.sessions.map((s) => s.id)).toEqual(['thief-8']);
  });

  it('refuse la onzième connexion quand les dix sessions sont connectées, sans fermer aucune session', () => {
    const existing = Array.from({ length: 10 }, (_, i) => session(`s-${i}`, 100 + i));
    const plan = planSessionLimit({
      sessions: [...existing, newcomer],
      newcomerId: 'newcomer',
      connected: connected(...existing.map((s) => s.id)),
      max: 10,
    });

    expect(plan).toEqual({ kind: 'refuse' });
  });

  it('ne ferme rien pour un compte à neuf sessions plus la nouvelle', () => {
    const existing = Array.from({ length: 9 }, (_, i) => session(`s-${i}`, 100 + i));

    expect(planSessionLimit({ sessions: [...existing, newcomer], newcomerId: 'newcomer', connected: connected(), max: 10 })).toEqual({ kind: 'within' });
  });

  it('départage deux sessions de même activité par la plus ancienne création', () => {
    const existing = [
      ...Array.from({ length: 8 }, (_, i) => session(`busy-${i}`, 1)),
      session('younger', 500, 600),
      session('older', 500, 900),
    ];
    const plan = planSessionLimit({
      sessions: [...existing, newcomer],
      newcomerId: 'newcomer',
      connected: connected(...existing.slice(0, 8).map((s) => s.id)),
      max: 10,
    });

    expect(plan.kind === 'evict' && plan.sessions.map((s) => s.id)).toEqual(['older']);
  });

  it("refuse quand on ne sait pas quelles sessions sont connectées, plutôt que d'en fermer une à l'aveugle", () => {
    const existing = Array.from({ length: 10 }, (_, i) => session(`s-${i}`, 100 + i));

    expect(planSessionLimit({ sessions: [...existing, newcomer], newcomerId: 'newcomer', connected: { kind: 'unknown' }, max: 10 })).toEqual({ kind: 'refuse' });
  });

  it('deux connexions simultanées au plafond : une seule passe, la session déconnectée tombe et aucune connectée', () => {
    const existing = [...Array.from({ length: 9 }, (_, i) => session(`s-${i}`, 10 + i)), session('idle', 900)];
    const first = { ...session('first', 0), createdAt: new Date(NOW.getTime() - 2) };
    const second = { ...session('second', 0), createdAt: new Date(NOW.getTime() - 1) };
    const all = [...existing, first, second];
    const live = connected(...existing.slice(0, 9).map((s) => s.id));

    expect(planSessionLimit({ sessions: all, newcomerId: 'first', connected: live, max: 10 })).toEqual({ kind: 'refuse' });
    expect(planSessionLimit({ sessions: all, newcomerId: 'second', connected: live, max: 10 })).toEqual({ kind: 'evict', sessions: [existing[9], first] });
  });
});
