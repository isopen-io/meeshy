import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { GAME_BRAND, GameCard } from './game-surface';
import { MeeshyButton } from './kit/meeshy-button';

describe('GameCard — le verre de ses actions (#25400)', () => {
  test('un bouton de verre posé sur une carte de jeu prend le ton du thème, pas celui d’un fond de média', () => {
    const html = renderToStaticMarkup(
      <GameCard labelledBy="t">
        <MeeshyButton kind="glass" tint={GAME_BRAND} title="Réclamer" onPress={() => {}} data={{ 'data-claim': '' }} />
      </GameCard>,
    );
    expect(html).toMatch(/data-glass-tone="theme"[^>]*data-kit-button=""[^>]*data-kit-button-tinted=""[^>]*data-claim=""/);
    expect(html).not.toMatch(/data-glass-tone="deep"/);
  });
});
