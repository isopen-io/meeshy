import { engagementAxisLabel } from '@meeshy/shared/utils/engagement-labels';
import type { EngagementProgress } from '@meeshy/shared/utils/engagement-progress';
import { badgeGuideOfProgress, badgeGuidesByFamily } from '@meeshy/shared/utils/game/badge-guide';

import { BadgeGuideDoor } from '@/components/game-badge-guide-door';
import { medalOfAxis } from '@/lib/game/medal';
import { suspendForGameCatalog } from '@/lib/i18n-game-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { familyName, gameText, medalLabel } from '@/lib/view/game-copy';
import { ProgressionPage } from '@/routes/progression-page';
import { AxisRow, BRAND, INK_2 } from '@/routes/progression-parts';

/**
 * LA PAGE DÉDIÉE DES BADGES (#5843) — un badge par axe et par palier.
 *
 * Le hub n'en annonce que le COMPTE ; le détail vit ici, où il a la place de
 * respirer. Les badges sont rangés par famille, dans l'ordre que la loi
 * partagée déclare (`badgeGuidesByFamily`, #9639) ; l'échelle des paliers ne se
 * répète pas sous chaque médaille, elle vit une fois dans le carnet. Un lien « Comprendre les
 * badges » mène à la section badges du carnet des règles, la même adresse que
 * celle de la fiche d'un badge.
 *
 * Chaque badge est une MÉDAILLE (#9466), dite en toutes lettres dans la langue
 * de l'interface (le catalogue `game.*` se charge avec la route).
 */
export function BadgeShelf({ axes, earnedOnly = false }: { readonly axes: EngagementProgress['axes']; readonly earnedOnly?: boolean }) {
  const language = currentInterfaceLanguage();
  const byKey = new Map(axes.map((axis) => [axis.axisKey, axis] as const));
  const groups = badgeGuidesByFamily(axes.map(badgeGuideOfProgress))
    .map((group) => ({
      family: group.family,
      axes: group.guides.flatMap((guide) => {
        const axis = byKey.get(guide.axisKey);
        return axis === undefined || (earnedOnly && axis.reachedCount === 0) ? [] : [axis];
      }),
    }))
    .filter((group) => group.axes.length > 0);
  return (
    <div data-badge-shelf="" className="flex flex-col gap-4">
      {groups.map((group) => (
        <section key={group.family} data-badge-family={group.family} aria-labelledby={`badges-${group.family}`} className="flex flex-col gap-2">
          <h2 id={`badges-${group.family}`} className="px-1 text-check font-semibold uppercase tracking-wide" style={{ color: INK_2 }}>
            {familyName(group.family)}
          </h2>
          <ul className="flex flex-col rounded-card px-1" style={{ backgroundColor: 'var(--color-ios-card)' }}>
            {group.axes.map((axis) => (
              <AxisRow key={axis.axisKey} axis={axis} medalLabel={medalLabel(medalOfAxis(axis), engagementAxisLabel(language, axis.axisKey))} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function BadgesBody({ progress }: { readonly progress: EngagementProgress }) {
  return (
    <>
      <p className="px-1 text-caption" style={{ color: INK_2 }}>
        {gameText('game.badges.intro')}
      </p>
      <BadgeGuideDoor />
      <BadgeShelf axes={progress.axes} />
    </>
  );
}

export default function ProgressionBadgesScreen() {
  suspendForGameCatalog(currentInterfaceLanguage(), 'progression');
  return (
    <ProgressionPage titre={gameText('game.concept.badges.name')} teinte={BRAND} compte={(p) => `${p.badgesEarned} / ${p.badgesTotal}`}>
      {(progress) => <BadgesBody progress={progress} />}
    </ProgressionPage>
  );
}
