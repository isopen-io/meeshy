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
import { takeCreatedAndCopied } from '@/lib/links/created-notice';
import { useOnline } from '@/lib/net/online';
import { useParams } from '@/lib/router';
import { success, warning } from '@/lib/view/haptics';
import { leaveToOriginOnceClosed } from '@/lib/view/header-back';
import { useTapGate } from '@/lib/view/tap-gate';
import {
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
import { TrackingMeasures } from '@/routes/tracking-link-measures';
import { LinksCodeSheet } from '@/routes/links-code-sheet';
import { TrackingLinkEditSheet } from '@/routes/my-tracking-link-edit';
import { href } from '@/routes/route-table';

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

const formatDate = (language: InterfaceLanguage, iso: string): string =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

const findTrackingLink = (data: { readonly pages: readonly TrackingLinksPage[] } | undefined, token: string): MyTrackingLink | undefined =>
  data?.pages.flatMap((page) => page.links).find((link) => link.token === token);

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
  /* Supprimé, le lien quitte le cache avant la réponse : la fiche se peint depuis lui jusqu'à l'issue (#18332). */
  const [removing, setRemoving] = useState<MyTrackingLink | null>(null);
  const link = findTrackingLink(list.data, token) ?? removing ?? undefined;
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
  const createdId = link === undefined ? null : link.token;
  useEffect(() => {
    if (createdId !== null && takeCreatedAndCopied(createdId)) announce(translateLinkFamilies(language, 'linkFamilies.announce.createdCopied'), 'neutral');
  }, [announce, createdId, language]);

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
        if (outcome !== 'done') warning();
      });
    },
    [admitTap, announce, deps, language],
  );

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const remove = useCallback(
    async (current: MyTrackingLink) => {
      setDeleting(true);
      setRemoving(current);
      const outcome = await performDeleteTrackingLink({ link: current, deps });
      setDeleting(false);
      setConfirming(false);
      if (outcome === 'done') {
        leaveToOriginOnceClosed(href('myTrackingLinks'));
        return;
      }
      setRemoving(null);
      announce(outcome === 'offline' ? translate(language, 'links.announce.offline') : translateLinkFamilies(language, 'linkFamilies.announce.deleteFailed'), 'error');
    },
    [announce, deps, language],
  );

  const [editing, setEditing] = useState(false);
  const [showingCode, setShowingCode] = useState(false);
  const save = useCallback(
    (current: MyTrackingLink, patch: TrackingLinkPatch) => {
      setEditing(false);
      void performUpdateTrackingLink({ link: current, patch, deps }).then((outcome) => {
        if (outcome === 'done') success();
        if (outcome === 'failed' || outcome === 'offline') warning();
        announce(
          outcome === 'offline' ? translate(language, 'links.announce.offline') : translateLinkFamilies(language, SAVE_ANNOUNCE[outcome]),
          outcome === 'failed' || outcome === 'offline' ? 'error' : 'neutral',
        );
      });
    },
    [announce, deps, language],
  );

  const title = link === undefined ? translateLinkFamilies(language, 'links.hub.tracking.title') : trackingDisplayNameOf(link);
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
              <TrackingMeasures language={language} link={link} stats={stats} clicks={clicks} now={now} />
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
            <LinksLoadError language={language} retrying={list.isFetching} onRetry={() => void (list.data === undefined ? list.refetch() : list.fetchNextPage())} />
          ) : (
            <DetailSkeleton label={translate(language, 'links.detail.loading')} />
          )}
        </div>
      </main>
      <LiveAnnouncement text={sharing.announcer.text} tone={sharing.announcer.tone} quiet={sharing.announcer.quiet} marker="links" />
    </div>
  );
}
