import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import { performSetCommunityJoinLinkPaused, type CommunityJoinLinkDeps } from '@/lib/api/community-join-link';
import { communityLinksQueryOptions, communityLinkUrl, findCommunityLink, type CommunityLink } from '@/lib/api/community-links';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { LinkFamilyOutcome } from '@/lib/api/link-family-actions';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useUrlSharing } from '@/lib/links/use-url-sharing';
import { useOnline } from '@/lib/net/online';
import { useParams } from '@/lib/router';
import { COMMUNITY_TINT, DetailActions, DetailHero, DetailSkeleton, FamilyRefused, FamilySection, InfoList, type DetailAction, type InfoRow } from '@/routes/link-families-parts';
import { LinksAnnouncement, LinksGlyph, LinksHeader, LinksLoadError, LinksOfflineNotice, statusLabel } from '@/routes/links-parts';
import { useTapGate } from '@/lib/view/tap-gate';
import { membersLabel, roleLabel, visibilityLabel } from '@/routes/community-links';
import { LinksCodeSheet } from '@/routes/links-code-sheet';
import { Glyph } from '@/components/glyph';
import { PopOn } from '@/components/toggle-pop';
import { MeeshyToggleRow } from '@/components/kit/meeshy-toggle-row';
import { SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { Link } from '@/routes/route-table';

/**
 * **LE LIEN D'UNE COMMUNAUTÉ** (#6410) — miroir `CommunityLinkDetailView.swift` :
 * carte d'en-tête, barre d'actions (copier, partager, ouvrir la communauté),
 * puis les informations que l'en-tête ne porte pas déjà : membres, création.
 *
 * **Le lien d'entrée se met en pause** (#20255, passerelle #19661) : quand la
 * liste sert `joinLinkPaused`, l'en-tête dit « Actif » ou « Inactif » et la
 * barre porte la bascule, optimiste avec retour arrière — même geste que la
 * fiche d'un lien de suivi. Seules les arrivées PAR LE LIEN s'arrêtent ; la
 * communauté et ses membres n'en dépendent pas. Une passerelle qui ne sert pas
 * l'état n'offre aucune bascule (rien n'est inventé).
 *
 * **La communauté se lit dans la liste de SES communautés administrées** :
 * une communauté dont il n'est que membre, ou celle d'un autre, rend le refus —
 * aucune lecture par identifiant n'est faite ici.
 */

export function communityInfoRows(language: InterfaceLanguage, link: CommunityLink): readonly InfoRow[] {
  return link.createdAt === null
    ? []
    : [{ key: 'createdAt', label: translate(language, 'links.detail.createdAt'), value: new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(link.createdAt)) }];
}

const TOGGLE_FAILURE: Readonly<Record<Exclude<LinkFamilyOutcome, 'done' | 'busy'>, InterfaceCatalogKey>> = {
  offline: 'links.announce.offline',
  failed: 'links.announce.toggleFailed',
};

/** La barre de la fiche, miroir de `CommunityLinkDetailView.actionsBar` : Copier · QR · Partager. */
export function communityLinkActions(
  language: InterfaceLanguage,
  { copied, onCopy, onCode, onShare }: { readonly copied: boolean; readonly onCopy: () => void; readonly onCode: () => void; readonly onShare: () => void },
): readonly DetailAction[] {
  return [
    {
      name: 'copy',
      label: translate(language, copied ? 'links.detail.copied' : 'links.detail.copy'),
      glyph: (
        <PopOn value={copied} className="inline-grid">
          {copied ? <Glyph name="check" size={20} /> : <LinksGlyph name="copy" size={20} />}
        </PopOn>
      ),
      tint: copied ? 'var(--color-success)' : COMMUNITY_TINT,
      onClick: onCopy,
    },
    { name: 'qr', label: translateLinkFamilies(language, 'links.face.profile.code'), glyph: <LinksGlyph name="qrCode" size={20} />, tint: COMMUNITY_TINT, onClick: onCode },
    { name: 'share', label: translate(language, 'links.detail.share'), glyph: <LinksGlyph name="export" size={20} />, tint: COMMUNITY_TINT, onClick: onShare },
  ];
}

/** « Tu l'animes · N membres › » d'iOS : la communauté s'ouvre par sa ligne, qui dit le rôle du lecteur et le nombre de membres. */
export function CommunityLinkOpenRow({ language, link }: { readonly language: InterfaceLanguage; readonly link: CommunityLink }) {
  const facts = [roleLabel(language, link), ...(link.memberCount === null ? [] : [membersLabel(language, link.memberCount)])].join(' · ');
  return (
    <Link
      to="community"
      params={{ community: link.id }}
      aria-label={`${translateLinkFamilies(language, 'linkFamilies.community.open')} — ${facts}`}
      data-community-link-open
      className={`${PRESS_FEEDBACK} flex items-center gap-3 rounded-card px-3.5 text-body font-semibold focus-visible:outline-2 focus-visible:outline-offset-2`}
      style={{ ...SECTION_CARD_STYLE, minHeight: 52, color: SECTION_INK, outlineColor: 'var(--color-ios-brand)' }}
    >
      <span aria-hidden="true" style={{ color: COMMUNITY_TINT }}>
        <LinksGlyph name="usersThree" size={18} />
      </span>
      <span className="min-w-0 flex-1 truncate">{facts}</span>
      <span aria-hidden="true" style={{ color: SECTION_INK_2 }}>
        <LinksGlyph name="caretRight" size={14} />
      </span>
    </Link>
  );
}

/** La pause du lien d'entrée (#20255), en rangée « Actif » du kit sous la barre ; rien quand la passerelle ne sert pas l'état. */
export function JoinLinkActiveRow({ language, link, onToggle }: { readonly language: InterfaceLanguage; readonly link: CommunityLink; readonly onToggle: () => void }) {
  if (link.joinLinkPaused === null) return null;
  return (
    <div className="overflow-hidden rounded-card" style={SECTION_CARD_STYLE}>
      <MeeshyToggleRow
        title={statusLabel(language, true)}
        leading={<LinksGlyph name={link.joinLinkPaused ? 'pauseCircle' : 'playCircle'} size={18} />}
        accessory={{ type: 'toggle', isOn: !link.joinLinkPaused }}
        tone="theme"
        data={{ 'data-community-link-active': '' }}
        onAction={onToggle}
      />
    </div>
  );
}

export default function CommunityLinkScreen() {
  const { community } = useParams<'/links/communities/$community'>();
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  const list = useQuery({ ...communityLinksQueryOptions(apiDeps), enabled: apiDeps.source === 'fixtures' || signedIn }, appQueryClient);
  const sharing = useUrlSharing(language);
  const { announce } = sharing.announcer;
  const link = findCommunityLink(list.data, community);
  const deps: CommunityJoinLinkDeps = useMemo(() => ({ ...apiDeps, queryClient: appQueryClient, isOnline: () => navigator.onLine }), []);
  const admitTap = useTapGate();
  const [codeOpen, setCodeOpen] = useState(false);
  const toggle = useCallback(
    (current: CommunityLink) => {
      if (!admitTap() || current.joinLinkPaused === null) return;
      const paused = !current.joinLinkPaused;
      void performSetCommunityJoinLinkPaused({ link: current, paused, deps }).then((outcome) => {
        if (outcome === 'busy') return;
        announce(translate(language, outcome === 'done' ? (paused ? 'links.announce.disabled' : 'links.announce.activated') : TOGGLE_FAILURE[outcome]));
      });
    },
    [admitTap, announce, deps, language],
  );
  const title = link === undefined ? translateLinkFamilies(language, 'links.hub.community.title') : link.name;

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
            status={null}
          />
          <CommunityLinkOpenRow language={language} link={link} />
          <DetailActions
            actions={communityLinkActions(language, {
              copied: sharing.copiedId === link.id,
              onCopy: () => sharing.copy(link.id, url),
              onCode: () => setCodeOpen(true),
              onShare: () => sharing.share(link.name, url),
            })}
          />
          <JoinLinkActiveRow language={language} link={link} onToggle={() => toggle(link)} />
          {infoRows.length === 0 ? null : (
            <FamilySection id="community-info-title" title={translate(language, 'links.detail.info')}>
              <InfoList rows={infoRows} />
            </FamilySection>
          )}
        </>
      );
    }
    if (list.data !== undefined) return <FamilyRefused language={language} back={{ to: 'communityLinks', label: translateLinkFamilies(language, 'linkFamilies.community.back') }} />;
    if (list.isError) return <LinksLoadError language={language} onRetry={() => void list.refetch()} />;
    return <DetailSkeleton label={translate(language, 'links.detail.loading')} />;
  })();

  return (
    <div className="flex h-dvh flex-col overflow-hidden pt-safe" lang={language} dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <LinksHeader language={language} back="communityLinks" backLabel={translateLinkFamilies(language, 'linkFamilies.community.back')} title={title} />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <div className="mx-auto grid max-w-xl gap-5 pb-24 pt-2">
          {online ? null : <LinksOfflineNotice language={language} />}
          {content}
        </div>
      </main>
      {link !== undefined && codeOpen ? (
        <LinksCodeSheet language={language} url={communityLinkUrl(sharing.origin, link.identifier)} label={translateLinkFamilies(language, 'linkFamilies.community.codeLabel')} onClose={() => setCodeOpen(false)} />
      ) : null}
      <LinksAnnouncement text={sharing.announcer.text} />
    </div>
  );
}
