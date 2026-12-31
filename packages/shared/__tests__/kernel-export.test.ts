/** #26949 — qui peut exporter hors du Kernel. */
import { describe, expect, it } from 'vitest';
import { GLORY_RANKS } from '../utils/game/glory';
import { mayExportKernel } from '../utils/kernel-export';

describe('exporter hors du Kernel', () => {
  it('s’ouvre au rang Ambassadeur, et le reste au-dessus', () => {
    const open = [...GLORY_RANKS.map(({ key }) => key), 'mythe' as const].filter((rank) => mayExportKernel({ rank, role: 'USER' }));
    expect(open).toEqual(['ambassadeur', 'orateur', 'oracle', 'legende', 'mythe']);
  });

  it('un administrateur de la plateforme exporte à tout rang ; le reste de l’équipe suit son rang', () => {
    const open = ['USER', 'AGENT', 'ANALYST', 'AUDIT', 'MODERATOR', 'ADMIN', 'BIGBOSS', ''].filter((role) => mayExportKernel({ rank: 'murmure', role }));
    expect(open).toEqual(['ADMIN', 'BIGBOSS']);
  });
});
