import { beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { dailyGestureLimitOf, dailyGestureLimitText } from './daily-gesture-limit';
import type { ApiFailure } from './http';

const LANGUAGES: readonly InterfaceLanguage[] = ['fr', 'en', 'es', 'pt', 'it', 'de', 'ar'];

beforeAll(async () => {
  await Promise.all(LANGUAGES.map((language) => loadInterfaceCatalog(language)));
});

const BASE: ApiFailure = {
  ok: false,
  status: 429,
  error: 'Vous avez fait tous les commentaires permis aujourd’hui.',
  code: 'DAILY_COMMENT_LIMIT',
  resetAt: '2026-12-07T23:00:00.000Z',
};

const refusal = (overrides: Partial<ApiFailure> = {}): ApiFailure => ({ ...BASE, ...overrides });

const without = (key: 'code' | 'resetAt'): ApiFailure => {
  const { [key]: _dropped, ...rest } = BASE;
  return rest;
};

describe('dailyGestureLimitOf — le refus d’un geste au-delà de sa limite du jour (#9670)', () => {
  test('DAILY_COMMENT_LIMIT ⇒ le commentaire, avec son heure de remise à zéro', () => {
    expect(dailyGestureLimitOf(refusal())).toEqual({ gesture: 'comment', resetAt: '2026-12-07T23:00:00.000Z' });
  });

  test('DAILY_REACTION_LIMIT ⇒ la réaction', () => {
    expect(dailyGestureLimitOf(refusal({ code: 'DAILY_REACTION_LIMIT' }))).toEqual({
      gesture: 'reaction',
      resetAt: '2026-12-07T23:00:00.000Z',
    });
  });

  test('une passerelle qui ne sert pas resetAt ⇒ la limite sans heure, jamais une heure inventée', () => {
    expect(dailyGestureLimitOf(without('resetAt'))).toEqual({ gesture: 'comment', resetAt: null });
    expect(dailyGestureLimitOf(refusal({ resetAt: 'pas une date' }))).toEqual({ gesture: 'comment', resetAt: null });
  });

  test('un 429 du limiteur global n’est PAS une limite du jour : il reste une panne passagère', () => {
    expect(dailyGestureLimitOf(refusal({ code: 'RATE_LIMITED' }))).toBeNull();
    expect(dailyGestureLimitOf(without('code'))).toBeNull();
  });
});

describe('dailyGestureLimitText — la phrase dans la langue d’interface', () => {
  const UTC = 'UTC';

  test('fr : la limite, les étincelles intactes, l’heure de reprise au fuseau donné', () => {
    expect(dailyGestureLimitText('fr', { gesture: 'comment', resetAt: '2026-12-07T23:00:00.000Z' }, UTC)).toBe(
      'Limite de commentaires atteinte — vos étincelles ne bougent pas. Reprise à 23:00.',
    );
  });

  test('l’heure suit le fuseau du navigateur, pas celui du serveur', () => {
    expect(dailyGestureLimitText('fr', { gesture: 'reaction', resetAt: '2026-12-07T23:00:00.000Z' }, 'Europe/Paris')).toBe(
      'Limite de réactions atteinte — vos étincelles ne bougent pas. Reprise à 00:00.',
    );
  });

  test('sans heure : la phrase du jour, sans « Reprise à »', () => {
    expect(dailyGestureLimitText('fr', { gesture: 'comment', resetAt: null }, UTC)).toBe(
      'Limite de commentaires du jour atteinte — vos étincelles ne bougent pas.',
    );
  });

  test('en : la phrase anglaise, jamais le français servi par la passerelle', () => {
    const text = dailyGestureLimitText('en', { gesture: 'comment', resetAt: '2026-12-07T23:00:00.000Z' }, UTC);
    expect(text.startsWith('Comment limit reached — your sparks are untouched. Resumes at ')).toBe(true);
    expect(text).toContain('11');
  });

  for (const language of LANGUAGES) {
    test(`${language} : les quatre phrases existent et portent l’heure là où elle est demandée`, () => {
      const timed = (gesture: 'comment' | 'reaction') =>
        dailyGestureLimitText(language, { gesture, resetAt: '2026-12-07T23:00:00.000Z' }, UTC);
      const untimed = (gesture: 'comment' | 'reaction') => dailyGestureLimitText(language, { gesture, resetAt: null }, UTC);
      expect(timed('comment')).not.toContain('{time}');
      expect(timed('reaction')).not.toContain('{time}');
      expect(timed('comment')).not.toBe(timed('reaction'));
      expect(untimed('comment')).not.toBe(untimed('reaction'));
      expect(untimed('comment')).not.toBe(timed('comment'));
    });
  }
});
