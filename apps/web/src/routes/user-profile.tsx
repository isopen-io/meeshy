import { lazy, Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import { LiveAnnouncement } from '@/components/live-announcement';
import { VisitorVitrine } from '@/components/vitrine-preview';
import { ChromeActionDisc, CHROME_ACTION_HIT_CLASS } from '@/components/chrome-action';
import { Glyph } from '@/components/glyph';
import { MeeshyBadge } from '@/components/kit/meeshy-badge';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { MeeshySegmentedPages } from '@/components/kit/meeshy-segmented';
import { GameBannerOwnSlot, GameBannerVisitorSlot } from '@/components/game-profile-slots';
import { ProfileSeeOnMapRow } from '@/components/profile-see-on-map';
import { sharedLocationSharingCenter } from '@/lib/shared-locations/shared-location-sharing-live';
import { PROFILE_FACES_BAR_HEIGHT, ProfileFacePanel, ProfileFacesBar, useProfileFace } from '@/components/profile-faces';
import { CircleSheetRow, ProfileNextCircles } from '@/components/profile-relation-face';
import { ReportSheet } from '@/components/report-sheet';
import { apiDeps } from '@/lib/api/deps';
import { inCommonQueryOptions } from '@/lib/api/in-common';
import { sharedConversationsQueryOptions } from '@/lib/api/shared-conversations';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { resolveViewer } from '@/lib/api/viewer';
import { translate } from '@/lib/i18n-catalog';
import { loadProfileNextCatalog } from '@/lib/i18n-profile-next-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { profileFailureOf } from '@/lib/profile/failure';
import { inCommonDigestFrom } from '@/lib/profile/in-common';
import { teamSharesShownFor } from '@/lib/profile/relation';
import { circleLadderOf, nextCirclesOf, PROFILE_FACES, relationActionsOf } from '@/lib/profile/relation-face';
import { relationLevelIcon, relationLevelLabel, relationLevelInk } from '@/lib/relations/level-labels';
import { useParams } from '@/lib/router';
import { openSendSheet } from '@/lib/send/send-sheet-store';
import { profileSendRequest } from '@/lib/view/profile-share';
import { returnToOrigin } from '@/lib/view/header-back';
import { isWide, subscribeWide } from '@/lib/view/split-query';
import { usePostGesture } from '@/lib/view/use-post-gesture';
import { browserIdle } from '@/lib/view/screen-preload';
import { Link, navigate } from '@/routes/route-table';
import { openWriteOf, ProfileSignInButton, ProfileTalkButton } from '@/routes/user-profile-talk';
import { visitorSignInHref } from '@/lib/view/visitor-sign-in';
import { callsAvailable } from '@/lib/calls/calls-availability';
import { ProfileCall } from '@/routes/user-profile-call';
import { ProfileBlockedSharedRow } from '@/routes/user-profile-blocked-shared';
import { ProfileConversationsSection } from '@/routes/user-profile-conversations';
import { useProfileController } from '@/routes/user-profile-controller';
import { ProfileHero } from '@/routes/user-profile-header';
import { useAuthorStoryRings } from '@/lib/view/use-author-story-rings';
import { ProfileInCommonSection } from '@/routes/user-profile-in-common';
import { ProfileCardSection } from '@/routes/user-profile-card';
import { preloadRelationRowsWhenIdle, ProfileRelationRows, rowOffered } from '@/routes/user-profile-relation-rows';
import { useRelationCircleVerdict } from '@/routes/user-profile-circle-verdict';
import { ProfilePostsPanel } from '@/routes/user-profile-posts';
import {
  isTuckedAction,
  ProfileBlockedCard,
  ProfileRelationSection,
  ProfileSafetySection,
  ProfileSelfSection,
  ProfileStatsSection,
} from '@/routes/user-profile-sections';
import { ProfileBodySkeleton, ProfileFailureNotice, ProfileOfflineBanner, ProfileSkeleton } from '@/routes/user-profile-states';

/* LA FICHE D'UN COLLÈGUE DE L'ÉQUIPE (#16864) : son propre chunk, chargé à la demande — la fiche d'un utilisateur ordinaire n'en paie rien. */
const ProfileTeamShares = lazy(() => import('@/routes/profile-team-shares').then((m) => ({ default: m.ProfileTeamShares })));

/* SES ADRESSES (#19177) ET SES COMMUNAUTÉS OUVERTES (#19340) : à la demande, quand la fiche en sert. */
const ProfileReachSection = lazy(() => import('@/routes/user-profile-reach').then((m) => ({ default: m.ProfileReachSection })));

/* MA POSITION (#21567, #20242) : sur MA fiche seulement, hors du chunk que paie celle d'un autre. */
const ProfileOwnPositionHero = lazy(() => import('@/components/profile-own-position-hero').then((m) => ({ default: m.ProfileOwnPositionHero })));

/* SES PUCES, EN DIRECT, SA VOIX (#19337) : les sections de la planche que ma fiche partage, hors du chunk de l'écran. */
const ProfileFacts = lazy(() => import('@/routes/profile-vitrine-parts').then((m) => ({ default: m.ProfileFacts })));
const ProfileVoiceSection = lazy(() => import('@/routes/profile-vitrine-parts').then((m) => ({ default: m.ProfileVoiceSection })));
const ProfileLiveSection = lazy(() => import('@/routes/profile-live-section').then((m) => ({ default: m.ProfileLiveSection })));

/* LA PAGE PUBLIQUE SUR GRAND ÉCRAN (#19169) : publications à gauche, le reste en rail — en CSS, rien ne se remonte au redimensionnement. */
const PublicProfileRail = lazy(() => import('@/routes/user-profile-public-rail').then((m) => ({ default: m.PublicProfileRail })));
const PUBLIC_COLUMNS = 'grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]';
const PUBLIC_RAIL = 'grid min-w-0 content-start gap-6 lg:order-2';

/* « NOTRE CERCLE » (#19339) : la feuille se charge au toucher de la pilule ou de sa rangée. */
const UserProfileCircleSheet = lazy(() => import('@/routes/user-profile-circle-sheet').then((m) => ({ default: m.UserProfileCircleSheet })));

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

export { visitorSignInHref } from '@/lib/view/visitor-sign-in';

export function ProfileTopBar({ title }: { readonly title: string }) {
  /* SANS COMPTE, LA LISTE MÈNE À LA CONNEXION (#19169) : ouverte directement, la page publique rend l'accueil. */
  const anonymous = useStore(sessionStore, (state) => state.session.status === 'anonymous');
  return (
    <header className="flex shrink-0 items-center gap-1 px-2 pt-3 pb-2">
      <Link
        to={anonymous ? 'home' : 'list'}
        replace
        onClick={returnToOrigin}
        aria-label={translate(currentInterfaceLanguage(), 'common.back')}
        className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
        style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      </Link>
      <h1 className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
        {title}
      </h1>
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
    pending,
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
  const viewer = resolveViewer({ source: apiDeps.source, session });
  const rowViewerId = viewer.id ?? '';
  const showsContent = relation.kind !== 'blocked';
  /* Avant la fiche servie, « soi » se lit sur l'identifiant que le cache
     portait : jamais une question « partagées avec moi-même » au serveur. */
  const isSelf = view.data === undefined ? subjectId !== '' && subjectId === rowViewerId : view.data.isSelf === true;
  /* L'anneau de story du héros (#24836) — lu dans le cache du plateau,
     jamais demandé par avatar. */
  const storyRingOf = useAuthorStoryRings({ id: rowViewerId === '' ? null : rowViewerId, isAnonymous: !signedIn });

  const isPublicPage = !signedIn && !isSelf;
  const wide = useSyncExternalStore(subscribeWide, isWide, () => false);

  const [chosenFace, selectFace, faceBase] = useProfileFace('vitrine');
  const face = isSelf ? 'vitrine' : chosenFace;
  const [circleOpen, setCircleOpen] = useState(false);
  const openCircle = useCallback(() => setCircleOpen(true), []);
  const closeCircle = useCallback(() => setCircleOpen(false), []);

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
   * servie bloquée la garde : ces lignes sont « ce qui reste » sous l'état bloqué.
   */
  const shared = useQuery(
    {
      ...sharedConversationsQueryOptions({ ...apiDeps, userId: subjectId }),
      enabled: subjectId !== '' && signedIn && !isSelf,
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
    () => inCommonDigestFrom({ shared: { data: shared.data, isError: shared.isError }, inCommon: { data: inCommon.data, isError: inCommon.isError } }),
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
  const nextCircles = useMemo(() => nextCirclesOf(served), [served]);
  const relationKinds = useMemo(() => actions.filter((kind) => kind !== 'write' && !isTuckedAction(kind)), [actions]);
  const safetyKinds = useMemo(() => actions.filter(isTuckedAction), [actions]);
  const showsFaces = person !== undefined && relation.kind !== 'blocked' && !isSelf;
  useEffect(() => {
    if (!showsFaces) return;
    void loadProfileNextCatalog(language).catch(() => undefined);
    preloadRelationRowsWhenIdle(browserIdle);
  }, [showsFaces, language]);
  const write = showsFaces && signedIn && face === 'vitrine' ? openWriteOf(items, actions) : null;
  /* UN DIRECT EXISTE DÉJÀ AVEC ELLE (#24836) : lu dans les conversations en
     commun déjà chargées ci-dessus — aucune requête de plus. Sans lui, le
     héros offrait « Écrire » depuis la conversation directe avec elle. */
  const isDirect = shared.data?.some((conversation) => conversation.type === 'direct') === true;

  const relationPill =
    served === null || isSelf || !signedIn || relation.kind === 'blocked' ? null : (
      <MeeshyBadge
        content={{ label: relationLevelLabel(language, served.level) }}
        leading={{ glyph: <span aria-hidden="true">{relationLevelIcon(served.level)}</span> }}
        surface="outline"
        tint={relationLevelInk(served.level)}
        size={22}
        label={relationLevelLabel(language, served.level)}
        className="tap-target-22"
        onPress={openCircle}
      />
    );

  const onSignIn = useCallback(() => navigate(visitorSignInHref(window.location)), []);
  const onCallFailed = useCallback((message: string) => announce(message, 'error'), [announce]);
  const onPostsAnnounce = useCallback((text: string) => announce(text), [announce]);
  const onSendProfile = useCallback(() => {
    if (person !== undefined) openSendSheet(profileSendRequest({ id: person.id, username: person.username, name, avatar: person.avatar ?? null }));
  }, [person, name]);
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
      <ProfileTopBar title={person === undefined && seed === null ? translate(language, 'userProfile.title') : name} />
      <main id="contenu" className="scrollbar-none flex flex-1 flex-col overflow-y-auto px-4 pb-safe">
        {person !== undefined ? (
          <div className={`mx-auto grid w-full max-w-xl gap-6 pt-2 ${isPublicPage ? 'lg:max-w-5xl' : ''} ${showsFaces ? 'pb-28' : 'pb-12'}`}>
            {online ? null : <ProfileOfflineBanner language={language} updatedAt={view.dataUpdatedAt} />}
            <ProfileHero
              profile={person}
              name={name}
              accent={accent}
              presence={presence}
              mood={mood}
              relationPill={relationPill}
              storyRing={storyRingOf(person.id)}
              canWrite={!isSelf && relation.kind !== 'blocked'}
              isDirect={isDirect}
              isMuted={relation.kind === 'blocked'}
              onWrite={() => onAction('write')}
              game={
                /* LE JEU SUR LA BANNIÈRE (#10092) — niveau et rang ; sur celle d'un autre, ce que SA visibilité autorise, rien sinon. */
                relation.kind === 'blocked' ? null : isSelf ? (
                  <GameBannerOwnSlot enabled={signedIn} />
                ) : signedIn ? (
                  <GameBannerVisitorSlot userId={person.id} enabled />
                ) : null
              }
            />
            {relation.kind === 'blocked' ? null : (
              <Suspense fallback={null}>
                <ProfileFacts language={language} languages={person.languages} city={person.city} timezone={person.timezone} />
              </Suspense>
            )}
            {relation.kind === 'blocked' ? (
              <ProfileBlockedCard language={language} username={person.username} online={online} busy={busy} pending={pending} onAction={onAction} onCopied={announce}>
                <ProfileBlockedSharedRow language={language} conversations={shared.data ?? []} viewerId={rowViewerId} />
              </ProfileBlockedCard>
            ) : (
              <>
                <MeeshySegmentedPages selection={face} order={PROFILE_FACES}>
                  {(shown) =>
                    shown === 'vitrine' ? (
                    <ProfileFacePanel language={language} face="vitrine" idBase={faceBase}>
                      <div data-profile-columns={isPublicPage ? 'public' : 'one'} className={isPublicPage ? PUBLIC_COLUMNS : 'contents'}>
                      <div className={isPublicPage ? PUBLIC_RAIL : 'contents'}>
                      {/* LA VITRINE D'UN VISITEUR SANS COMPTE (#18878) : la page publique EST la Vitrine au cercle Public (loi 2), là où il arrive. */}
                      {isSelf || signedIn ? null : <VisitorVitrine language={language} />}
                      {/* SA PROPRE FICHE MÈNE À SON ÉDITION dès la face où l'on arrive (revue #18879). */}
                      {isSelf ? <ProfileSelfSection language={language} /> : null}
                      {isSelf && signedIn ? <ProfileCardSection language={language} username={person.username} name={name} own onSend={onSendProfile} onCopied={announce} /> : null}
                      <Suspense fallback={null}>
                        {isSelf && signedIn ? <ProfileOwnPositionHero language={language} name={name} sharing={sharedLocationSharingCenter()?.store ?? null} /> : null}
                        {isSelf || !signedIn ? null : <ProfileLiveSection language={language} userId={person.id} />}
                        {person.voiceSampleUrl === undefined ? null : (
                          <ProfileVoiceSection
                            language={language}
                            ownerId={person.id}
                            accent={accent}
                            voiceSampleUrl={person.voiceSampleUrl}
                            {...(person.voiceSampleDurationMs === undefined ? {} : { voiceSampleDurationMs: person.voiceSampleDurationMs })}
                          />
                        )}
                      </Suspense>
                      <ProfileStatsSection language={language} stats={stats} loading={statsLoading} />
                      {isSelf || !signedIn ? null : (
                        <ProfileInCommonSection language={language} userId={person.id} digest={inCommonDigest}>
                          {shared.isPending || shared.isError || (shared.data?.length ?? 0) > 0 ? (
                            <ProfileConversationsSection
                              folds
                              language={language}
                              conversations={shared.data ?? []}
                              viewerId={rowViewerId}
                              loading={shared.isPending}
                              failed={shared.isError}
                              retrying={shared.isFetching}
                              onRetry={() => void shared.refetch()}
                            />
                          ) : null}
                        </ProfileInCommonSection>
                      )}
                      {isSelf || (view.data?.addresses === undefined && view.data?.openCommunities === undefined) ? null : (
                        <Suspense fallback={null}>
                          <ProfileReachSection
                            language={language}
                            addresses={view.data.addresses}
                            openCommunities={view.data.openCommunities}
                            onAnnounce={announce}
                            {...(signedIn ? {} : { join: null })}
                          />
                        </Suspense>
                      )}
                      {isPublicPage && wide ? (
                        <Suspense fallback={null}>
                          <PublicProfileRail language={language} username={person.username} name={name} onCopied={announce} onSignIn={onSignIn} />
                        </Suspense>
                      ) : null}
                      </div>
                      <section data-profile-posts-section="" className="grid min-w-0 gap-3">
                        <MeeshySectionHeader title={translate(language, 'userProfile.tab.posts')} level={2} />
                        <ProfilePostsPanel language={language} authorId={person.id} stats={stats} online={online} gestures={gestures} announce={onPostsAnnounce} />
                      </section>
                      </div>
                    </ProfileFacePanel>
                  ) : (
                    <ProfileFacePanel language={language} face="actions" idBase={faceBase}>
                      <>
                          {signedIn ? <ProfileSeeOnMapRow language={language} personId={person.id} name={name} avatar={person.avatar} accent={accent} presence={presence?.status} circle={served?.level} /> : null}
                          <ProfileRelationSection
                            language={language}
                            relation={relation}
                            actions={relationKinds}
                            name={name}
                            signedIn={signedIn}
                            online={online}
                            busy={busy}
                            pending={pending}
                            onAction={onAction}
                            circle={ladder === null || relation.kind === 'friend' ? null : <CircleSheetRow language={language} ladder={ladder} name={name} onOpen={openCircle} />}
                          />
                          {signedIn && (relation.kind === 'friend' || relation.kind === 'none') ? (
                            <div data-profile-relation-rows="" className="grid gap-2">
                              <ProfileRelationRows language={language} person={person} relation={relation} viewerId={viewerId} items={rowItems} announce={announce} />
                              {ladder !== null && relation.kind === 'friend' ? <CircleSheetRow language={language} ladder={ladder} name={name} onOpen={openCircle} /> : null}
                            </div>
                          ) : null}
                          {nextCircles === null ? null : <ProfileNextCircles language={language} steps={nextCircles} name={name} />}
                          {/* Les partages entre collègues de l'équipe (#16864) s'offrent avec ou sans lien, demande d'ami en attente comprise. */}
                          {signedIn && teamSharesShownFor(relation.kind) ? (
                            <Suspense fallback={null}>
                              <ProfileTeamShares
                                language={language}
                                person={{ id: person.id, username: person.username, displayName: person.displayName }}
                                targetRole={person.role}
                                online={online}
                                onNotice={(message) => announce(message, 'error')}
                              />
                            </Suspense>
                          ) : null}
                      </>
                      {/* APPELER suit le verdict du cercle commun : un appel qu'il ferme a sa rangée verrouillée, jamais un bouton à côté. */}
                      {isSelf || !signedIn || !callsAvailable() || !rowOffered(rowItems, 'call', true) ? null : (
                        <ProfileCall language={language} person={callPerson} online={online} onFailed={onCallFailed} />
                      )}
                      <ProfileCardSection
                        language={language}
                        username={person.username}
                        name={name}
                        onSend={signedIn ? onSendProfile : undefined}
                        onCopied={announce}
                        newsNotify={signedIn && !isSelf ? { userId: person.id } : undefined}
                      />
                      {signedIn ? <ProfileSafetySection language={language} kinds={safetyKinds} name={name} disabled={busy || !online} pending={pending} onAction={onAction} /> : null}
                    </ProfileFacePanel>
                    )
                  }
                </MeeshySegmentedPages>
              </>
            )}
          </div>
        ) : seed !== null ? (
          <div className="mx-auto grid w-full max-w-xl gap-6 pb-12 pt-2">
            <ProfileHero profile={seed} name={name} accent={accent} presence={null} />
            <ProfileBodySkeleton language={language} />
          </div>
        ) : view.isError ? (
          <ProfileFailureNotice language={language} failure={profileFailureOf(view.error, online)} retrying={view.isFetching} onRetry={() => void view.refetch()} />
        ) : (
          <div className="mx-auto w-full max-w-xl pt-2">
            <ProfileSkeleton language={language} />
          </div>
        )}
      </main>
      {showsFaces ? (
        <ProfileFacesBar
          language={language}
          active={face}
          onChange={selectFace}
          accessory={
            signedIn ? (
              <ProfileTalkButton language={language} write={write} disabled={busy || !online} pending={pending === 'write'} onWrite={() => onAction('write')} />
            ) : (
              <ProfileSignInButton language={language} onSignIn={onSignIn} />
            )
          }
        />
      ) : null}
      {/* L'ISSUE D'UN GESTE SE VOIT (revue #7083) — même composant, même loi
          que « Découvrir » (dimension 6). */}
      <LiveAnnouncement
        text={actionAnnouncement === '' ? gestureAnnouncement : actionAnnouncement}
        tone={actionAnnouncement === '' ? 'neutral' : actionTone}
        marker="profile"
        {...(showsFaces ? { bottomOffset: `calc(env(safe-area-inset-bottom, 0px) + ${PROFILE_FACES_BAR_HEIGHT + 32}px)` } : {})}
      />
      {reporting && person !== undefined ? (
        <ReportSheet name={name} busy={busy} onPick={onPickReason} onClose={closeReport} />
      ) : null}
      {circleOpen && person !== undefined ? (
        <Suspense fallback={null}>
          <UserProfileCircleSheet
            language={language}
            person={person}
            name={name}
            accent={accent}
            verdict={verdict}
            viewer={viewer}
            viewerId={viewerId}
            raisable={relation.kind === 'friend'}
            announce={announce}
            onClose={closeCircle}
          />
        </Suspense>
      ) : null}
      {repostConfirm}
    </div>
  );
}
