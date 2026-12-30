import { memo, type ReactNode } from 'react';

import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { GlyphSvg } from '@/components/glyph';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { MeeshyStepper } from '@/components/kit/meeshy-stepper';
import type { InCommonHistoryStep } from '@/lib/api/in-common';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { historyDateLabel, historyStepId } from '@/lib/profile/pair-history';
import { relationLevelIcon, relationLevelLabel } from '@/lib/relations/level-labels';

/**
 * **« NOTRE HISTOIRE »** (#20538, planche `Autre-Commun`) — les jalons datés du kit (K53), du premier message au dernier
 * passage, un maillon entre deux étapes voisines. Miroir de `ProfileInCommonHistory` (iOS). Toutes les étapes ont eu
 * lieu : la dernière est l'étape courante, aucune n'est « à faire ».
 */

const titleOf = (language: InterfaceLanguage, step: InCommonHistoryStep): string => {
  if (step.kind === 'level') return relationLevelLabel(language, step.level);
  if (step.kind === 'first-message') return translate(language, 'userProfile.inCommon.history.firstMessage');
  return translate(language, 'summary.counts.messages.other', { count: new Intl.NumberFormat(language).format(step.count) });
};

const glyphOf = (step: InCommonHistoryStep): ReactNode =>
  step.kind === 'level' ? relationLevelIcon(step.level) : <GlyphSvg glyph={step.kind === 'first-message' ? FEED_GLYPHS.chatCircle : FEED_GLYPHS.sparkle} size={20} />;

export const ProfileHistorySection = memo(function ProfileHistorySection({
  language,
  steps,
  now = new Date(),
}: {
  readonly language: InterfaceLanguage;
  readonly steps: readonly InCommonHistoryStep[];
  readonly now?: Date;
}) {
  const title = translate(language, 'userProfile.inCommon.history.title');
  return (
    <section data-in-common-history="" className="grid gap-3">
      <MeeshySectionHeader title={title} level={3} />
      <MeeshyStepper
        kind="milestones"
        label={title}
        value={steps.length - 1}
        stops={steps.map((step) => ({ id: historyStepId(step), title: titleOf(language, step), caption: historyDateLabel(step.at, language, now), glyph: glyphOf(step) }))}
      />
    </section>
  );
});
