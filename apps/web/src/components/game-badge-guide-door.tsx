import { BADGES_GUIDE_LINK } from '@/lib/game/medal';
import { ROW_GLYPH } from '@/lib/game/progression-nav';
import { gameText } from '@/lib/view/game-copy';

import { ProgressionRow, RowEmblem } from './progression-concept';

export function BadgeGuideDoor({ onNavigate }: { readonly onNavigate?: () => void }) {
  return (
    <ProgressionRow
      target={{ to: 'progressionRegles', search: BADGES_GUIDE_LINK.search }}
      marker="badges-guide"
      emblem={<RowEmblem glyph={ROW_GLYPH.progressionRegles} />}
      name={gameText('game.badge.guide_link')}
      data={{ 'data-badge-guide-link': '' }}
      {...(onNavigate === undefined ? {} : { onNavigate })}
    />
  );
}
