import type { ShareLinkStats } from '@/lib/api/link-stats';
import type { MyShareLink } from '@/lib/api/links';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { LinksSectionStates } from '@/routes/links-section-states';
import { ArrivalCountries, ArrivalLanguages, LinkStatTiles, RecentArrivals } from '@/routes/share-link-detail-parts';
import type { MeasureQuery } from '@/routes/tracking-link-measures';

export function ShareLinkMeasures({
  language,
  link,
  stats,
  now,
}: {
  readonly language: InterfaceLanguage;
  readonly link: MyShareLink;
  readonly stats: MeasureQuery<ShareLinkStats | null>;
  readonly now: Date;
}) {
  const served = stats.data;
  return (
    <>
      <LinkStatTiles language={language} stats={served} isLoading={stats.isPending} />
      <LinksSectionStates
        language={language}
        name="arrivals"
        isPending={stats.isPending}
        isError={stats.isError && served === undefined}
        hasData={served !== null && served !== undefined}
        errorTitle={translateLinkFamilies(language, 'linkFamilies.measures.error')}
        retrying={stats.isFetching}
        onRetry={() => void stats.refetch()}
      >
        {served === null || served === undefined ? null : (
          <>
            <RecentArrivals language={language} linkId={link.linkId} stats={served} now={now} />
            <ArrivalCountries language={language} stats={served} />
            <ArrivalLanguages language={language} stats={served} />
          </>
        )}
      </LinksSectionStates>
    </>
  );
}
