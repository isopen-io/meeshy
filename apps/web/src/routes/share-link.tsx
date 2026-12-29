import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand/react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { Sheet } from '@/components/sheet';
import { LiveAnnouncement } from '@/components/live-announcement';
import { apiDeps } from '@/lib/api/deps';
import {
  performDeleteShareLink,
  performResetShareLinkUses,
  performSetShareLinkActive,
  performUpdateShareLink,
  type LinkActionDeps,
  type ShareLinkActionOutcome,
  type ShareLinkUpdateOutcome,
} from '@/lib/api/link-actions';
import { shareLinkStatsQueryOptions } from '@/lib/api/link-stats';
import { shareLinksQueryOptions, type MyShareLink, type ShareLinkPatch } from '@/lib/api/links';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { translate } from '@/lib/i18n-catalog';
import { translateInvite } from '@/lib/i18n-invite-catalog';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useLinkSharing } from '@/lib/links/use-link-sharing';
import { canReactivate, displayNameOf, findShareLink, joinUrlOf, shareLinkDetailState } from '@/lib/links/view';
import { takeCreatedAndCopied } from '@/lib/links/created-notice';
import { useOnline } from '@/lib/net/online';
import { useParams } from '@/lib/router';
import { impact, success, warning } from '@/lib/view/haptics';
import { leaveToOriginOnceClosed } from '@/lib/view/header-back';
import { useTapGate } from '@/lib/view/tap-gate';
import { useTopModalHost } from '@/lib/view/top-modal-host';
import { LinksGlyph, LinksHeader, LinksLoadError, LinksMoreButton, LinksOfflineNotice, SHARE_TINT, ShareLinkDetailSkeleton, ShareLinkRefused } from '@/routes/links-parts';
import { LinkActiveRow } from '@/routes/links-active-row';
import { LinksCodeSheet } from '@/routes/links-code-sheet';
import { href } from '@/routes/route-table';
import { LinkConfiguration, useShareLinkEditing } from '@/routes/share-link-configuration';
import { InviteLinkCard, LinkBreadcrumb, ShareLinkEntries, ShareLinkResetUses } from '@/routes/share-link-detail-parts';
import { ShareLinkMeasures } from '@/routes/share-link-measures';

/**
 * **LA PAGE DU CRÉATEUR D'UN LIEN D'INVITATION** (#7797, maquette validée) —
 * détails ET édition, ouverte depuis Liens › Liens de conversation › le lien.
 *
 * Une colonne centrée à toutes les largeurs, empilement iOS
 * (`ShareLinkDetailView`) : carte du lien et sa rangée Copier · QR · Partager ·
 * Modifier, interrupteur « Actif », Visites / Arrivées / Sans compte, langues
 * des arrivants, arrivés récemment, configuration en lecture. Le « ⋯ » de
 * l'en-tête range Supprimer ; Modifier ouvre le formulaire dans une fiche.
 * La page se titre par sa FAMILLE, le billet nomme le lien.
 *
 * **Le lien se lit dans la liste de SES liens, jamais par identifiant
 * public** (D-63) : ouvert depuis la liste, il se peint sans attendre ; ouvert
 * par une adresse directe, les pages se chargent jusqu'à trouver son `linkId`.
 * Un lien d'un autre compte n'est dans aucune page : il rend le refus.
 *
 * **Cache d'abord, partout.** Le lien vient du cache persisté de la liste, les
 * statistiques du leur (`link-stats.ts`) : aucune roue sur un cache non vide,
 * et une statistique que la passerelle ne sert pas encore se dessine « — ».
 * Une ligne lue avant `?expand=policy` (cache d'avant #7797) se relit une fois
 * en silence pour gagner sa politique.
 *
 * **Enregistrer, Désactiver et Supprimer sont optimistes**, avec retour arrière
 * (`link-actions.ts`).
 */

type ToggleKey = 'links.announce.offline' | 'links.announce.toggleFailed';
const TOGGLE_FAILURE: Readonly<Record<Exclude<ShareLinkActionOutcome, 'done' | 'busy'>, ToggleKey>> = {
  offline: 'links.announce.offline',
  failed: 'links.announce.toggleFailed',
};

const SAVE_ANNOUNCE = { done: 'linkDetail.announce.saved' } as const satisfies Readonly<Partial<Record<ShareLinkUpdateOutcome, string>>>;

export default function ShareLinkScreen() {
  const { link: linkId } = useParams<'/links/share/$link'>();
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const enabled = apiDeps.source === 'fixtures' || signedIn;
  const list = useInfiniteQuery({ ...shareLinksQueryOptions(apiDeps), enabled }, appQueryClient);
  const stats = useQuery({ ...shareLinkStatsQueryOptions(apiDeps, linkId), enabled }, appQueryClient);
  const sharing = useLinkSharing(language, { confirmation: 'inline' });
  const { announce } = sharing.announcer;
  /* Supprimé, le lien quitte le cache avant la réponse : la fiche se peint depuis lui jusqu'à l'issue (#18332). */
  const [removing, setRemoving] = useState<MyShareLink | null>(null);
  const link = findShareLink(list.data, linkId) ?? removing ?? undefined;
  const state = shareLinkDetailState({
    found: link !== undefined,
    loaded: list.data !== undefined,
    hasNextPage: list.hasNextPage,
    isFetchingNextPage: list.isFetchingNextPage,
    isError: list.isError,
  });

  const { fetchNextPage, refetch } = list;
  useEffect(() => {
    if (state === 'searching') void fetchNextPage();
  }, [state, fetchNextPage]);

  const missingPolicy = link !== undefined && link.policy === null;
  useEffect(() => {
    if (missingPolicy && online) void refetch();
  }, [missingPolicy, online, refetch]);

  const deps: LinkActionDeps = useMemo(() => ({ ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine }), []);
  const createdId = link === undefined ? null : link.linkId;
  useEffect(() => {
    if (createdId !== null && takeCreatedAndCopied(createdId)) announce(translateLinkFamilies(language, 'linkFamilies.announce.createdCopied'), 'neutral');
  }, [announce, createdId, language]);

  const admitTap = useTapGate();
  const toggle = useCallback(
    (current: MyShareLink) => {
      if (!admitTap()) return;
      const next = !current.isActive;
      void performSetShareLinkActive({ link: current, isActive: next, deps }).then((outcome) => {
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

  const save = useCallback(
    async (current: MyShareLink, patch: ShareLinkPatch): Promise<ShareLinkUpdateOutcome> => {
      const outcome = await performUpdateShareLink({ link: current, patch, deps });
      if (outcome === 'done') announce(translateInvite(language, SAVE_ANNOUNCE.done), 'neutral');
      return outcome;
    },
    [announce, deps, language],
  );

  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const remove = useCallback(
    async (current: MyShareLink) => {
      setDeleting(true);
      setRemoving(current);
      const outcome = await performDeleteShareLink({ link: current, deps });
      setDeleting(false);
      setConfirming(false);
      if (outcome === 'done') {
        leaveToOriginOnceClosed(href('shareLinks'));
        return;
      }
      setRemoving(null);
      announce(translateInvite(language, outcome === 'offline' ? 'linkDetail.announce.offline' : 'linkDetail.announce.deleteFailed'), 'error');
    },
    [announce, deps, language],
  );

  const [resetting, setResetting] = useState(false);
  const resetUses = useCallback(
    (current: MyShareLink) => {
      setResetting(false);
      impact('light');
      void performResetShareLinkUses({ link: current, deps }).then((outcome) => {
        if (outcome === 'done') {
          success();
          announce(translateInvite(language, 'linkDetail.reset.done'), 'neutral');
          return;
        }
        warning();
        announce(translateInvite(language, outcome === 'offline' ? 'linkDetail.announce.offline' : 'linkDetail.announce.saveFailed'), 'error');
      });
    },
    [announce, deps, language],
  );

  const editing = useShareLinkEditing();
  const announcements = useTopModalHost();
  const [showingCode, setShowingCode] = useState(false);
  const [showingMore, setShowingMore] = useState(false);
  const now = new Date();
  const title = translateLinkFamilies(language, 'linkFamilies.share.detailTitle');
  const name = link === undefined ? title : displayNameOf(link);
  const moreLabel = translateLinkFamilies(language, 'linkFamilies.more');
  const more = link === undefined ? undefined : <LinksMoreButton label={moreLabel} onPress={() => setShowingMore(true)} />;

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <div className="md:hidden">
        <LinksHeader language={language} back="shareLinks" backLabel={translate(language, 'links.detail.back')} title={title} more={more} />
      </div>
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe md:px-10">
        <div className="mx-auto grid max-w-xl gap-5 pb-24 pt-2 md:gap-4 md:pt-7">
          <LinkBreadcrumb language={language} name={name} />
          <div className="hidden items-center justify-between gap-3 md:flex">
            <h1 className="text-screen font-extrabold tracking-tight" style={{ color: 'var(--color-ios-ink)' }}>
              {title}
            </h1>
            {more}
          </div>
          {online ? null : <LinksOfflineNotice language={language} />}
          {link !== undefined ? (
            <div data-share-link-layout className="grid gap-5">
              <div className="grid gap-3.5">
                <InviteLinkCard
                  language={language}
                  link={link}
                  url={joinUrlOf(link, sharing.origin)}
                  copied={sharing.copiedId === link.linkId}
                  onShare={() => sharing.share(link)}
                  onCopy={() => sharing.copy(link)}
                  onCode={() => setShowingCode(true)}
                  onEdit={editing.open}
                />
                <LinkActiveRow language={language} isActive={link.isActive} tint={SHARE_TINT} inactiveHint={canReactivate(link) ? translateLinkFamilies(language, 'linkFamilies.share.inactiveHint') : undefined} disabled={!online || !(link.isActive || canReactivate(link))} onToggle={() => toggle(link)} />
                <ShareLinkEntries language={language} link={link} now={now} />
                <LinkConfiguration
                  key={link.linkId}
                  language={language}
                  link={link}
                  policy={link.policy}
                  now={() => new Date()}
                  editing={editing.editing}
                  onClose={editing.close}
                  onSave={(patch) => save(link, patch)}
                  onToggleActive={() => toggle(link)}
                  onDelete={() => setConfirming(true)}
                />
                <ShareLinkMeasures language={language} link={link} stats={stats} now={now} />
                <ShareLinkResetUses language={language} link={link} disabled={!online} onPress={() => setResetting(true)} />
              </div>
              {/* **UNE SEULE CONFIRMATION, PARTOUT** (revue-correction #6149,
                  défaut majeur 2, issue #7858) — `ConfirmDelete` était la
                  TROISIÈME copie divergente, et la seule avec un rayon écrit
                  à la main. `busy` reste posé : cet écran attend encore la
                  réponse réseau avant de fermer (#6411). */}
              {showingCode ? <LinksCodeSheet language={language} url={joinUrlOf(link, sharing.origin)} label={displayNameOf(link)} onClose={() => setShowingCode(false)} /> : null}
              {showingMore ? (
                <Sheet title={displayNameOf(link)} presentation="centered" bodyAs="div" dialogData={{ 'data-links-more-sheet': '' }} onClose={() => setShowingMore(false)}>
                  <div className="px-4 pb-4 pt-1">
                    <MeeshyButton
                      kind="outline"
                      isDestructive
                      width="fill"
                      title={translateInvite(language, 'linkDetail.edit.delete')}
                      glyph={<LinksGlyph name="trash" size={18} />}
                      onPress={() => {
                        setShowingMore(false);
                        setConfirming(true);
                      }}
                      data={{ 'data-links-more-action': 'delete' }}
                    />
                  </div>
                </Sheet>
              ) : null}
              {resetting ? (
                <ConfirmDialog
                  name="resetShareLinkUses"
                  title={translateInvite(language, 'linkDetail.reset.action')}
                  body={translateInvite(language, 'linkDetail.reset.body')}
                  cancelLabel={translateInvite(language, 'linkDetail.delete.cancel')}
                  confirmLabel={translateInvite(language, 'linkDetail.reset.action')}
                  tone="default"
                  onConfirm={() => resetUses(link)}
                  onCancel={() => setResetting(false)}
                />
              ) : null}
              {confirming ? (
                <ConfirmDialog
                  name="deleteShareLink"
                  title={translateInvite(language, 'linkDetail.delete.title')}
                  body={translateInvite(language, 'linkDetail.delete.body')}
                  cancelLabel={translateInvite(language, 'linkDetail.delete.cancel')}
                  confirmLabel={translateInvite(language, 'linkDetail.delete.confirm')}
                  tone="destructive"
                  busy={deleting}
                  onConfirm={() => void remove(link)}
                  onCancel={() => setConfirming(false)}
                />
              ) : null}
            </div>
          ) : state === 'refused' ? (
            <ShareLinkRefused language={language} />
          ) : state === 'error' ? (
            <LinksLoadError language={language} retrying={list.isFetching} onRetry={() => void (list.data === undefined ? list.refetch() : list.fetchNextPage())} />
          ) : (
            <ShareLinkDetailSkeleton language={language} />
          )}
        </div>
      </main>
      {/* Dans la modale du dessus quand une fiche est ouverte : sous elle, un refus ne se lit ni ne s'entend. */}
      {createPortal(
        <LiveAnnouncement text={sharing.announcer.text} tone={sharing.announcer.tone} quiet={sharing.announcer.quiet} marker="links" anchoring="fixed" />,
        announcements,
      )}
    </div>
  );
}
