import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import { LiveAnnouncement } from '@/components/live-announcement';
import { VisitorVitrine } from '@/components/vitrine-preview';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { GameBannerOwnSlot, GameBannerVisitorSlot } from '@/components/game-profile-slots';
import { ProfileTabPanel, ProfileTabs, useProfileTab } from '@/components/profile-tabs';
import { ProfileOwnPositionHero } from '@/components/profile-own-position-hero';
import { ProfileSeeOnMapRow } from '@/components/profile-see-on-map';
import { sharedLocationSharingCenter } from '@/lib/shared-locations/shared-location-sharing-live';
import { ProfileFacePanel, ProfileFaces, useProfileFace } from '@/components/profile-faces';
import { CircleLadderCard, RelationLockedRows, RelationWriteAction } from '@/components/profile-relation-face';
import { ReportSheet } from '@/components/report-sheet';
import { apiDeps } from '@/lib/api/deps';
import { inCommonQueryOptions } from '@/lib/api/in-common';
import { sharedConversationsQueryOptions } from '@/lib/api/shared-conversations';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { profileFailureOf } from '@/lib/profile/failure';
import { safeNextPath } from '@/lib/session-guard';
import { userProfileTabs } from '@/lib/profile/tabs';
import { inCommonDigestOf } from '@/lib/profile/in-common';
import { circleLadderOf, relationActionsOf } from '@/lib/profile/relation-face';
import { useParams } from '@/lib/router';
import { openSendSheet } from '@/lib/send/send-sheet-store';
import { profileSendRequest } from '@/lib/view/profile-share';
import { usePostGesture } from '@/lib/view/use-post-gesture';
import { Link, href, navigate } from '@/routes/route-table';
import { callsAvailable } from '@/lib/calls/calls-availability';
import { ProfileCall } from '@/routes/user-profile-call';
import { ProfileConversationsSection } from '@/routes/user-profile-conversations';
import { useProfileController } from '@/routes/user-profile-controller';
import { ProfileHero } from '@/routes/user-profile-header';
import { ProfileInCommonSection } from '@/routes/user-profile-in-common';
import { ProfileLinksFace } from '@/routes/user-profile-links-face';
import { ProfileRelationRows, rowOffered } from '@/routes/user-profile-relation-rows';
import { useRelationCircleVerdict } from '@/routes/user-profile-circle-verdict';
import { ProfilePostsPanel } from '@/routes/user-profile-posts';
import {
  ProfileBlockedCard,
  ProfileRelationSection,
  ProfileSelfSection,
  ProfileStatsSection,
} from '@/routes/user-profile-sections';
import { ProfileBodySkeleton, ProfileFailureNotice, ProfileOfflineBanner, ProfileSkeleton } from '@/routes/user-profile-states';

/**
 * **LE PROFIL PUBLIC DE QUELQU'UN** (#7032, complété par #7083) — `/u/$username`,
 * l'adresse que chaque mention vise. Elle porte la nomenclature du LEGACY
 * (`legacy-web-final:apps/web/app/u/`, D-5) : un lien déjà partagé, un signet, une notification
 * qui la nomme doivent continuer de s'ouvrir après la bascule.
 *
 * **CE QU'ELLE RÉPOND MAINTENANT**, et que le lot d'ouverture avait différé :
 * ce que la personne PUBLIE, COMMENT lui écrire ou entrer en contact, et ce que
 * ses compteurs PUBLICS disent. L'audience est quelqu'un qui vient de lire une
 * `@mention` dans un message et touche le nom.
 *
 * **L’IDENTITÉ D’UN CÔTÉ, LES COMPTEURS DE L’AUTRE, DANS LE MÊME TOUR** —
 * `?expand=relation,presence` et `?expand=stats` (`lib/api/public-profile.ts`),
 * deux lectures parallèles de la même adresse : la fiche ne paie plus le seul
 * calcul coûteux de la route avant de se peindre (plus de 9 s de squelette
 * observées dans la coque Android). La liste des publications DÉPEND de la
 * fiche : `authorId` est un `User.id`, jamais un pseudo
 * (`PostFeedService.ts:869`), et elle est donc gardée par `enabled` plutôt que
 * lancée sur un identifiant fabriqué depuis l'adresse.
 *
 * **PLUS AUCUN PANIER DERRIÈRE CETTE FICHE** (#7125 puis #7122). Le panier des
 * BLOQUÉS avait disparu le premier — `blockedByViewer` arrive sur le fil de
 * l'identité. Celui des DEMANDES a suivi : `relationRequestId` porte
 * l'identifiant qu'Accepter / Refuser / Annuler doivent envoyer, si bien que
 * les trois gestes sont armés au premier rendu au lieu d'attendre une ligne.
 *
 * **MÊME CARTE QUE LE FIL, MÊME MODÈLE** — `resolveFeedCardModel` et
 * `FeedPostCard`, jamais une seconde peau : le Prisme, l'accent et la géométrie
 * d'une publication ne se recalculent pas par écran (D-14, D-1).
 *
 * **403 ET 404 SE CONFONDENT** (D-6, même doctrine que `PostDetailRefused`) :
 * rien du compte ne doit transparaître — pas même son existence. Une 429, en
 * revanche, dit autre chose et se rend autrement : un débit n'est pas une
 * absence.
 */

/**
 * **« SE CONNECTER » RAMÈNE À LA VITRINE** (#18878) — la fiche est publique : le visiteur qui se
 * connecte depuis elle revient à l'adresse qu'il lisait (`/u/…` ou `/@…`), jamais à la liste. Le
 * chemin passe par la même garde que tout `next` (`safeNextPath`) : rien ne sort du domaine.
 */
export const visitorSignInHref = (location: { readonly pathname: string; readonly search: string }): string =>
  href('login', undefined, { next: safeNextPath(`${location.pathname}${location.search}`) ?? undefined });

function ProfileHeaderBar({ title, onSend }: { readonly title: string; readonly onSend?: () => void }) {
  return (
    <header className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
      <Link
        to="list"
        aria-label={translate(currentInterfaceLanguage(), 'thread.state.backToList')}
        className="grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Glyph name="caretLeft" size={20} className="rtl:-scale-x-100" />
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-screen font-bold" style={{ color: 'var(--color-ios-ink)' }}>
        {title}
      </h1>
      {onSend === undefined ? null : (
        /* « ENVOYER LE PROFIL » (D15, #10949) — la même porte que tout partage : l'écran de partage unique. */
        <button
          type="button"
          data-profile-send=""
          onClick={onSend}
          aria-label={translate(currentInterfaceLanguage(), 'userProfile.sendProfile')}
          className="grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
        >
          <GlyphSvg glyph={FEED_GLYPHS.shareNetwork} size={22} />
        </button>
      )}
    </header>
  );
}

/**
 * LA ROUTE LIT L'ADRESSE, LA VUE PREND SON SUJET EN PARAMÈTRE — deux
 * responsabilités, et la seconde est celle qui se mesure : `useParams()` exige
 * le contexte du routeur, et un témoin qui monterait le routeur entier
 * mesurerait surtout le chargement d'un chunk.
 */
export default function UserProfileScreen() {
  const { username } = useParams<'/u/$username'>();
  return <UserProfileView username={username} />;
}

export function UserProfileView({ username }: { readonly username: string }) {
  const language = currentInterfaceLanguage();
  const online = useOnline();
  /* COMMENTER UNE PUBLICATION DE LA FICHE (#7188, #7113) — le MÊME hôte que
     le Flux, jamais une seconde mécanique : `onComment` conduit à la page de
     la publication, à son ancre de commentaires. */
  const {
    announcement: gestureAnnouncement,
    onGesture,
    onShare,
    onComment,
    onRepost,
    repostConfirm,
    menu,
  } = usePostGesture();
  const gestures = useMemo(() => ({ onGesture, onShare, onComment, onRepost, menu }), [onGesture, onShare, onComment, onRepost, menu]);
  const {
    view,
    person,
    seed,
    subjectId,
    stats,
    statsLoading,
    name,
    accent,
    presence,
    mood,
    relation,
    actions,
    viewerId,
    signedIn,
    busy,
    onAction,
    reporting,
    closeReport,
    onPickReason,
    announce,
    announcement: actionAnnouncement,
    announcementTone: actionTone,
  } = useProfileController(username, language);

  /**
   * **LE LECTEUR DE LA LIGNE, PAS CELUI DU GESTE** (#7124). `titleOf` a besoin
   * d'un identifiant pour savoir QUI est « l'autre » dans un direct ;
   * `resolveViewer` est le site UNIQUE qui rend cette identité, fixtures
   * comprises. `viewerId` reste l'identité de COMPTE, qui gouverne les gestes.
   */
  const session = useStore(sessionStore, (state) => state.session);
  const rowViewerId = resolveViewer({ source: apiDeps.source, session }).id ?? '';
  const showsContent = relation.kind !== 'blocked';
  /* Avant la fiche servie, « soi » se lit sur l'identifiant que le cache
     portait : jamais une question « partagées avec moi-même » au serveur. */
  const isSelf = view.data === undefined ? subjectId !== '' && subjectId === rowViewerId : view.data.isSelf === true;

  /**
   * **LES ONGLETS DE `UserProfileSheet`** (#6330) — Publications,
   * Conversations, Détails, Détails ouvert d'abord : l'essentiel (se
   * connecter, écrire, appeler, les compteurs) tient sur le premier écran,
   * et chaque liste longue a son onglet au lieu de pousser la suivante sous
   * la ligne de flottaison. « Conversations » n'existe que s'il y a une
   * question à poser : jamais sur sa propre fiche, jamais sans session.
   */
  const offered = useMemo(() => userProfileTabs({ conversations: signedIn && !isSelf }).filter((entry) => entry !== 'details'), [signedIn, isSelf]);
  const [tab, selectTab, tabBase] = useProfileTab({ offered, fallback: 'posts' });
  const [face, selectFace, faceBase] = useProfileFace('vitrine');

  /**
   * **CE QUE VOUS PARTAGEZ DÉJÀ** (#7124) — `?withUserId=<id>`, le filtre que
   * la passerelle sert depuis le premier jour d'iOS
   * (`listSharedWith`, `UserProfileSheet.swift:325`). Gardée par `enabled` :
   * elle prend un `User.id`, ne part ni sans session, ni sur sa propre fiche,
   * ni sur un compte bloqué. Elle part dès l'ouverture, pas au premier tap sur
   * l'onglet : l'onglet s'ouvre alors sur des lignes, pas sur un squelette.
   *
   * **ET DÈS QUE L'IDENTIFIANT EST CONNU, PAS DÈS QUE LA FICHE EST SERVIE**
   * (profil lent dans la coque Android) — `subjectId` vient du cache des
   * conversations quand la personne y figure : la lecture part alors dans le
   * même tour que la fiche, au lieu de s'enchaîner derrière elle. Une fiche
   * servie bloquée la coupe toujours (`showsContent`).
   */
  const shared = useQuery(
    {
      ...sharedConversationsQueryOptions({ ...apiDeps, userId: subjectId }),
      enabled: subjectId !== '' && showsContent && signedIn && !isSelf,
    },
    appQueryClient,
  );

  /**
   * **CE QUE NOUS AVONS EN COMMUN** (#19343) — communautés, amis et médias, chacun jugé par la loi d'accès côté
   * passerelle. Même garde que les conversations partagées, et partie dans le même tour qu'elles : le résumé
   * « 6 conversations · 3 communautés » se compose des deux.
   */
  const inCommon = useQuery(
    {
      ...inCommonQueryOptions({ ...apiDeps, userId: subjectId }),
      enabled: subjectId !== '' && showsContent && signedIn && !isSelf,
    },
    appQueryClient,
  );
  const inCommonDigest = useMemo(
    () => inCommonDigestOf({ conversations: shared.data?.length ?? (shared.isError ? 0 : null), served: inCommon.data ?? (inCommon.isError ? { communities: null, friends: null, media: null } : null) }),
    [shared.data, shared.isError, inCommon.data, inCommon.isError],
  );

  /**
   * **LE CERCLE COMMUN, JUGÉ PAR LA PASSERELLE** (#18879) — jamais sans compte, ni sur soi-même, ni sur
   * un compte bloqué ; une passerelle plus ancienne ne le sert pas : `items` reste `null` et la face
   * Actions garde son comportement d'avant. Relu dès qu'un geste réglé fait bouger la relation.
   */
  const verdict = useRelationCircleVerdict({
    handle: username,
    viewerId,
    personId: person?.id ?? subjectId,
    relationKind: relation.kind,
    enabled: showsContent && !isSelf,
    settled: !busy,
  });
  const served = verdict.kind === 'served' ? verdict.view : null;
  const items = useMemo(() => relationActionsOf(served), [served]);
  /* En attente ou en échec, aucune rangée qui dépend du cercle ne s'offre : l'ancienne règle ne vaut que
     pour un ancien serveur (revue #18879). */
  const rowItems = useMemo(() => (verdict.kind === 'pending' ? [] : items), [verdict.kind, items]);
  const ladder = useMemo(() => circleLadderOf(served), [served]);

  const onSignIn = useCallback(() => navigate(visitorSignInHref(window.location)), []);
  const onCallFailed = useCallback((message: string) => announce(message, 'error'), [announce]);
  const onPostsAnnounce = useCallback((text: string) => announce(text), [announce]);
  const callPerson = useMemo(
    () => ({ id: person?.id ?? '', name, avatar: person?.avatar ?? null }),
    [person?.id, person?.avatar, name],
  );

  return (
    /* L'ATTRIBUT NE PORTE QUE CE QUI EST SERVI (#7083, D-6) — vide sur un
       refus ; `check-rich-text.mjs` y trouve toujours son point d'accroche.
       `relative` PORTE la pastille d'annonce, posée `absolute` au bas de son
       hôte, exactement comme sur « Découvrir ». */
    <div data-user-profile={person?.username ?? ''} className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <ProfileHeaderBar
        title={person === undefined && seed === null ? translate(language, 'userProfile.title') : name}
        {...(person === undefined || !signedIn || relation.kind === 'blocked'
          ? {}
          : { onSend: () => openSendSheet(profileSendRequest({ id: person.id, username: person.username, name, avatar: person.avatar ?? null })) })}
      />
      <main id="contenu" className="scrollbar-none flex flex-1 flex-col overflow-y-auto px-4 pb-safe">
        {person !== undefined ? (
          <div className="mx-auto grid w-full max-w-xl gap-6 pb-12 pt-2">
            {online ? null : <ProfileOfflineBanner language={language} updatedAt={view.dataUpdatedAt} />}
            <ProfileHero
              profile={person}
              name={name}
              accent={accent}
              presence={presence}
              mood={mood}
              game={
                /* LE JEU SUR LA BANNIÈRE (#10092) — niveau et rang ; sur celle d'un autre, ce que SA visibilité autorise, rien sinon. */
                relation.kind === 'blocked' ? null : isSelf ? (
                  <GameBannerOwnSlot enabled={signedIn} />
                ) : signedIn ? (
                  <GameBannerVisitorSlot userId={person.id} enabled />
                ) : null
              }
            />
            {relation.kind === 'blocked' ? (
              <ProfileBlockedCard language={language} name={name} online={online} busy={busy} onAction={onAction} />
            ) : (
              <>
                <ProfileFaces language={language} active={face} onChange={selectFace} />
                {face === 'vitrine' ? (
                  <ProfileFacePanel language={language} face="vitrine" idBase={faceBase}>
                    {/* LA VITRINE D'UN VISITEUR SANS COMPTE (#18878) : la page publique EST la Vitrine au cercle Public (loi 2), là où il arrive. */}
                    {isSelf || signedIn ? null : <VisitorVitrine language={language} targetId={person.id} />}
                    {/* SA PROPRE FICHE MÈNE À SON ÉDITION dès la face où l'on arrive (revue #18879). */}
                    {isSelf ? <ProfileSelfSection language={language} /> : null}
                    <ProfileStatsSection language={language} stats={stats} createdAt={person.createdAt} loading={statsLoading} />
                    {isSelf || !signedIn ? null : (
                      <ProfileInCommonSection
                        language={language}
                        digest={inCommonDigest}
                        onFirstMessage={online && actions.includes('write') ? () => onAction('write') : undefined}
                      />
                    )}
                    <ProfileTabs language={language} tabs={offered} active={tab} onChange={selectTab} idBase={tabBase} accent={accent} />
                    <ProfileTabPanel idBase={tabBase} tab={tab}>
                      {tab === 'conversations' ? (
                        <ProfileConversationsSection
                          language={language}
                          conversations={shared.data ?? []}
                          viewerId={rowViewerId}
                          loading={shared.isPending}
                          failed={shared.isError}
                          onRetry={() => void shared.refetch()}
                        />
                      ) : (
                        <ProfilePostsPanel
                          language={language}
                          authorId={person.id}
                          stats={stats}
                          online={online}
                          gestures={gestures}
                          announce={onPostsAnnounce}
                        />
                      )}
                    </ProfileTabPanel>
                  </ProfileFacePanel>
                ) : face === 'liens' ? (
                  <ProfileFacePanel language={language} face="liens" idBase={faceBase}>
                    <ProfileLinksFace
                      language={language}
                      username={person.username}
                      onSend={signedIn ? () => openSendSheet(profileSendRequest({ id: person.id, username: person.username, name, avatar: person.avatar ?? null })) : undefined}
                      onCopied={announce}
                    />
                  </ProfileFacePanel>
                ) : (
                  <ProfileFacePanel language={language} face="actions" idBase={faceBase}>
                    {isSelf ? (
                      <>
                        {/* MA DERNIÈRE POSITION CONNUE quand elle part (#20242). */}
                        {signedIn ? <ProfileOwnPositionHero language={language} name={name} sharing={sharedLocationSharingCenter()?.store ?? null} /> : null}
                        {/* SA PROPRE FICHE MÈNE À SON ÉDITION (#7188) — jamais un cul-de-sac. */}
                        <ProfileSelfSection language={language} />
                      </>
                    ) : (
                      <>
                        {signedIn ? <ProfileSeeOnMapRow language={language} personId={person.id} name={name} avatar={person.avatar} accent={accent} presence={presence?.status} /> : null}
                        {items === null ? null : (
                          <>
                            {items.filter((item) => item.id === 'write').map((item) => (
                              <RelationWriteAction key={item.id} language={language} item={item} disabled={busy || !online} onWrite={() => onAction('write')} />
                            ))}
                            <RelationLockedRows language={language} items={items} />
                          </>
                        )}
                        <ProfileRelationSection
                          language={language}
                          relation={relation}
                          actions={items === null ? actions : actions.filter((kind) => kind !== 'write')}
                          name={name}
                          signedIn={signedIn}
                          online={online}
                          busy={busy}
                          onAction={onAction}
                          onSignIn={onSignIn}
                          circle={
                            signedIn && (relation.kind === 'friend' || relation.kind === 'none') ? (
                              <ProfileRelationRows language={language} person={person} relation={relation} viewerId={viewerId} items={rowItems} announce={announce} />
                            ) : null
                          }
                        />
                        {ladder === null ? null : <CircleLadderCard language={language} ladder={ladder} name={name} />}
                      </>
                    )}
                    {/* APPELER suit le verdict du cercle commun : un appel qu'il ferme a sa rangée verrouillée, jamais un bouton à côté. */}
                    {isSelf || !signedIn || !callsAvailable() || !rowOffered(rowItems, 'call', true) ? null : (
                      <ProfileCall language={language} person={callPerson} online={online} onFailed={onCallFailed} />
                    )}
                  </ProfileFacePanel>
                )}
              </>
            )}
          </div>
        ) : seed !== null ? (
          <div className="mx-auto grid w-full max-w-xl gap-6 pb-12 pt-2">
            <ProfileHero profile={seed} name={name} accent={accent} presence={null} />
            <ProfileBodySkeleton language={language} />
          </div>
        ) : view.isError ? (
          <ProfileFailureNotice language={language} failure={profileFailureOf(view.error, online)} onRetry={() => void view.refetch()} />
        ) : (
          <div className="mx-auto w-full max-w-xl pt-2">
            <ProfileSkeleton language={language} />
          </div>
        )}
      </main>
      {/* L'ISSUE D'UN GESTE SE VOIT (revue #7083) — même composant, même loi
          que « Découvrir » (dimension 6). */}
      <LiveAnnouncement
        text={actionAnnouncement === '' ? gestureAnnouncement : actionAnnouncement}
        tone={actionAnnouncement === '' ? 'neutral' : actionTone}
        marker="profile"
      />
      {reporting && person !== undefined ? (
        <ReportSheet name={name} busy={busy} onPick={onPickReason} onClose={closeReport} />
      ) : null}
      {repostConfirm}
    </div>
  );
}
