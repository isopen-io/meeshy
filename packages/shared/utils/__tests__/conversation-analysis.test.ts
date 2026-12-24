import { describe, expect, it } from 'vitest';

import { analysisTopicsWithinLifetime, conversationMayKeepAnalysis } from '../conversation-analysis';

const HOUR = 3600;
const now = new Date('2026-12-24T10:00:00.000Z');
const ago = (seconds: number) => ({ timestamp: now.getTime() - seconds * 1000 });

describe('#26374 — ranger l’analyse d’une conversation', () => {
  it('se peut tant qu’elle n’a pas de durée de vie, et cesse dès qu’elle en a une', () => {
    expect(conversationMayKeepAnalysis({ messageLifetimeSeconds: null })).toBe(true);
    expect(conversationMayKeepAnalysis({ messageLifetimeSeconds: HOUR })).toBe(false);
  });

  it('ne se peut pas quand la durée n’a pas été lue : une conversation introuvable, une colonne oubliée', () => {
    expect(conversationMayKeepAnalysis(null)).toBe(false);
    expect(conversationMayKeepAnalysis(undefined)).toBe(false);
    expect(conversationMayKeepAnalysis({} as never)).toBe(false);
  });
});

describe('#26374 — les sujets déjà abordés par l’assistant', () => {
  it('vivent aussi longtemps que les messages qui les portent', () => {
    const topics = [ago(3 * HOUR), ago(HOUR), ago(HOUR - 1), ago(0)];
    expect(analysisTopicsWithinLifetime(topics, { messageLifetimeSeconds: HOUR }, now)).toEqual([ago(HOUR - 1), ago(0)]);
  });

  it('restent tous dans une conversation sans durée de vie, aucun quand la durée n’a pas été lue', () => {
    const topics = [ago(3 * HOUR), ago(0)];
    expect(analysisTopicsWithinLifetime(topics, { messageLifetimeSeconds: null }, now)).toEqual(topics);
    expect(analysisTopicsWithinLifetime(topics, null, now)).toEqual([]);
  });
});
