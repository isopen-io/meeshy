import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { LiveAnnouncement } from '@/components/live-announcement';
import { apiDeps } from '@/lib/api/deps';
import {
  performDeleteTrackingLink,
  performSetTrackingLinkActive,
  performUpdateTrackingLink,
  type LinkFamilyOutcome,
  type TrackingActionDeps,
  type TrackingLinkUpdateOutcome,
} from '@/lib/api/link-family-actions';
import {
  trackingDisplayNameOf,
  trackingLinkClicksQueryOptions,
  trackingLinksQueryOptions,
  trackingLinkStatsQueryOptions,
  trackingLinkUrl,
  type MyTrackingLink,
  type TrackingClick,
  type TrackingLinkPatch,
  type TrackingLinksPage,
} from '@/lib/api/my-tracking-links';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { translateLinkFamilies, type PlainLinkFamiliesKey } from '@/lib/i18n-link-families-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useUrlSharing } from '@/lib/links/use-url-sharing';
import { shareLinkDetailState } from '@/lib/links/view';
import { useOnline } from '@/lib/net/online';
import { useParams } from '@/lib/router';
import { impact } from '@/lib/view/haptics';
import { useTapGate } from '@/lib/view/tap-gate';
import {
  BreakdownCard,
  DetailActions,
  DetailHero,
  DetailSkeleton,
  FamilyRefused,
  FamilySection,
  InfoList,
  TRACKING_TINT,
  type InfoRow,
} from '@/routes/link-families-parts';
import { CopyActionGlyph, LinksGlyph, LinksHeader, LinksLoadError, LinksOfflineNotice, statusLabel } from '@/routes/links-parts';
import { LinkActiveRow, LinkDeleteButton } from '@/routes/links-active-row';
import { LinksSectionStates } from '@/routes/links-section-states';
import { TrackingClicksChart, TrackingFigures } from '@/routes/tracking-link-insights';
import { LinksCodeSheet } from '@/routes/links-code-sheet';
import { TrackingLinkEditSheet } from '@/routes/my-tracking-link-edit';
import { href, navigate } from '@/routes/route-table';

/**
 * **LE DÉTAIL D'UN LIEN DE SUIVI** (#6408) — miroir `TrackingLinkDetailView.swift` :
 * carte d'en-tête (nom, adresse, puces UTM, état écrit), rangée d'actions
 * (copier, QR, partager, modifier), interrupteur « Actif », statistiques,
 * ventilations, derniers clics, configuration UTM, et Supprimer en bas.
 *
 * **Le lien se lit dans la liste de SES liens** : ouvert depuis la liste, il se
 * peint sans attendre ; par une adresse directe, les pages se chargent jusqu'à
 * trouver son jeton. Un lien d'un autre compte n'est dans aucune page : il rend
 * le refus, et ses mesures ne sont jamais demandées.
 *
 * **Désactiver et supprimer sont optimistes**, avec retour arrière
 * (`link-family-actions.ts`) ; l'écran attend la réponse avant de se fermer
 * sur une suppression, pour pouvoir DIRE un refus. Modifier passe par le même
 * `PATCH /tracking-links/:token` que la bascule (`TrackingLinkEditSheet`).
 */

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

const findTrackingLink = (data: { readonly pages: readonly TrackingLinksPage[] } | undefined, token: string): MyTrackingLink | undefined =>
  data?.pages.flatMap((page) => page.links).find((link) => link.token === token);

export function RecentClicks({ language, clicks }: { readonly language: InterfaceLanguage; readonly clicks: readonly TrackingClick[] }) {
  return (
    <ul data-recent-clicks className="grid divide-y overflow-hidden rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      {clicks.map((click) => {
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

export function utmRows(language: InterfaceLanguage, link: MyTrackingLink): readonly InfoRow[] {
  return [
    { key: 'destination', label: translateLinkFamilies(language, 'linkFamilies.tracking.destination'), value: link.originalUrl, ltr: true },
    { key: 'createdAt', label: translate(language, 'links.detail.createdAt'), value: formatDate(language, link.createdAt) },
    ...(link.expiresAt === null ? [] : [{ key: 'expiresAt', label: translate(language, 'links.detail.expiresAt'), value: formatDate(language, link.expiresAt) }]),
  ];
}

const TOGGLE_FAILURE: Readonly<Record<Exclude<LinkFamilyOutcome, 'done' | 'busy'>, InterfaceCatalogKey>> = {
  offline: 'links.announce.offline',
  failed: 'links.announce.toggleFailed',
};

const SAVE_ANNOUNCE = {
  done: 'linkFamilies.announce.saved',
  failed: 'linkFamilies.announce.saveFailed',
  unchanged: 'linkFamilies.announce.unchanged',
} as const satisfies Readonly<Record<Exclude<TrackingLinkUpdateOutcome, 'offline'>, PlainLinkFamiliesKey>>;

export default function MyTrackingLinkScreen() {
  const { token } = useParams<'/links/tracking/$token'>();
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const enabled = apiDeps.source === 'fixtures' || signedIn;
  const list = useInfiniteQuery({ ...trackingLinksQueryOptions(apiDeps), enabled }, appQueryClient);
  const link = findTrackingLink(list.data, token);
  const owned = link !== undefined;
  const stats = useQuery({ ...trackingLinkStatsQueryOptions(apiDeps, token), enabled: enabled && owned }, appQueryClient);
  const clicks = useQuery({ ...trackingLinkClicksQueryOptions(apiDeps, token), enabled: enabled && owned }, appQueryClient);
  const sharing = useUrlSharing(language, { confirmation: 'inline' });
  const { announce } = sharing.announcer;
  const state = shareLinkDetailState({
    found: owned,
    loaded: list.data !== undefined,
    hasNextPage: list.hasNextPage,
    isFetchingNextPage: list.isFetchingNextPage,
    isError: list.isError,
  });

  const { fetchNextPage } = list;
  useEffect(() => {
    if (state === 'searching') void fetchNextPage();
  }, [state, fetchNextPage]);

  const deps: TrackingActionDeps = useMemo(() => ({ ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine }), []);
  const admitTap = useTapGate();
  const toggle = useCallback(
    (current: MyTrackingLink) => {
      if (!admitTap()) return;
      const next = !current.isActive;
      void performSetTrackingLinkActive({ link: current, isActive: next, deps }).then((outcome) => {
        if (outcome === 'busy') return;
        announce(
          translate(language, outcome === 'done' ? (next ? 'links.announce.activated' : 'links.announce.disabled') : TOGGLE_FAILURE[outcome]),
          outcome === 'done' ? 'neutral' : 'error',
          outcome === 'done' ? 'quiet' : 'toast',
        );
        if (outcome === 'done') impact('light');
      });
    },
    [admitTap, announce, deps, language],
  );

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const remove = useCallback(
    async (current: MyTrackingLink) => {
      setDeleting(true);
      const outcome = await performDeleteTrackingLink({ link: current, deps });
      setDeleting(false);
      setConfirming(false);
      if (outcome === 'done') {
        navigate(href('myTrackingLinks'), true);
        return;
      }
      announce(outcome === 'offline' ? translate(language, 'links.announce.offline') : translateLinkFamilies(language, 'linkFamilies.announce.deleteFailed'), 'error');
    },
    [announce, deps, language],
  );

  const [editing, setEditing] = useState(false);
  const [showingCode, setShowingCode] = useState(false);
  const save = useCallback(
    (current: MyTrackingLink, patch: TrackingLinkPatch) => {
      setEditing(false);
      void performUpdateTrackingLink({ link: current, patch, deps }).then((outcome) =>
        announce(
          outcome === 'offline' ? translate(language, 'links.announce.offline') : translateLinkFamilies(language, SAVE_ANNOUNCE[outcome]),
          outcome === 'failed' || outcome === 'offline' ? 'error' : 'neutral',
        ),
      );
    },
    [announce, deps, language],
  );

  const title = link === undefined ? translateLinkFamilies(language, 'links.hub.tracking.title') : trackingDisplayNameOf(link);
  const served = stats.data ?? null;
  const now = useMemo(() => new Date(), []);

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <LinksHeader language={language} back="myTrackingLinks" backLabel={translateLinkFamilies(language, 'linkFamilies.tracking.back')} title={title} />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <div className="mx-auto grid max-w-xl gap-5 pb-24 pt-2">
          {online ? null : <LinksOfflineNotice language={language} />}
          {link !== undefined ? (
            <>
              <DetailHero
                tint={TRACKING_TINT}
                active={link.isActive}
                glyph={<LinksGlyph name="chartLine" size={26} />}
                title={trackingDisplayNameOf(link)}
                address={trackingLinkUrl(sharing.origin, link.token).replace(/^https?:\/\//u, '')}
                chips={[link.campaign, link.source, link.medium].filter((chip): chip is string => chip !== null)}
                status={statusLabel(language, link.isActive)}
              />
              <DetailActions
                actions={[
                  {
                    name: 'copy',
                    label: translate(language, sharing.copiedId === link.token ? 'links.detail.copied' : 'links.detail.copy'),
                    glyph: <CopyActionGlyph copied={sharing.copiedId === link.token} size={22} />,
                    tint: TRACKING_TINT,
                    onClick: () => sharing.copy(link.token, trackingLinkUrl(sharing.origin, link.token)),
                  },
                  { name: 'qr', label: translateLinkFamilies(language, 'links.face.profile.code'), glyph: <LinksGlyph name="qrCode" size={22} />, tint: TRACKING_TINT, onClick: () => setShowingCode(true) },
                  {
                    name: 'share',
                    label: translate(language, 'links.detail.share'),
                    glyph: <LinksGlyph name="export" size={22} />,
                    tint: TRACKING_TINT,
                    onClick: () => sharing.share(trackingDisplayNameOf(link), trackingLinkUrl(sharing.origin, link.token)),
                  },
                  { name: 'edit', label: translateLinkFamilies(language, 'linkFamilies.edit'), glyph: <LinksGlyph name="pencilSimple" size={22} />, tint: TRACKING_TINT, onClick: () => setEditing(true), disabled: !online },
                ]}
              />
              <LinkActiveRow language={language} isActive={link.isActive} tint={TRACKING_TINT} inactiveHint={translateLinkFamilies(language, 'linkFamilies.tracking.inactiveHint')} disabled={!online} onToggle={() => toggle(link)} />
              <TrackingFigures language={language} link={link} stats={served} isLoading={stats.isPending} />
              <TrackingClicksChart language={language} clicks={clicks.data ?? []} lastClickedAt={link.lastClickedAt} isLoading={clicks.isPending && clicks.data === undefined} isError={clicks.isError && clicks.data === undefined} now={now} />
              <LinksSectionStates
                language={language}
                name="breakdowns"
                isPending={stats.isPending}
                isError={stats.isError && served === null}
                hasData={served !== null && served.totalClicks > 0}
                aspect={3.2}
                onRetry={() => void stats.refetch()}
              >
                {served === null ? null : (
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
                )}
              </LinksSectionStates>
              <LinksSectionStates
                language={language}
                name="recent-clicks"
                isPending={clicks.isPending}
                isError={clicks.isError && clicks.data === undefined}
                hasData={clicks.data !== undefined && clicks.data.length > 0}
                onRetry={() => void clicks.refetch()}
              >
                <FamilySection id="tracking-recent-title" title={translateLinkFamilies(language, 'linkFamilies.tracking.recent')}>
                  <RecentClicks language={language} clicks={clicks.data ?? []} />
                </FamilySection>
              </LinksSectionStates>
              <FamilySection id="tracking-utm-title" title={translateLinkFamilies(language, 'linkFamilies.tracking.utm')}>
                <InfoList rows={utmRows(language, link)} />
              </FamilySection>
              <LinkDeleteButton label={translateLinkFamilies(language, 'linkFamilies.delete')} disabled={!online} marker="data-tracking-delete" onPress={() => setConfirming(true)} />
              {showingCode ? <LinksCodeSheet language={language} url={trackingLinkUrl(sharing.origin, link.token)} label={trackingDisplayNameOf(link)} onClose={() => setShowingCode(false)} /> : null}
              {editing ? <TrackingLinkEditSheet language={language} link={link} onSave={(patch) => save(link, patch)} onClose={() => setEditing(false)} /> : null}
              {confirming ? (
                <ConfirmDialog
                  name="deleteTrackingLink"
                  title={translateLinkFamilies(language, 'linkFamilies.tracking.delete.title')}
                  body={translateLinkFamilies(language, 'linkFamilies.tracking.delete.body')}
                  cancelLabel={translateLinkFamilies(language, 'linkFamilies.cancel')}
                  confirmLabel={translateLinkFamilies(language, 'linkFamilies.delete')}
                  tone="destructive"
                  busy={deleting}
                  onConfirm={() => void remove(link)}
                  onCancel={() => setConfirming(false)}
                />
              ) : null}
            </>
          ) : state === 'refused' ? (
            <FamilyRefused language={language} back={{ to: 'myTrackingLinks', label: translateLinkFamilies(language, 'linkFamilies.tracking.back') }} />
          ) : state === 'error' ? (
            <LinksLoadError language={language} onRetry={() => void (list.data === undefined ? list.refetch() : list.fetchNextPage())} />
          ) : (
            <DetailSkeleton label={translate(language, 'links.detail.loading')} />
          )}
        </div>
      </main>
      <LiveAnnouncement text={sharing.announcer.text} tone={sharing.announcer.tone} quiet={sharing.announcer.quiet} marker="links" />
    </div>
  );
}
