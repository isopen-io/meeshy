import { useMemo, useState } from 'react';

import { MeeshyChart, type MeeshyChartPoint } from '@/components/kit/meeshy-chart';
import { MeeshyFigure, MeeshyFigureBand } from '@/components/kit/meeshy-figures';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { MeeshySegmented } from '@/components/kit/meeshy-segmented';
import type { MyTrackingLink, TrackingLinkStats } from '@/lib/api/my-tracking-links';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { clickDays, type ClickDay, type ClickPeriod } from '@/lib/links/click-days';
import { TRACKING_TINT } from '@/routes/link-families-parts';

/**
 * **LES STATISTIQUES D'UN LIEN DE SUIVI** — miroir de `figuresBand` et `clicksChart`
 * (`TrackingLinkDetailView+Sections.swift`) : trois chiffres, puis la courbe des clics
 * par jour sur une période choisie, le pic marqué, le dernier clic en légende.
 */

export function TrackingFigures({
  language,
  link,
  stats,
  isLoading,
}: {
  readonly language: InterfaceLanguage;
  readonly link: MyTrackingLink;
  readonly stats: TrackingLinkStats | null;
  readonly isLoading: boolean;
}) {
  const format = new Intl.NumberFormat(language);
  const figures = [
    { stat: 'clicks', value: stats?.totalClicks ?? link.totalClicks, unit: translateLinkFamilies(language, 'linkFamilies.tracking.figure.clicks') },
    { stat: 'unique', value: stats?.uniqueClicks ?? link.uniqueClicks, unit: translateLinkFamilies(language, 'linkFamilies.tracking.figure.unique') },
    { stat: 'countries', value: stats?.countries.length ?? null, unit: translateLinkFamilies(language, 'linkFamilies.tracking.figure.countries') },
  ] as const;
  return (
    <div data-tracking-figures="">
      <MeeshyFigureBand size="compact">
        {figures.map((figure) => (
          <div key={figure.stat} data-tracking-figure={figure.stat} className="contents">
            <MeeshyFigure
              unit={figure.unit}
              rolls={false}
              tint={TRACKING_TINT}
              isLoading={figure.value === null && isLoading}
              emptyLabel={translateLinkFamilies(language, 'linkFamilies.noData')}
              {...(figure.value === null ? {} : { value: format.format(figure.value) })}
            />
          </div>
        ))}
      </MeeshyFigureBand>
    </div>
  );
}

const PERIODS: readonly ClickPeriod[] = ['week', 'month', 'all'];

const dayLabel = (language: InterfaceLanguage, day: Date): string => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }).format(day);

const dayId = (day: Date): string => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;

const MAX_AXIS_LABELS = 4;

const axisLabelsOf = (language: InterfaceLanguage, days: readonly ClickDay[]): readonly string[] => {
  if (days.length <= 1) return days.map((bucket) => dayLabel(language, bucket.day));
  const steps = Math.min(MAX_AXIS_LABELS - 1, days.length - 1);
  return Array.from({ length: steps + 1 }, (_, step) => days[Math.floor(((days.length - 1) * step) / steps)]).flatMap((bucket) => (bucket === undefined ? [] : [dayLabel(language, bucket.day)]));
};

export function TrackingClicksChart({
  language,
  clicks,
  lastClickedAt,
  isLoading,
  isError = false,
  now,
}: {
  readonly language: InterfaceLanguage;
  readonly clicks: readonly { readonly clickedAt: string }[];
  readonly lastClickedAt: string | null;
  readonly isLoading: boolean;
  readonly isError?: boolean;
  readonly now: Date;
}) {
  const [period, setPeriod] = useState<ClickPeriod>('week');
  const format = new Intl.NumberFormat(language);
  const days = useMemo(() => clickDays(clicks, period, now), [clicks, period, now]);
  const total = days.reduce((sum, bucket) => sum + bucket.count, 0);
  const points: readonly MeeshyChartPoint[] = days.map((bucket) => ({
    id: dayId(bucket.day),
    value: bucket.count,
    label: dayLabel(language, bucket.day),
    spoken: translateLinkFamilies(language, 'linkFamilies.tracking.chart.day', { day: dayLabel(language, bucket.day), count: format.format(bucket.count) }),
  }));
  const title = translateLinkFamilies(language, 'linkFamilies.tracking.chart.title');
  return (
    <section data-tracking-chart="" aria-label={title} className="grid gap-3">
      <MeeshySectionHeader title={title} level={2} />
      {isError ? null : (
        <>
          <MeeshySegmented
            label={translateLinkFamilies(language, 'linkFamilies.tracking.period.label')}
            value={period}
            onChange={setPeriod}
            tone="theme"
            options={PERIODS.map((id) => ({
              id,
              title: translateLinkFamilies(language, `linkFamilies.tracking.period.${id}`),
              label: translateLinkFamilies(language, `linkFamilies.tracking.period.${id}.spoken`),
              marker: { name: 'data-tracking-period', value: id },
            }))}
          />
          <MeeshyChart
            kind="bars"
            points={total === 0 ? [] : points}
            summary={translateLinkFamilies(language, 'linkFamilies.tracking.chart.summary', { count: format.format(total) })}
            tint={TRACKING_TINT}
            size="regular"
            markers={[{ kind: 'peak' }]}
            axisLabels={axisLabelsOf(language, days)}
            isLoading={isLoading}
            emptyText={translateLinkFamilies(language, 'linkFamilies.tracking.chart.empty')}
          />
        </>
      )}
      <p data-tracking-last-click="" className="ps-1 text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
        {lastClickedAt === null
          ? translateLinkFamilies(language, 'linkFamilies.tracking.noClick')
          : translateLinkFamilies(language, 'linkFamilies.tracking.lastClick', {
              date: new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(lastClickedAt)),
            })}
      </p>
    </section>
  );
}
