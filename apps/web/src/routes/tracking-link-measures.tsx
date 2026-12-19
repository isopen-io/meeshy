import type { ReactNode } from 'react';

import { RECENT_CLICKS_SHOWN, type MyTrackingLink, type TrackingClick, type TrackingLinkStats } from '@/lib/api/my-tracking-links';
import { translateLinkFamilies, type PlainLinkFamiliesKey } from '@/lib/i18n-link-families-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { BreakdownCard, FamilySection, TRACKING_TINT } from '@/routes/link-families-parts';
import { LinksGlyph } from '@/routes/links-parts';
import { LinksSectionStates } from '@/routes/links-section-states';
import { TrackingClicksChart, TrackingFigures } from '@/routes/tracking-link-insights';

export type MeasureQuery<T> = {
  readonly data: T | undefined;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly refetch: () => unknown;
};

const DEVICE_LABEL: Readonly<Record<string, PlainLinkFamiliesKey>> = {
  mobile: 'linkFamilies.tracking.device.mobile',
  desktop: 'linkFamilies.tracking.device.desktop',
  tablet: 'linkFamilies.tracking.device.tablet',
};

const REDIRECT_LABEL: Readonly<Record<TrackingClick['redirectStatus'], PlainLinkFamiliesKey>> = {
  confirmed: 'linkFamilies.tracking.redirect.confirmed',
  failed: 'linkFamilies.tracking.redirect.failed',
  pending: 'linkFamilies.tracking.redirect.pending',
};

export const deviceLabel = (language: InterfaceLanguage, device: string): string => {
  const key = DEVICE_LABEL[device.toLowerCase()];
  return key === undefined ? device : translateLinkFamilies(language, key);
};

const deviceGlyph = (device: string | null) => {
  const kind = device?.toLowerCase();
  if (kind === 'desktop') return <LinksGlyph name="desktop" size={16} />;
  if (kind === 'tablet') return <LinksGlyph name="deviceTablet" size={16} />;
  return <LinksGlyph name="deviceMobile" size={16} />;
};

const formatDate = (language: InterfaceLanguage, iso: string): string =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

export function RecentClicks({ language, clicks }: { readonly language: InterfaceLanguage; readonly clicks: readonly TrackingClick[] }) {
  return (
    <ul data-recent-clicks className="grid divide-y overflow-hidden rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      {clicks.slice(0, RECENT_CLICKS_SHOWN).map((click) => {
        const place = [click.city, click.country].filter((part): part is string => part !== null).join(', ');
        const detail = [click.device === null ? null : deviceLabel(language, click.device), click.browser, click.socialSource].filter((part): part is string => part !== null).join(' · ');
        return (
          <li key={click.id} data-recent-click={click.redirectStatus} className="flex items-center gap-3 px-3.5 py-2.5" style={{ borderColor: 'color-mix(in srgb, var(--color-ios-ink-3) 18%, transparent)' }}>
            <span aria-hidden="true" style={{ color: TRACKING_TINT }}>
              {deviceGlyph(click.device)}
            </span>
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="truncate text-caption font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
                {place === '' ? translateLinkFamilies(language, 'linkFamilies.tracking.unknownPlace') : place}
              </span>
              <span className="truncate text-chip" style={{ color: 'var(--color-ios-ink-2)' }}>
                {detail === '' ? formatDate(language, click.clickedAt) : `${detail} · ${formatDate(language, click.clickedAt)}`}
              </span>
            </span>
            <span className="shrink-0 text-chip font-medium" style={{ color: click.redirectStatus === 'failed' ? 'var(--color-error)' : 'var(--color-ios-ink-2)' }}>
              {translateLinkFamilies(language, REDIRECT_LABEL[click.redirectStatus])}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Breakdowns({ language, served }: { readonly language: InterfaceLanguage; readonly served: TrackingLinkStats }): ReactNode {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <BreakdownCard language={language} name="countries" title={translateLinkFamilies(language, 'linkFamilies.tracking.countries')} glyph={<LinksGlyph name="globe" size={13} />} tint="var(--ios-indigo-400)" items={served.countries} />
      <BreakdownCard
        language={language}
        name="devices"
        title={translateLinkFamilies(language, 'linkFamilies.tracking.devices')}
        glyph={<LinksGlyph name="deviceMobile" size={13} />}
        tint={TRACKING_TINT}
        items={served.devices}
        labelOf={(device) => deviceLabel(language, device)}
      />
      <BreakdownCard language={language} name="browsers" title={translateLinkFamilies(language, 'linkFamilies.tracking.browsers')} glyph={<LinksGlyph name="browser" size={13} />} tint="var(--color-success)" items={served.browsers} />
      {served.socialSources.length === 0 ? null : (
        <BreakdownCard language={language} name="social" title={translateLinkFamilies(language, 'linkFamilies.tracking.social')} glyph={<LinksGlyph name="shareNetwork" size={13} />} tint="var(--color-warning)" items={served.socialSources} />
      )}
    </div>
  );
}

export function TrackingMeasures({
  language,
  link,
  stats,
  clicks,
  now,
}: {
  readonly language: InterfaceLanguage;
  readonly link: MyTrackingLink;
  readonly stats: MeasureQuery<TrackingLinkStats>;
  readonly clicks: MeasureQuery<readonly TrackingClick[]>;
  readonly now: Date;
}) {
  const served = stats.data ?? null;
  const statsFailed = stats.isError && served === null;
  const clicksFailed = clicks.isError && clicks.data === undefined;
  const figures = <TrackingFigures language={language} link={link} stats={served} isLoading={stats.isPending} />;
  if (statsFailed || clicksFailed) {
    return (
      <>
        {figures}
        <LinksSectionStates
          language={language}
          name="measures"
          isPending={false}
          isError
          hasData={false}
          errorTitle={translateLinkFamilies(language, 'linkFamilies.measures.error')}
          retrying={stats.isFetching || clicks.isFetching}
          onRetry={() => {
            void stats.refetch();
            void clicks.refetch();
          }}
        >
          {null}
        </LinksSectionStates>
      </>
    );
  }
  return (
    <>
      {figures}
      <TrackingClicksChart language={language} clicks={clicks.data ?? []} lastClickedAt={link.lastClickedAt} isLoading={clicks.isPending && clicks.data === undefined} now={now} />
      <LinksSectionStates language={language} name="breakdowns" isPending={stats.isPending} isError={false} hasData={served !== null && served.totalClicks > 0} aspect={3.2} onRetry={() => void stats.refetch()}>
        {served === null ? null : <Breakdowns language={language} served={served} />}
      </LinksSectionStates>
      <LinksSectionStates language={language} name="recent-clicks" isPending={clicks.isPending} isError={false} hasData={clicks.data !== undefined && clicks.data.length > 0} onRetry={() => void clicks.refetch()}>
        <FamilySection id="tracking-recent-title" title={translateLinkFamilies(language, 'linkFamilies.tracking.recent')}>
          <RecentClicks language={language} clicks={clicks.data ?? []} />
        </FamilySection>
      </LinksSectionStates>
    </>
  );
}
