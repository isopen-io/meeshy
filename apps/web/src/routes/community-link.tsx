import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import { MeeshyButton } from '@/components/kit/meeshy-button';
import { LiveAnnouncement } from '@/components/live-announcement';
import { Sheet } from '@/components/sheet';
import { performSetCommunityJoinLinkPaused, type CommunityJoinLinkDeps } from '@/lib/api/community-join-link';
import { performSetCommunityLinkPrivate } from '@/lib/api/community-link-privacy';
import { communityLinksQueryOptions, communityLinkUrl, findCommunityLink, type CommunityLink } from '@/lib/api/community-links';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { LinkFamilyOutcome } from '@/lib/api/link-family-actions';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { copyLinkText } from '@/lib/links/link-copy';
import { useUrlSharing } from '@/lib/links/use-url-sharing';
import { portailDuNavigateur } from '@/lib/view/invitation';
import { useOnline } from '@/lib/net/online';
import { useParams } from '@/lib/router';
import { COMMUNITY_TINT, DetailActions, DetailHero, DetailSkeleton, FamilyRefused, FamilySection, InfoList, type DetailAction, type InfoRow } from '@/routes/link-families-parts';
import { CopyActionGlyph, LinksGlyph, LinksHeader, LinksLoadError, LinksMoreButton, LinksOfflineNotice, statusLabel } from '@/routes/links-parts';
import { useTapGate } from '@/lib/view/tap-gate';
import { membersLabel, roleLabel, visibilityLabel } from '@/routes/community-links';
import { LinkActiveRow } from '@/routes/links-active-row';
import { LinksCodeSheet } from '@/routes/links-code-sheet';
import { href, Link, navigate } from '@/routes/route-table';
import { impact, success, warning } from '@/lib/view/haptics';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';

/**
 * **LE LIEN D'UNE COMMUNAUTÉ** (#6410) — miroir `CommunityLinkDetailView.swift` :
 * carte d'en-tête, rangée d'actions (copier, QR, partager, modifier), la ligne
 * « rôle · membres › » qui ouvre la communauté, puis la date de création.
 *
 * **Le lien d'entrée se met en pause** (#20255, passerelle #19661) : quand la
 * liste sert `joinLinkPaused`, l'en-tête dit « Actif » ou « Inactif » et
 * l'interrupteur « Actif » sous le billet porte la bascule, optimiste avec retour arrière — même geste que la
 * fiche d'un lien de suivi. Seules les arrivées PAR LE LIEN s'arrêtent ; la
 * communauté et ses membres n'en dépendent pas. Une passerelle qui ne sert pas
 * l'état n'offre aucune bascule (rien n'est inventé).
 *
 * **La communauté se lit dans la liste de SES communautés administrées** :
 * une communauté dont il n'est que membre, ou celle d'un autre, rend le refus —
 * aucune lecture par identifiant n'est faite ici.
 */

export function communityInfoRows(language: InterfaceLanguage, link: CommunityLink): readonly InfoRow[] {
  return [
    ...(link.createdAt === null
      ? []
      : [{ key: 'createdAt', label: translate(language, 'links.detail.createdAt'), value: new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(link.createdAt)) }]),
  ];
}

const canEditCommunity = (link: CommunityLink): boolean => link.role === 'admin' || link.role === 'moderator';

export const communityEditAction = (language: InterfaceLanguage, link: CommunityLink, onEdit: () => void): DetailAction => ({
  name: 'edit',
  label: translateLinkFamilies(language, 'linkFamilies.edit'),
  glyph: <LinksGlyph name="pencilSimple" size={22} />,
  tint: COMMUNITY_TINT,
  disabled: !canEditCommunity(link),
  onClick: onEdit,
});

/** Miroir de la ligne du billet d'iOS (« Tu l'animes · 342 membres › ») : ouvrir la communauté passe par elle. */
export function CommunityOpenRow({ language, link }: { readonly language: InterfaceLanguage; readonly link: CommunityLink }) {
  const facts = [roleLabel(language, link), ...(link.memberCount === null ? [] : [membersLabel(language, link.memberCount)])];
  return (
    <Link
      to="community"
      params={{ community: link.id }}
      data-community-open=""
      onClick={() => impact('light')}
      className={`${PRESS_FEEDBACK} flex items-center gap-3 rounded-card px-4 text-body font-semibold focus-visible:outline-2`}
      style={{ minHeight: 44, backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)', outlineColor: COMMUNITY_TINT }}
    >
      <span className="min-w-0 flex-1 truncate">{facts.join(' · ')}</span>
      <span aria-hidden="true" style={{ color: 'var(--color-ios-ink-2)' }}>
        <LinksGlyph name="caretRight" size={16} />
      </span>
    </Link>
  );
}

const TOGGLE_FAILURE: Readonly<Record<Exclude<LinkFamilyOutcome, 'done' | 'busy'>, InterfaceCatalogKey>> = {
  offline: 'links.announce.offline',
  failed: 'links.announce.toggleFailed',
};

export default function CommunityLinkScreen() {
  const { community } = useParams<'/links/communities/$community'>();
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const list = useQuery({ ...communityLinksQueryOptions(apiDeps), enabled: apiDeps.source === 'fixtures' || signedIn }, appQueryClient);
  const sharing = useUrlSharing(language, { confirmation: 'inline' });
  const { announce } = sharing.announcer;
  const link = findCommunityLink(list.data, community);
  const deps: CommunityJoinLinkDeps = useMemo(() => ({ ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine }), []);
  const admitTap = useTapGate();
  const toggle = useCallback(
    (current: CommunityLink) => {
      if (!admitTap() || current.joinLinkPaused === null) return;
      const paused = !current.joinLinkPaused;
      void performSetCommunityJoinLinkPaused({ link: current, paused, deps }).then((outcome) => {
        if (outcome === 'busy') return;
        announce(
          translate(language, outcome === 'done' ? (paused ? 'links.announce.disabled' : 'links.announce.activated') : TOGGLE_FAILURE[outcome]),
          outcome === 'done' ? 'neutral' : 'error',
          outcome === 'done' ? 'quiet' : 'toast',
        );
        if (outcome !== 'done') warning();
      });
    },
    [admitTap, announce, deps, language],
  );
  const [showingCode, setShowingCode] = useState(false);
  const [showingMore, setShowingMore] = useState(false);
  const copyIdentifier = useCallback(
    (current: CommunityLink) => {
      setShowingMore(false);
      void copyLinkText(current.identifier, portailDuNavigateur()).then((outcome) =>
        outcome === 'copied'
          ? announce(translateLinkFamilies(language, 'linkFamilies.community.identifierCopied'))
          : announce(translate(language, 'links.announce.copyFailed'), 'error'),
      );
    },
    [announce, language],
  );
  const setPrivate = useCallback(
    (current: CommunityLink) => {
      if (!admitTap()) return;
      void performSetCommunityLinkPrivate({ link: current, isPrivate: !current.isPrivate, deps }).then((outcome) => {
        if (outcome === 'busy') return;
        if (outcome === 'done') {
          success();
          return;
        }
        announce(translate(language, TOGGLE_FAILURE[outcome]), 'error');
      });
    },
    [admitTap, announce, deps, language],
  );
  const title = translateLinkFamilies(language, 'linkFamilies.community.detailTitle');

  const content = (() => {
    if (link !== undefined) {
      const url = communityLinkUrl(sharing.origin, link.identifier);
      const infoRows = communityInfoRows(language, link);
      return (
        <>
          <DetailHero
            tint={COMMUNITY_TINT}
            active={link.joinLinkPaused !== true}
            glyph={<LinksGlyph name="usersThree" size={28} />}
            title={link.name}
            address={url.replace(/^https?:\/\//u, '')}
            chips={[visibilityLabel(language, link)]}
            status={link.joinLinkPaused === null ? null : statusLabel(language, !link.joinLinkPaused)}
          />
          <CommunityOpenRow language={language} link={link} />
          <DetailActions
            actions={[
              {
                name: 'copy',
                label: translate(language, sharing.copiedId === link.id ? 'links.detail.copied' : 'links.detail.copy'),
                glyph: <CopyActionGlyph copied={sharing.copiedId === link.id} size={22} />,
                tint: COMMUNITY_TINT,
                onClick: () => sharing.copy(link.id, url),
              },
              { name: 'qr', label: translateLinkFamilies(language, 'links.face.profile.code'), glyph: <LinksGlyph name="qrCode" size={22} />, tint: COMMUNITY_TINT, onClick: () => setShowingCode(true) },
              { name: 'share', label: translate(language, 'links.detail.share'), glyph: <LinksGlyph name="export" size={22} />, tint: COMMUNITY_TINT, onClick: () => sharing.share(link.name, url) },
              communityEditAction(language, link, () => navigate(href('communitySettings', { community: link.id }))),
            ]}
          />
          {link.joinLinkPaused === null ? null : (
            <LinkActiveRow language={language} isActive={!link.joinLinkPaused} tint={COMMUNITY_TINT} inactiveHint={translateLinkFamilies(language, 'linkFamilies.community.pausedHint')} disabled={!online} onToggle={() => toggle(link)} />
          )}
          {showingCode ? <LinksCodeSheet language={language} url={url} label={link.name} onClose={() => setShowingCode(false)} /> : null}
          {showingMore ? (
            <Sheet title={link.name} presentation="centered" bodyAs="div" dialogData={{ 'data-links-more-sheet': '' }} onClose={() => setShowingMore(false)}>
              <div className="px-4 pb-4 pt-1">
                <MeeshyButton
                  kind="outline"
                  width="fill"
                  title={translateLinkFamilies(language, 'linkFamilies.community.copyIdentifier')}
                  glyph={<LinksGlyph name="copy" size={18} />}
                  onPress={() => copyIdentifier(link)}
                  data={{ 'data-links-more-action': 'copy-identifier' }}
                />
              </div>
            </Sheet>
          ) : null}
          {infoRows.length === 0 ? null : (
            <FamilySection id="community-info-title" title={translate(language, 'links.detail.info')}>
              <InfoList rows={infoRows} />
            </FamilySection>
          )}
          <MeeshyButton
            kind="outline"
            isDestructive={!link.isPrivate}
            width="fill"
            title={translateLinkFamilies(language, link.isPrivate ? 'linkFamilies.community.reopenEntries' : 'linkFamilies.community.closeEntries')}
            glyph={<LinksGlyph name={link.isPrivate ? 'playCircle' : 'pauseCircle'} size={18} />}
            disabled={!online}
            onPress={() => setPrivate(link)}
            data={{ 'data-community-entries': link.isPrivate ? 'closed' : 'open' }}
          />
        </>
      );
    }
    if (list.data !== undefined) return <FamilyRefused language={language} back={{ to: 'communityLinks', label: translateLinkFamilies(language, 'linkFamilies.community.back') }} />;
    if (list.isError) return <LinksLoadError language={language} retrying={list.isFetching} onRetry={() => void list.refetch()} />;
    return <DetailSkeleton label={translate(language, 'links.detail.loading')} />;
  })();

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <LinksHeader
        language={language}
        back="communityLinks"
        backLabel={translateLinkFamilies(language, 'linkFamilies.community.back')}
        title={title}
        more={link === undefined ? undefined : <LinksMoreButton label={translateLinkFamilies(language, 'linkFamilies.more')} onPress={() => setShowingMore(true)} />}
      />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <div className="mx-auto grid max-w-xl gap-5 pb-24 pt-2">
          {online ? null : <LinksOfflineNotice language={language} />}
          {content}
        </div>
      </main>
      <LiveAnnouncement text={sharing.announcer.text} tone={sharing.announcer.tone} quiet={sharing.announcer.quiet} marker="links" />
    </div>
  );
}
