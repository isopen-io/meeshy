import { useQuery } from '@tanstack/react-query';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { useStore } from 'zustand/react';
import { PROFILE_LANGUAGES_SECTION, useSectionFocusFromAddress } from '@/lib/view/use-section-focus';

import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';

import { GameBannerOwnSlot } from '@/components/game-profile-slots';
import { LanguageSheet } from '@/components/language-sheet';
import type { ProfileDecorSheet as ProfileDecorSheetType } from '@/components/profile-decor-sheet';
import { ProfileTabPanel, ProfileTabs, useProfileTab } from '@/components/profile-tabs';
import { apiDeps } from '@/lib/api/deps';
import { staleWhileLive } from '@/lib/api/return-rereads';
import { appProfileActionDeps } from '@/lib/api/profile-action-deps';
import {
  myProfileQueryOptions,
  myStatsQueryOptions,
  type MyProfile,
  type ProfileImageKind,
  type ProfilePatch,
} from '@/lib/api/profile';
import {
  performImageUpdate,
  performProfileEdit,
  type ImageUpdateOutcome,
  type ProfileEditOutcome,
} from '@/lib/api/profile-actions';
import { UPLOAD_FORMAT_REFUSED } from '@/lib/media/heif';
import { PROFILE_IMAGE_ACCEPT } from '@/lib/profile/image-upload';
import { useEntityImageEdit } from '@/lib/profile/use-entity-image-edit';
import { useImagesInFlight, type ImagesInFlight } from '@/lib/profile/use-images-in-flight';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore, type SessionUser } from '@/lib/api/session';
import { statusMoodsQueryOptions } from '@/lib/api/stories';
import { translate } from '@/lib/i18n-catalog';
import { loadProfileDecorCatalog, translateProfileDecor } from '@/lib/i18n-profile-decor-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { appearanceNames, type AppearanceNames } from '@/lib/profile-decor/catalog';
import { equipProfileDecor, type DecorSide } from '@/lib/profile-decor/equip';
import { useDecorDesigns } from '@/lib/profile-decor/use-decor-designs';
import { useOnline } from '@/lib/net/online';
import { MY_PROFILE_TABS } from '@/lib/profile/tabs';
import { usePostGesture } from '@/lib/view/use-post-gesture';
import { draftIssues, draftOf, draftPatch, type ProfileDraft } from '@/lib/view/profile-draft';
import { moodsByAuthor } from '@/lib/view/story-tray';
import { ProfileCircles } from '@/routes/profile-circles';
import {
  ActivitySection,
  ContactSection,
  DECOR_ACCENT,
  DecorEntries,
  IdentitySection,
  LanguagesSection,
  MembershipLine,
  PRISM_RANKS,
  ProfileHeaderBar,
  ProfileHero,
  ProfileHeroSkeleton,
  PROFILE_TOP_RESERVE,
  ProfileLoadError,
  ProfileOfflineNotice,
  ProfileSectionsSkeleton,
  SavedContentSection,
  type PendingImages,
  type PrismRank,
} from '@/routes/profile-sections';
import { MeeshySegmentedPages } from '@/components/kit/meeshy-segmented';
import { VitrineEntry } from '@/routes/profile-vitrine-entry';
import type { CredentialsSheet as CredentialsSheetType, CredentialsTarget } from '@/routes/profile-credentials-sheets';
import type { VitrinePreviewSheet as VitrinePreviewSheetType } from '@/routes/profile-vitrine-preview';
import { preloadable } from '@/lib/view/preloadable';
import { isWide, subscribeWide } from '@/lib/view/split-query';
import { PROFILE_FIELD_LABELS } from '@/lib/view/profile-field-labels';
import { ProfilePostsPanel } from '@/routes/user-profile-posts';

/**
 * **LE PROFIL** (#6289, #5562) — miroir `ProfileView.swift`. Remplace l'écran
 * d'attente de #6214. Son adresse complète l'espace `/me` ouvert par
 * `/me/progression`, et iOS l'ouvre au second tap sur l'avatar du bouton de
 * droite (`RootView.swift:1570-1579`).
 *
 * **Cache d'abord, à deux étages.** La SESSION porte déjà le nom,
 * l'identifiant, l'avatar et les trois langues : la bannière, l'identité et
 * les langues se peignent donc au premier rendu, avant toute requête. Le reste
 * (bio, contact, ancienneté) vient du cache de `GET /me`, persisté ; le
 * squelette n'est dessiné que pour ce qui manque vraiment.
 *
 * **Tout geste est optimiste** (`lib/api/profile-actions.ts`) et se défait
 * sur un refus, que l'écran annonce. Hors ligne, le profil reste lisible et
 * les gestes d'écriture sont désactivés — jamais un « enregistré » qui ne
 * partirait pas.
 *
 * **Changer une langue change TOUT le produit sans rechargement** : la session
 * est écrite au geste, `useReaderLanguages` la lit en primitives, et la liste
 * des conversations est relue à la confirmation.
 *
 * **LA FICHE QUI ME RENSEIGNE** (#18593, iso `ProfileView` #18590) — sous la
 * bannière, l'ancienneté en une ligne ; puis Détails, la fiche en blocs dans
 * l'ordre d'iOS (Mes cercles, identité, contact, langues, Mon activité, Mes
 * contenus), et Publications (ses posts, le même listing que sa fiche
 * publique). L'onglet « Activité » d'avant s'y est fondu : les demandes vivent
 * dans « Mes cercles », Ma Légende dans « Mon activité ». « Modifier » ramène
 * sur Détails : c'est là que vivent les champs qu'il ouvre.
 */


const actionDeps = appProfileActionDeps;

/* SUR GRAND ÉCRAN, MES TROIS FACES CÔTE À CÔTE (#19345) : les colonnes Liens et Actions, à la demande — le téléphone n'en paie rien. */
const ProfileWideColumns = lazy(() => import('@/routes/profile-wide-columns').then((m) => ({ default: m.ProfileWideColumns })));
const WIDE_COLUMNS = 'mx-auto grid max-w-xl gap-6 pb-24 lg:max-w-7xl lg:grid-cols-[repeat(3,minmax(0,1fr))] lg:items-start';

/* MON PARTAGE DE BATTERIE (#14147) ET MON TÉLÉPHONE INJOIGNABLE (#18737) : un seul chunk — les deux coupures pour tous, et ce que ce navigateur ne fait pas. */
const MeDeviceSections = lazy(() => import('@/components/me-device-sections').then((m) => ({ default: m.MeDeviceSections })));

/* « VOIR COMME » (#18878) — ma Vitrine telle que chaque cercle la voit : son propre chunk, chargé à l'ouverture de la feuille. */
const VITRINE_PREVIEW = preloadable<ComponentProps<typeof VitrinePreviewSheetType>>(() => import('@/routes/profile-vitrine-preview').then((m) => ({ default: m.VitrinePreviewSheet })));
const prepareVitrine = (): void => void VITRINE_PREVIEW.preload().catch(() => undefined);

/* LA FEUILLE DU DÉCOR (#10632) — fermée à l'ouverture de l'écran : son propre chunk, préparé avec les noms du décor, donc prêt au toucher. */
const DECOR_SHEET = preloadable<ComponentProps<typeof ProfileDecorSheetType>>(() => import('@/components/profile-decor-sheet').then((m) => ({ default: m.ProfileDecorSheet })));

/* MES PUCES, MA VOIX, MES PUBLICATIONS (#19342) — les sections que la fiche d'un autre partage, en un chunk à la demande : l'écran est à son plafond de poids. */
const PARTS = () => import('@/routes/profile-vitrine-parts');
const ProfileFacts = lazy(() => PARTS().then((m) => ({ default: m.ProfileFacts })));
const ProfileVoiceSection = lazy(() => PARTS().then((m) => ({ default: m.ProfileVoiceSection })));
const ProfilePublicationsGrid = lazy(() => PARTS().then((m) => ({ default: m.ProfilePublicationsGrid })));

function editNotice(language: InterfaceLanguage, outcome: ProfileEditOutcome): string {
  if (outcome.status === 'saved') return translate(language, 'profile.saved');
  if (outcome.status === 'queued') return translate(language, 'profile.save.queued');
  if (outcome.status === 'offline') return translate(language, 'profile.save.offline');
  if (outcome.status === 'invalid') {
    const label = Object.entries(PROFILE_FIELD_LABELS).find(([field]) => field === outcome.field)?.[1];
    return label === undefined ? translate(language, 'profile.save.error') : translate(language, 'profile.save.invalid', { field: translate(language, label) });
  }
  return translate(language, 'profile.save.error');
}

function imageNotice(language: InterfaceLanguage, kind: ProfileImageKind, outcome: ImageUpdateOutcome): string {
  if (outcome.status === 'saved') return translate(language, kind === 'avatar' ? 'profile.avatar.updated' : 'profile.banner.updated');
  if (outcome.status === 'offline') return translate(language, 'profile.save.offline');
  if (outcome.status === 'cancelled') return translate(language, 'profile.image.cancelled');
  if (outcome.status === 'unreadable') return translate(language, 'profile.image.unreadable');
  if (outcome.status === 'refused' && outcome.code === UPLOAD_FORMAT_REFUSED) return translate(language, 'profile.image.formatRefused');
  return translate(language, kind === 'avatar' ? 'profile.avatar.error' : 'profile.banner.error');
}

type Identity = Pick<MyProfile, 'username' | 'displayName' | 'avatar' | 'banner'>;
type PrismCodes = Readonly<Record<PrismRank, string | null>>;

const identityOf = (profile: MyProfile | undefined, user: SessionUser | null): Identity | null => {
  if (profile !== undefined) return profile;
  if (user === null) return null;
  return { username: user.username, displayName: user.displayName ?? null, avatar: user.avatar ?? null, banner: null };
};

const prismOf = (profile: MyProfile | undefined, user: SessionUser | null): PrismCodes | null => {
  if (profile !== undefined) return profile;
  if (user === null) return null;
  return {
    systemLanguage: user.systemLanguage ?? null,
    regionalLanguage: user.regionalLanguage ?? null,
    customDestinationLanguage: user.customDestinationLanguage ?? null,
  };
};

/** W9 (#11315) — sans aperçu lisible (HEIC), l'image servie reste sous le voile
 * jusqu'au JPEG que la passerelle sert une fois la photo posée. */
const pendingImagesOf = ({ avatar, banner }: ImagesInFlight<ProfileImageKind>, profile: MyProfile | undefined): PendingImages => ({
  ...(avatar === undefined ? {} : { avatar: avatar.preview ?? profile?.avatar ?? '' }),
  ...(banner === undefined ? {} : { banner: banner.preview ?? profile?.banner ?? '' }),
});

const PROFILE_SECTIONS = { [PROFILE_LANGUAGES_SECTION]: 'profile-languages' } as const;

export default function ProfileScreen() {
  const language = currentInterfaceLanguage();
  const online = useOnline();
  const sessionUser = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user : null));
  const enabled = apiDeps.source === 'fixtures' || sessionUser !== null;

  const profileQuery = useQuery({ ...myProfileQueryOptions(apiDeps), enabled }, appQueryClient);
  /* LES COMPTEURS SE SYNCHRONISENT À CHAQUE OUVERTURE (#10092) — le cache se
     peint d'abord, la lecture repart même s'il est frais : ils bougent sous les
     gestes des autres. */
  const statsQuery = useQuery({ ...myStatsQueryOptions(apiDeps), enabled, refetchOnMount: 'always' }, appQueryClient);
  const profile = profileQuery.data;
  /* MON HUMEUR (#10530) — lue dans le corpus que le rail a déjà demandé (même
     clé, même fraîcheur que `useStatusMoods`) : rien n'est demandé à part. */
  const moodsQuery = useQuery({ ...statusMoodsQueryOptions(apiDeps), staleTime: staleWhileLive(appQueryClient, 60_000), enabled }, appQueryClient);
  const myId = profile?.id ?? sessionUser?.id;
  const mood = useMemo(() => (myId === undefined ? undefined : moodsByAuthor(moodsQuery.data ?? []).get(myId)), [moodsQuery.data, myId]);
  const [tab, selectTab, tabBase] = useProfileTab({ offered: MY_PROFILE_TABS, fallback: 'details' });
  useSectionFocusFromAddress(PROFILE_SECTIONS);
  const wide = useSyncExternalStore(subscribeWide, isWide, () => false);
  const { announcement: gestureAnnouncement, onGesture, onShare, onComment, onRepost, repostConfirm, menu } = usePostGesture();
  const gestures = useMemo(() => ({ onGesture, onShare, onComment, onRepost, menu }), [onGesture, onShare, onComment, onRepost, menu]);
  const announcePosts = useCallback((text: string) => setNotice({ text }), []);

  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ readonly text: string; readonly bytes?: number } | null>(null);
  const [openRank, setOpenRank] = useState<PrismRank | null>(null);
  const inFlight = useImagesInFlight<ProfileImageKind>();
  /* LE DÉCOR (#10632) — les entrées « Bannière » et « Contour » n'existent que si le serveur sert `profileDecor` ;
     leurs libellés et les noms des choix se chargent à la demande, une fois. */
  const [decorSide, setDecorSide] = useState<DecorSide | null>(null);
  const [vitrineOpen, setVitrineOpen] = useState(false);
  const openVitrine = useCallback(() => setVitrineOpen(true), []);
  /* PSEUDO, ADRESSE, NUMÉRO (#6326) — la feuille et ses textes viennent au premier toucher ; sans réseau pour les chercher, la page le dit. */
  const [credentials, setCredentials] = useState<{ readonly target: CredentialsTarget; readonly Sheet: typeof CredentialsSheetType } | null>(null);
  const openCredentials = async (target: CredentialsTarget) => {
    try {
      const sheets = await import('@/routes/profile-credentials-sheets');
      await sheets.prepareCredentials(language);
      setCredentials({ target, Sheet: sheets.CredentialsSheet });
    } catch {
      setNotice({ text: translate(language, 'profile.save.offline') });
    }
  };
  const closeVitrine = useCallback(() => setVitrineOpen(false), []);
  const [decorReady, setDecorReady] = useState(false);
  const [decorNames, setDecorNames] = useState<AppearanceNames | null>(null);
  const decorServed = profile?.profileDecor !== undefined;
  const designs = useDecorDesigns(profile?.profileDecor);
  const controllers = useRef<Partial<Record<ProfileImageKind, AbortController>>>({});
  const inputs = useRef<Partial<Record<ProfileImageKind, HTMLInputElement | null>>>({});

  useEffect(() => {
    if (notice === null) return undefined;
    const handle = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(handle);
  }, [notice]);

  useEffect(() => {
    if (!decorServed) return undefined;
    let live = true;
    void Promise.all([loadProfileDecorCatalog(language), appearanceNames(language)])
      .then(([, names]) => {
        if (!live) return;
        setDecorNames(names);
        setDecorReady(true);
        void DECOR_SHEET.preload().catch(() => undefined);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [decorServed, language]);

  useEffect(
    () => () => {
      Object.values(controllers.current).forEach((controller) => controller?.abort());
    },
    [],
  );

  const identity = identityOf(profile, sessionUser);
  /* UNE SEULE COULEUR D'ACCENT DE PROFIL (#10741) : celle que voient les autres. */
  const accent = myId === undefined ? DECOR_ACCENT : authorAccentColor(myId, identity?.displayName ?? identity?.username ?? '');
  const prism = prismOf(profile, sessionUser);
  const editing = draft !== null;

  const save = async () => {
    if (draft === null || profile === undefined) return;
    if (Object.keys(draftIssues(profile, draft)).length > 0) return;
    const patch = draftPatch(profile, draft);
    if (Object.keys(patch).length === 0) {
      setDraft(null);
      return;
    }
    const typed = draft;
    setDraft(null);
    setSaving(true);
    const outcome = await performProfileEdit({ patch, deps: actionDeps() });
    setSaving(false);
    if (outcome.status !== 'saved' && outcome.status !== 'queued') setDraft(typed);
    setNotice({ text: editNotice(language, outcome) });
  };

  const editPrism = async (patch: ProfilePatch) => {
    const outcome = await performProfileEdit({ patch, deps: actionDeps() });
    if (outcome.status !== 'saved') setNotice({ text: editNotice(language, outcome) });
  };

  const chooseLanguage = (rank: PrismRank, code: string) => {
    setOpenRank(null);
    void editPrism({ [rank]: code });
  };

  const uploadImage = async (kind: ProfileImageKind, file: File) => {
    const flight = inFlight.start(kind, file);
    const controller = new AbortController();
    controllers.current = { ...controllers.current, [kind]: controller };
    const outcome = await performImageUpdate({ kind, file, signal: controller.signal, onProgress: flight.report, deps: actionDeps() });
    flight.land();
    setNotice({ text: imageNotice(language, kind, outcome), ...(outcome.status === 'saved' ? { bytes: outcome.bytesSent } : {}) });
  };

  /* #17256 — l'image choisie passe par la retouche de la capture, au format
     de sa cible ; seule l'image retouchée part, Annuler ne pose rien. */
  const retouch = useEntityImageEdit<ProfileImageKind>({ deliver: (kind, file) => void uploadImage(kind, file) });

  const equipDecor = async (side: DecorSide, choice: ServedProfileDecorItem | null) => {
    const equipped = profile?.profileDecor?.[side] ?? null;
    if (equipped?.pack === choice?.pack && equipped?.item === choice?.item) return;
    const outcome = await equipProfileDecor({ queryClient: appQueryClient, deps: apiDeps, side, choice });
    if (outcome.status === 'refused') setNotice({ text: translateProfileDecor(language, 'profileDecor.refused') });
    if (outcome.status === 'error') setNotice({ text: translateProfileDecor(language, 'profileDecor.error') });
  };

  const decorLabel = (item: ServedProfileDecorItem | null | undefined, table: 'designs' | 'rings' | 'frames'): string | null =>
    item === null || item === undefined ? null : (decorNames?.[table][item.item] ?? item.item);

  const openSheetRank = PRISM_RANKS.find((entry) => entry.rank === openRank);

  return (
    <div className="flex h-dvh flex-col overflow-hidden pt-safe">
      <ProfileHeaderBar
        language={language}
        editing={editing}
        saving={saving}
        ready={profile !== undefined}
        onEdit={() => {
          if (profile === undefined) return;
          selectTab('details');
          setDraft(draftOf(profile));
        }}
        onCancel={() => setDraft(null)}
        onSave={() => void save()}
        saveBlocked={profile !== undefined && draft !== null && Object.keys(draftIssues(profile, draft)).length > 0}
      />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <div data-me-columns={wide ? '3' : '1'} className={WIDE_COLUMNS} style={{ paddingTop: PROFILE_TOP_RESERVE }}>
          {/* LA VITRINE — le même nœud à toute largeur : franchir le seuil ne remonte ni ne relit rien. */}
          <div data-me-face="vitrine" className="grid min-w-0 gap-6" {...(wide ? { role: 'region', 'aria-label': translate(language, 'userProfile.relation.face.vitrine') } : {})}>
          {online ? null : <ProfileOfflineNotice language={language} />}
          {identity === null ? (
            <ProfileHeroSkeleton />
          ) : (
            <ProfileHero
              language={language}
              profile={identity}
              editing={editing && online}
              pending={pendingImagesOf(inFlight.images, profile)}
              progress={{ avatar: inFlight.images.avatar?.progress ?? null, banner: inFlight.images.banner?.progress ?? null }}
              onPick={(kind) => {
                retouch.warm();
                inputs.current[kind]?.click();
              }}
              onCancelUpload={(kind) => controllers.current[kind]?.abort()}
              game={
                <>
                  <GameBannerOwnSlot enabled={enabled} />
                  {profile === undefined ? null : <VitrineEntry language={language} onOpen={openVitrine} onPrepare={prepareVitrine} />}
                </>
              }
              mood={mood}
              moodAuthorId={myId}
              decor={designs}
              accent={accent}
            />
          )}
          {profile === undefined ? null : <MembershipLine language={language} createdAt={profile.createdAt} now={new Date()} />}
          <Suspense fallback={null}>
            <ProfileFacts language={language} languages={prism === null ? undefined : PRISM_RANKS.map(({ rank }) => prism[rank])} city={profile?.city} />
          </Suspense>
          <ProfileTabs language={language} tabs={MY_PROFILE_TABS} active={tab} onChange={selectTab} idBase={tabBase} />
          <MeeshySegmentedPages selection={tab} order={MY_PROFILE_TABS}>
            {(shown) => (
              <ProfileTabPanel idBase={tabBase} tab={shown}>
                {shown === 'posts' ? (
                  <ProfilePostsPanel
                    language={language}
                    authorId={profile?.id ?? sessionUser?.id ?? null}
                    stats={null}
                    own
                    online={online}
                    gestures={gestures}
                    announce={announcePosts}
                  />
                ) : (
                  <>
                    <ProfileCircles language={language} enabled={enabled} online={online} />
                    {profile === undefined ? (
                      profileQuery.status === 'error' ? (
                        <ProfileLoadError language={language} retrying={profileQuery.isFetching} onRetry={() => void profileQuery.refetch()} />
                      ) : (
                        <ProfileSectionsSkeleton language={language} />
                      )
                    ) : (
                      <>
                        <IdentitySection language={language} profile={profile} editing={editing} draft={draft} onDraft={setDraft} onChangeUsername={() => void openCredentials('username')} />
                        <ContactSection language={language} email={profile.email} phone={profile.phone} onChangeContact={(channel) => void openCredentials(channel)} />
                        {decorServed && decorReady ? (
                          <DecorEntries
                            language={language}
                            names={{
                              banner: decorLabel(profile.profileDecor?.banner, 'designs'),
                              bannerFrame: decorLabel(profile.profileDecor?.bannerFrame, 'frames'),
                              avatarRing: decorLabel(profile.profileDecor?.avatarRing, 'rings'),
                            }}
                            disabled={!online}
                            onOpen={setDecorSide}
                          />
                        ) : null}
                      </>
                    )}
                    {prism === null ? null : (
                      <LanguagesSection
                        language={language}
                        systemLanguage={prism.systemLanguage}
                        regionalLanguage={prism.regionalLanguage}
                        customDestinationLanguage={prism.customDestinationLanguage}
                        disabled={!enabled}
                        onOpen={setOpenRank}
                        onClear={(rank) => void editPrism({ [rank]: '' })}
                      />
                    )}
                    <ActivitySection
                      language={language}
                      stats={statsQuery.data ?? null}
                      loading={statsQuery.isPending}
                      failed={statsQuery.isError && statsQuery.data === undefined}
                      retrying={statsQuery.isFetching}
                      online={online}
                      onRetry={() => void statsQuery.refetch()}
                    />
                    {myId === undefined ? null : (
                      <Suspense fallback={null}>
                        <ProfileVoiceSection
                          language={language}
                          ownerId={myId}
                          own
                          accent={accent}
                          {...(profile?.voicePublic === undefined ? {} : { voicePublic: profile.voicePublic })}
                          {...(profile?.voiceSampleUrl === undefined ? {} : { voiceSampleUrl: profile.voiceSampleUrl })}
                          {...(profile?.voiceSampleDurationMs === undefined ? {} : { voiceSampleDurationMs: profile.voiceSampleDurationMs })}
                        />
                        <ProfilePublicationsGrid language={language} authorId={myId} onAll={() => selectTab('posts')} />
                      </Suspense>
                    )}
                    {wide ? null : (
                      <>
                        <SavedContentSection language={language} />
                        <Suspense fallback={null}>
                          <MeDeviceSections language={language} />
                        </Suspense>
                      </>
                    )}
                  </>
                )}
              </ProfileTabPanel>
            )}
          </MeeshySegmentedPages>
          </div>
          {wide ? (
            <Suspense fallback={null}>
              <ProfileWideColumns
                language={language}
                actions={
                  <>
                    <SavedContentSection language={language} />
                    <Suspense fallback={null}>
                      <MeDeviceSections language={language} />
                    </Suspense>
                  </>
                }
              />
            </Suspense>
          ) : null}
        </div>
      </main>
      {(['avatar', 'banner'] as const).map((kind) => (
        <input
          key={kind}
          ref={(element) => {
            inputs.current = { ...inputs.current, [kind]: element };
          }}
          type="file"
          accept={PROFILE_IMAGE_ACCEPT}
          data-profile-file={kind}
          tabIndex={-1}
          aria-hidden="true"
          hidden
          onChange={(event) => retouch.pick(kind, event)}
        />
      ))}
      {retouch.layer}
      {vitrineOpen && profile !== undefined ? (
        <Suspense fallback={null}>
          <VITRINE_PREVIEW.Component language={language} profile={profile} onClose={closeVitrine} />
        </Suspense>
      ) : null}
      {credentials === null ? null : (
        <credentials.Sheet
          target={credentials.target}
          language={language}
          deps={actionDeps()}
          online={online}
          onClose={() => setCredentials(null)}
          onSaved={() => setNotice({ text: translate(language, 'profile.saved') })}
        />
      )}
      {decorSide === null || !decorReady ? null : (
        <Suspense fallback={null}>
          <DECOR_SHEET.Component
            side={decorSide}
            language={language}
            current={profile?.profileDecor?.[decorSide] ?? null}
            accent={accent}
            onChoose={(choice) => void equipDecor(decorSide, choice)}
            onClose={() => setDecorSide(null)}
          />
        </Suspense>
      )}
      {openSheetRank === undefined || prism === null ? null : (
        <LanguageSheet
          title={translate(language, openSheetRank.title)}
          {...(prism[openSheetRank.rank] === null ? {} : { selected: prism[openSheetRank.rank] ?? '' })}
          onSelect={(code) => chooseLanguage(openSheetRank.rank, code)}
          onClose={() => setOpenRank(null)}
        />
      )}
      <p
        role="status"
        aria-live="polite"
        data-profile-notice
        {...(notice?.bytes === undefined ? {} : { 'data-uploaded-bytes': String(notice.bytes) })}
        className="pointer-events-none fixed inset-x-4 bottom-6 mx-auto max-w-sm rounded-chip px-4 py-2.5 text-center text-caption font-semibold empty:hidden"
        style={{ color: 'var(--color-ios-surface)', backgroundColor: 'var(--color-ios-ink)' }}
      >
        {notice?.text ?? gestureAnnouncement}
      </p>
      {repostConfirm}
    </div>
  );
}
