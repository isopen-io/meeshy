import type { CSSProperties } from 'react';

import { MeeshCoin, RankBlason } from '@/components/game';
import { useRollingNumber } from '@/components/game/use-rolling-number';
import { GAME_WARM } from '@/components/game-surface';
import { GameTouch, PRESS } from '@/components/game-touch';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { shownLevelOf } from '@/lib/game/ladder';
import type { EngagementWithGame } from '@/lib/api/engagement';
import { useGamePrefs } from '@/lib/game/preferences';
import { formatCount, gameText, meeshCount, shownRank } from '@/lib/view/game-copy';
import { rankDetail } from '@/lib/view/game-detail';
import { shownConcepts, shownProgress } from '@/lib/view/progression-concepts';
import { Link } from '@/routes/route-table';

import '@/styles/game.css';

/**
 * LE GROUPE DE L'EN-TÊTE DE LA PREMIÈRE PAGE (#9563, amendements n° 2 et 4) — à
 * droite du titre, le blason du rang et le nombre de Meeshes avec sa pièce.
 *
 * Comme iOS (`ProgressionHeaderStanding`) : le blason est nu, et seul le compteur
 * — le chiffre et sa pièce, « les deux éléments associés en un seul » de #6470 —
 * est une capsule de verre du kit teintée ambre, le chiffre dans la teinte. Le blason rebondit et ouvre la modale du rang ; le compteur ouvre
 * la FICHE des Meeshes — le seul site de la frappe (amendement n° 4 : « pas de
 * double chemin vers un même geste »). La feuille de frappe qu'il ouvrait
 * redoublait la fiche ; elle est partie.
 *
 * RIEN si la passerelle ne sert pas la donnée : ni blason sans le jeu, ni
 * compteur sans solde, ni surface vide. Il ne vit que sur la première page : la
 * fiche des Meeshes a son héros.
 */
const AMBER = { '--accent': `color-mix(in srgb, ${GAME_WARM} 18%, var(--color-ios-surface))` } as CSSProperties;

export function ProgressionHeaderGroup({ progress }: { readonly progress: EngagementWithGame }) {
  const prefs = useGamePrefs();
  const hidden = progress.game !== undefined && prefs.hidden;
  const view = shownProgress(progress, hidden);
  const shown = shownConcepts(progress, hidden);
  const glory = shown.includes('glory') ? view.game?.glory : undefined;
  const meesh = shown.includes('meesh') ? view.meesh : undefined;
  const balance = useRollingNumber(meesh?.balance ?? 0);
  if (glory === undefined && meesh === undefined) return null;

  return (
    <div data-progression-header-group="" role="group" aria-label={gameText('game.detail.header_group')} className="flex shrink-0 items-center gap-1">
      {glory === undefined ? null : (
        <GameTouch detail={rankDetail(glory, view.game === undefined ? null : shownLevelOf(view.game.level).level)} named marker={{ 'data-header-item': 'rank', 'data-fact': 'rank' }} className="grid place-items-center" style={{ minHeight: 44, minWidth: 44 }}>
          <RankBlason {...shownRank(glory)} size={34} />
        </GameTouch>
      )}
      {meesh === undefined ? null : (
        <Link
          to="progressionConcept"
          params={{ concept: 'meesh' }}
          data-header-item="meesh"
          data-fact="meesh_held"
          aria-label={`${gameText('game.concept.meesh.name')} — ${meeshCount(meesh.balance)}`}
          className={`${PRESS} grid place-items-center`}
          style={{ minHeight: 44, minWidth: 44 }}
        >
          <MeeshyGlass as="span" tone="theme" tint="accent" interactive className="flex items-center gap-1.5 rounded-full ps-3 pe-2 py-1" style={AMBER}>
            <span data-header-meesh-count="" className="text-body font-bold tabular-nums" style={{ color: GAME_WARM }}>
              {formatCount(Math.round(balance))}
            </span>
            <span aria-hidden="true">
              <MeeshCoin side="obverse" size={22} edition="silver" />
            </span>
          </MeeshyGlass>
        </Link>
      )}
    </div>
  );
}
