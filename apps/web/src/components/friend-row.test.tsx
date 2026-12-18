import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, test } from 'bun:test';

import type { PersonSummary } from '@/lib/api/friend-requests';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMyFriendsCatalog } from '@/lib/i18n-my-friends-catalog';

import { FriendRowView, friendRowModelOf } from './friend-row';

/**
 * **LA LIGNE D'UN AMI, DESSINÉE** (#22495, A1–A9) — ce qu'elle montre n'est que ce qui est servi, et ce qu'elle dit
 * au lecteur d'écran n'est que ce qu'elle montre (plus la présence, que le point montre sans l'écrire).
 */
beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadMyFriendsCatalog('fr')]);
});

const ines: PersonSummary = { id: 'u-ines', username: 'ines.b', displayName: 'Inès Benali', avatar: null };
const now = new Date('2026-12-06T12:00:00.000Z');
const noop = () => undefined;

function dessiner(overrides: Partial<Parameters<typeof friendRowModelOf>[0]> = {}): string {
  const model = friendRowModelOf({
    language: 'fr',
    person: ines,
    level: 'FRIEND',
    presence: 'offline',
    lastActiveAt: null,
    now,
    engagement: undefined,
    today: '2026-12-06',
    distance: undefined,
    battery: undefined,
    listening: undefined,
    mood: undefined,
    ...overrides,
  });
  return renderToStaticMarkup(<FriendRowView language="fr" model={model} writing={false} onOpen={noop} onWrite={noop} onPreview={noop} />);
}

const nomAccessible = (html: string): string => /data-friend-row-hit=""[^>]*aria-label="([^"]*)"|aria-label="([^"]*)"[^>]*data-friend-row-hit=""/.exec(html)?.slice(1).find(Boolean) ?? '';
const texteVisible = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

describe('la ligne d’un ami (A1–A9)', () => {
  test('A5, A8 : le nom, « @pseudo », et « Écrire » au bout, cible 44', () => {
    const html = dessiner();
    expect(texteVisible(html)).toContain('Inès Benali');
    expect(texteVisible(html)).toContain('@ines.b');
    expect(html).toMatch(/<button[^>]*data-friend-write="u-ines"/);
    expect(html).toContain('aria-label="Écrire à Inès Benali"');
  });

  test('A7 : en ligne, le point le montre, « En ligne » ne s’écrit pas, la phrase lue le dit', () => {
    const html = dessiner({ presence: 'online', lastActiveAt: '2026-12-06T11:58:00.000Z' });
    expect(html).toContain('data-presence="online"');
    expect(texteVisible(html).toLowerCase()).not.toContain('en ligne');
    expect(texteVisible(html)).not.toContain('Vu');
    expect(nomAccessible(html)).toContain('en ligne');
  });

  test('A1 : absent, en pause, le point est orange et la phrase dit « en pause »', () => {
    const html = dessiner({ presence: 'away' });
    expect(html).toContain('data-presence="away"');
    expect(nomAccessible(html)).toContain('en pause');
  });

  test('A1, A6 : hors ligne, aucun point ; « Vu il y a … » au détail, quand le dernier passage est servi', () => {
    const html = dessiner({ presence: 'offline', lastActiveAt: '2026-12-06T11:48:00.000Z' });
    expect(html).not.toContain('data-presence=');
    const seen = /data-friend-detail="seen">([^<]*)</.exec(html)?.[1] ?? '';
    expect(seen.startsWith('Vu')).toBe(true);
    expect(nomAccessible(html)).toContain(seen);
  });

  test('A7 : hors ligne depuis moins d’une minute, rien au détail — jamais « En ligne » écrit', () => {
    const html = dessiner({ presence: 'offline', lastActiveAt: '2026-12-06T11:59:30.000Z' });
    expect(html).not.toContain('data-friend-detail="seen"');
    expect(texteVisible(html).toLowerCase()).not.toContain('en ligne');
  });

  test('A6 : le cercle se lit sur l’avatar et se dit, il ne s’écrit pas à côté (#24048) ; la distance seulement pour un Sang', () => {
    const distance = { text: 'à 3,2 km', spoken: 'à 3,2 kilomètres', figure: '3,2 km' };
    const ami = dessiner({ level: 'FRIEND', distance });
    expect(ami).toContain('data-avatar-circle="FRIEND"');
    expect(ami).not.toContain('data-friend-detail="circle"');
    expect(ami).not.toContain('friend-row__detail');
    expect(texteVisible(ami)).not.toContain('Ami');
    expect(nomAccessible(ami)).toContain('cercle Ami');
    expect(ami).not.toContain('data-friend-detail="distance"');
    const sang = dessiner({ level: 'BLOOD', distance });
    expect(sang).toContain('data-friend-detail="distance"');
    expect(texteVisible(sang)).toContain('3,2 km');
    expect(texteVisible(sang)).not.toContain('à 3,2 km');
    expect(texteVisible(sang)).not.toContain('Sang');
    expect(nomAccessible(sang)).toContain('à 3,2 kilomètres');
  });

  test('« tout près » n’a pas de chiffre : la distance s’écrit telle quelle', () => {
    const sang = dessiner({ level: 'BLOOD', distance: { text: 'tout près', spoken: 'Inès est tout près', figure: null } });
    expect(texteVisible(sang)).toContain('tout près');
  });

  test('sans cercle servi : ni pastille de cercle, ni ligne de détail vide', () => {
    const html = dessiner({ level: null });
    expect(html).not.toContain('data-avatar-circle');
    expect(html).not.toContain('friend-row__detail');
  });

  test('A4 : une série en cours, la pastille ambre et son nombre ; dite « Flamme de N jours »', () => {
    const html = dessiner({ engagement: { conversationId: 'c1', totalPoints: 40, todayPoints: 1, streakDays: 12, day: '2026-12-06' } });
    expect(html).toContain('data-friend-flame="12"');
    expect(nomAccessible(html)).toContain('Flamme de 12 jours');
  });

  test('A4 : la flamme est la pastille tonale « warn » du kit (18), le glyphe flamme et le nombre ; au-delà de 999, « 999+ »', () => {
    const html = dessiner({ engagement: { conversationId: 'c1', totalPoints: 40, todayPoints: 1, streakDays: 12, day: '2026-12-06' } });
    const flame = /<span[^>]*data-friend-flame="12"[\s\S]*?<\/span><\/span>/.exec(html)?.[0] ?? '';
    expect(flame).toContain('data-kit-badge=""');
    expect(flame).toContain('data-surface="tonal"');
    expect(flame).toContain('data-kind="warn"');
    expect(flame).toContain('data-size="18"');
    expect(flame).toContain('data-kit-badge-lead=""');
    const long = dessiner({ engagement: { conversationId: 'c1', totalPoints: 4000, todayPoints: 1, streakDays: 1200, day: '2026-12-06' } });
    expect(texteVisible(long)).toContain('999+');
    expect(nomAccessible(long)).toContain('Flamme de 1200 jours');
  });

  test('A3 : avec ou sans écoute, le nom garde sa place (même bord, même écart) ; la ligne ne s’ouvre qu’en hauteur', () => {
    const listening = { glyph: '🎵', text: 'Écoute de la musique', spoken: 'En ce moment : écoute de la musique' };
    const style = (html: string): string => /class="friend-row"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? '';
    const still = style(dessiner());
    const playing = style(dessiner({ listening }));
    const value = (css: string, name: string): string => new RegExp(`${name}:\\s*([^;]+)`).exec(css)?.[1] ?? '';
    expect(value(playing, '--friend-row-gap')).toBe(value(still, '--friend-row-gap'));
    expect(value(playing, '--friend-row-leading')).toBe(value(still, '--friend-row-leading'));
    expect(value(still, '--friend-row-block')).toBe('8px');
    expect(value(playing, '--friend-row-block')).toBe('17px');
    expect(dessiner({ listening })).toContain('data-listening-orbit');
  });

  test('A6 : la distance d’un Sang porte le glyphe de position', () => {
    const sang = dessiner({ level: 'BLOOD', distance: { text: 'à 3,2 km', spoken: 'à 3,2 kilomètres' } });
    expect(/data-friend-detail="distance">[\s\S]*?data-distance-glyph/.test(sang)).toBe(true);
  });

  test('A4 : sans série, aucune flamme', () => {
    const html = dessiner({ engagement: { conversationId: 'c1', totalPoints: 40, todayPoints: 0, streakDays: 3, day: '2026-12-02' } });
    expect(html).not.toContain('data-friend-flame');
    expect(nomAccessible(html)).not.toContain('Flamme');
  });

  test('A9 : la phrase lue suit l’ordre nom, cercle, présence, flamme', () => {
    const html = dessiner({ presence: 'online', engagement: { conversationId: 'c1', totalPoints: 40, todayPoints: 1, streakDays: 1, day: '2026-12-06' } });
    expect(nomAccessible(html)).toBe('Inès Benali, cercle Ami, en ligne, Flamme de 1 jour');
  });
});
