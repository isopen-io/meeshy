import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { PROFILE_GLYPHS } from '@/components/glyphs-profile';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { GroupedSection, SECTION_BRAND_INK, SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { apiDeps } from '@/lib/api/deps';
import { friendRequestsQueryOptions, pendingRequestsOf } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { relationLinksQueryOptions } from '@/lib/api/relations';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { DISCOVER_TAB_PARAM } from '@/lib/discover/view';
import { relationLevelIcon, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import { profileCirclesPhase, profileCirclesSummary, type ProfileCirclesPhase, type ProfileCirclesSummary } from '@/lib/relations/profile-circles';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';
import { Link } from '@/routes/route-table';

/**
 * **« MES CERCLES » SUR MA FICHE** (#18593) — miroir de `ProfileCirclesSection`
 * (iOS, #18590). Les cercles sont la structure sociale de Meeshy : ma fiche les
 * montre au premier regard. Cinq pastilles (Communauté → Sang) et leurs comptes
 * SERVIS, qui ouvrent « Mes cercles » ; ce qui attend ma réponse, qui ouvre les
 * demandes ; « Inviter quelqu'un », qui ferme la carte (inviter agrandit ses
 * cercles). La section « Demandes d'amis » d'avant s'y est fondue.
 *
 * Une vue à VALEURS (`ProfileCirclesSection`) et son branchement
 * (`ProfileCircles`) : cache d'abord — les liens persistés se peignent au
 * premier rendu, la lecture repart en silence —, jamais cinq zéros inventés.
 */

const COUNT_STYLE = { color: SECTION_INK } as const;

function Pills({ language, summary, counted }: { readonly language: InterfaceLanguage; readonly summary: ProfileCirclesSummary; readonly counted: boolean }) {
  return (
    <ul className="flex justify-between gap-0.5 px-1 py-2.5" aria-busy={!counted}>
      {summary.entries.map(({ level, count }) => {
        const title = relationLevelLabel(language, level);
        return (
          <li key={level} className="min-w-0" style={{ minWidth: 48 }}>
            <Link
              to="discover"
              search={{ [DISCOVER_TAB_PARAM]: 'circles' }}
              data-profile-circle={level}
              {...(counted ? { 'aria-label': translateCircles(language, 'circles.profile.open', { level: title, count: String(count) }) } : {})}
              className="grid min-w-0 grid-cols-[minmax(0,1fr)] justify-items-center gap-0.5 rounded-chip px-0.5 py-1.5 text-center focus-visible:outline-2 btn-press"
              style={{ minHeight: 64, minWidth: 44, outlineColor: 'var(--color-ios-brand)' }}
            >
              <span aria-hidden="true" className="grid size-7 place-items-center rounded-full text-[15px]" style={{ backgroundColor: `color-mix(in srgb, ${relationLevelTint(level)} 16%, transparent)` }}>
                {relationLevelIcon(level)}
              </span>
              {counted ? (
                <strong data-circle-count className="text-body font-bold tabular-nums" style={COUNT_STYLE}>
                  {String(count)}
                </strong>
              ) : null}
              <span data-circle-label className="max-w-full break-words hyphens-auto text-chip font-medium leading-tight" style={{ color: SECTION_INK_2 }}>
                {title}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Unavailable({
  language,
  offline,
  retrying,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly offline: boolean;
  readonly retrying: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <div role="status" className="grid justify-items-center gap-2 px-3.5 py-4 text-center">
      <p className="text-caption font-medium" style={{ color: SECTION_INK_2 }}>
        {translateCircles(language, offline ? 'circles.profile.offline' : 'circles.profile.failed')}
      </p>
      {offline ? null : (
        <MeeshyButton kind="text" size={44} title={translate(language, 'common.retry')} onPress={onRetry} isPending={retrying} data={{ 'data-profile-circles-retry': '' }} />
      )}
    </div>
  );
}

export function ProfileCirclesSection({
  language,
  summary,
  phase,
  retrying = false,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly summary: ProfileCirclesSummary;
  readonly phase: ProfileCirclesPhase;
  readonly retrying?: boolean;
  readonly onRetry: () => void;
}) {
  const pending = summary.pending;
  return (
    <GroupedSection id="profile-circles" title={translateCircles(language, 'circles.profile.title')} icon={<Glyph name="users" size={12} />} card={false}>
      {pending === null ? null : (
        <Link
          to="discover"
          search={{ [DISCOVER_TAB_PARAM]: 'requests' }}
          data-profile-circle-requests
          aria-label={translateCircles(language, pending === '1' ? 'circles.profile.requests.one' : 'circles.profile.requests.other', { count: pending })}
          className={`justify-self-end rounded-chip px-1 text-caption font-bold focus-visible:outline-2 btn-press ${SECTION_BRAND_INK}`}
          style={{ minHeight: 44, minWidth: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, outlineColor: 'var(--color-ios-brand)' }}
        >
          <GlyphSvg glyph={PROFILE_GLYPHS.userPlus} size={16} />
          {pending}
        </Link>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-card" style={SECTION_CARD_STYLE}>
        {phase === 'offline' || phase === 'error' ? (
          <Unavailable language={language} offline={phase === 'offline'} retrying={retrying} onRetry={onRetry} />
        ) : (
          <Pills language={language} summary={summary} counted={phase === 'counts'} />
        )}
        {phase === 'counts' && summary.empty ? (
          <p className="px-3.5 pb-2 text-center text-caption" style={{ color: SECTION_INK_2 }}>
            {translateCircles(language, 'circles.profile.empty')}
          </p>
        ) : null}
        <div className="px-3.5 pb-3 pt-1">
          <Link
            to="affiliateLinks"
            data-profile-circle-invite
            className={`flex w-full items-center justify-center gap-2 rounded-chip px-3 text-body font-semibold focus-visible:outline-2 btn-press ${SECTION_BRAND_INK}`}
            style={{ minHeight: 44, outlineColor: 'var(--color-ios-brand)', backgroundColor: 'color-mix(in srgb, var(--color-ios-brand) 12%, transparent)' }}
          >
            <span aria-hidden="true">
              <GlyphSvg glyph={PROFILE_GLYPHS.userPlus} size={16} />
            </span>
            {translateCircles(language, 'circles.profile.invite')}
          </Link>
        </div>
      </div>
    </GroupedSection>
  );
}

/** Branché : liens et demandes depuis leur cache (les mêmes clés que « Mes cercles »), puis la passerelle en silence. */
export function ProfileCircles({ language, enabled, online }: { readonly language: InterfaceLanguage; readonly enabled: boolean; readonly online: boolean }) {
  const ready = useCirclesCatalog(language);
  const links = useQuery({ ...relationLinksQueryOptions(apiDeps), enabled }, appQueryClient);
  const received = useInfiniteQuery({ ...friendRequestsQueryOptions(apiDeps, 'received'), enabled }, appQueryClient);
  const summary = useMemo(
    () => profileCirclesSummary({ links: links.data ?? [], pending: pendingRequestsOf(received.data) }),
    [links.data, received.data],
  );
  if (!ready) return null;
  const phase = profileCirclesPhase({ served: links.data !== undefined, failed: links.status === 'error', online });
  return <ProfileCirclesSection language={language} summary={summary} phase={phase} retrying={links.isFetching} onRetry={() => void links.refetch()} />;
}
