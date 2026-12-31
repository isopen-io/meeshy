import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useId, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import { ADMIN_PERMISSIONS_QUERY_KEY, type AdminIdentity } from '@/lib/api/admin';
import {
  conversationMembersQueryOptions,
  flattenConversationMembers,
  memberFromParticipant,
} from '@/lib/api/conversation-members';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { sessionStore } from '@/lib/api/session';
import type { Conversation } from '@/lib/api/types';
import { departureKindsOf, departureStore, type DepartureKind } from '@/lib/conversation-departure';
import { useGamePrefs } from '@/lib/game/preferences';
import { conversationStore, effectiveFlagsOf } from '@/lib/conversation-store';
import { translate } from '@/lib/i18n-catalog';
import { translateConversationManage } from '@/lib/i18n-conversation-manage-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { personSettingsDepsOf } from '@/lib/relations/person-settings-reads';
import { peerOf } from '@/lib/view/conversation';
import { managementOf } from '@/lib/view/conversation-management';
import { mayAskGroupChallenge } from '@/lib/view/group-challenge';
import { rowConversationActions } from '@/lib/view/row-actions';
import { shareConversationLink, type ConversationShareOutcome } from '@/lib/view/conversation-share-link';
import type { PortailPartage } from '@/lib/view/invitation';
import { canCreateShareLink } from '@/lib/view/share-link-eligibility';
import type { StoryRingOf } from '@/lib/view/use-author-story-rings';
import { useConversationManageCatalog } from '@/lib/view/use-conversation-manage-catalog';
import { useDetailsScroll } from '@/lib/view/use-details-scroll';
import { encryptionModeSwitchGesture } from '@/lib/view/conversation-encryption-switch-gesture';
import { plaintextDirectGesture } from '@/lib/view/plaintext-direct-gesture';
import { href, navigate } from '@/routes/route-table';

import { ConversationDetailsCompactTitle, ConversationDetailsHeader } from './conversation-details-header';
import { ConversationMembersSection } from './conversation-details-members';
import { ConversationBannedMembersSection } from './conversation-banned-members';
import { ConversationAppearanceEntry } from './conversation-appearance-entry';
import type { AppearanceReadingMode } from '@/lib/reading-mode/appearance-reading-mode';
import { ConversationMediaSection } from './conversation-media-section';
import { ConversationPinnedSection } from './conversation-pinned-section';
import { ConversationOptionsSection } from './conversation-options-section';
import { Glyph, GlyphSvg } from './glyph';
import { CONVERSATION_DETAILS_GLYPHS } from './glyphs-conversation-details';
import { PinnedTabs, pinnedTabId, pinnedTabPanelId, type PinnedTab } from './pinned-tabs';
import { Sheet } from './sheet';

/** LES RÉGLAGES DU GROUPE, À LA DEMANDE (#17909) — derrière la roue de l'en-tête, pour qui en a le rang. */
const ConversationSettingsSheet = lazy(() => import('./conversation-settings-sheet').then((m) => ({ default: m.ConversationSettingsSheet })));

/**
 * LA SECTION « STATISTIQUES », À LA DEMANDE (#7835) — ni ses calculs ni son
 * catalogue ne voyagent avec la feuille tant qu'elle n'est pas montrée.
 */
const ConversationStatsSection = lazy(() => import('./conversation-stats-section').then((m) => ({ default: m.ConversationStatsSection })));

/**
 * LA SECTION « CHIFFREMENT », À LA DEMANDE (#12880) — même mécanique : ni son
 * explication ni son catalogue ne voyagent avec la feuille tant qu'elle n'est
 * pas montrée. Placée, comme la rangée de sécurité d'iOS, sous les actions.
 */
/* LE DÉFI DU GROUPE (#21069) — chargé à la demande, pour un groupe seulement : un tête-à-tête n'en paie aucun octet. */
const ConversationGroupChallengeSection = lazy(() =>
  import('./conversation-group-challenge-section').then((m) => ({ default: m.ConversationGroupChallengeSection })),
);
const ConversationEncryptionSection = lazy(() => import('./conversation-encryption-section').then((m) => ({ default: m.ConversationEncryptionSection })));

/**
 * LA BATTERIE DE L'AUTRE, À LA DEMANDE (#14147) — dans un direct avec un Proche ou un Sang seulement : le détail
 * pendant un épisode, le relevé à la demande entre Sangs, et ce que je reçois de sa batterie.
 */
const ConversationBatterySection = lazy(() => import('./battery-panel').then((m) => ({ default: m.ConversationBatterySection })));
/** LE TÉLÉPHONE INJOIGNABLE DE L'AUTRE (#18737) — dans un direct, seulement pendant un état servi : l'heure et la cause probable. */
const ConversationPhoneReachabilitySection = lazy(() => import('./phone-reachability-panel').then((m) => ({ default: m.ConversationPhoneReachabilitySection })));
/** L'INACTIVITÉ DE L'AUTRE (#18738) — dans un direct avec un Sang : l'alerte servie, et « Prévenir si je ne réponds pas ». */
const ConversationFallSection = lazy(() => import('./fall-panel').then((m) => ({ default: m.ConversationFallSection })));
const ConversationInactivitySection = lazy(() => import('./inactivity-panel').then((m) => ({ default: m.ConversationInactivitySection })));
/** « EN APPEL » DE L'AUTRE (#18753) — dans un direct avec un Sang : l'état servi, jamais avec qui, et « Montrer que je suis en appel ». */
const ConversationPhoneCallSection = lazy(() => import('./phone-call-panel').then((m) => ({ default: m.ConversationPhoneCallSection })));
const ConversationLocalTimeSection = lazy(() => import('./local-time-panel').then((m) => ({ default: m.ConversationLocalTimeSection })));
const ConversationSleepSection = lazy(() => import('./sleep-panel').then((m) => ({ default: m.ConversationSleepSection })));
/** LE MODE DE DÉPLACEMENT DE L'AUTRE (#18742) — dans un direct avec un Sang : l'état servi, jamais où, et « Partager mon mode de déplacement ». */
const ConversationMotionSection = lazy(() => import('./motion-panel').then((m) => ({ default: m.ConversationMotionSection })));
/** LA DISTANCE D'UN SANG (#18752) — dans un direct avec un Sang : « à 3,2 km » tant que le serveur la sert ; aucun réglage. */
const ConversationDistanceSection = lazy(() => import('./blood-distance-panel').then((m) => ({ default: m.ConversationDistanceSection })));
/** « JE NE ME SENS PAS BIEN » D'UN SANG (#18749) — dans un direct : l'état servi, et « Le prévenir quand je ne me sens pas bien ». */
const ConversationCallAvailabilitySection = lazy(() => import('./call-availability-panel').then((m) => ({ default: m.ConversationCallAvailabilitySection })));
const ConversationUnwellSection = lazy(() => import('./unwell-panel').then((m) => ({ default: m.ConversationUnwellSection })));
/** LES PAS DU JOUR D'UN SANG (#18750) — dans un direct : « 6 400 pas · 4,2 km aujourd'hui », et « Partager mes pas du jour avec … ». */
const ConversationStepsSection = lazy(() => import('./steps-panel').then((m) => ({ default: m.ConversationStepsSection })));

/**
 * **LES DÉTAILS D'UNE CONVERSATION** (#7829, #17909) — `ConversationInfoSheet.swift` : un seul bloc qui défile.
 * L'EN-TÊTE (bannière, visage, nom, type, membres), les actions « Partager un lien » et « Quitter », la sécurité et
 * les épinglés s'en vont avec le contenu ; la barre d'ONGLETS s'épingle en haut, sous la barre compacte de la feuille :
 *
 * - « Membres » : la liste, que celui qui en a le rang GÈRE (#10613), et les bannis ;
 * - « Médias » : l'aperçu et l'entrée vers « Médias, liens et documents » (#7834, #8103) ;
 * - « Stats » (#7835), réservées à un compte : la passerelle les refuse à un visiteur, la fiche ne les demande pas ;
 * - « Options » : ce que le lecteur règle pour lui (#7836), le fond et la couleur, « Supprimer pour moi » (#7285).
 *
 * Fermer et la roue des réglages du groupe (`conversation-settings-sheet.tsx`) ne défilent jamais. Les mots de la
 * gestion vivent dans leur propre catalogue, chargé avec la feuille (`i18n-conversation-manage-catalog.ts`).
 *
 * Une FEUILLE du fil, pas une adresse (D-118) : comme sur iOS, elle se pose
 * au-dessus du fil qui garde son défilement, le retour matériel la referme
 * (`Sheet` → `useBackDismiss`), et tout ce qu'elle peint d'abord est DÉJÀ dans
 * la mémoire du fil — la conversation et ses participants en cache.
 *
 * CACHE D'ABORD : les participants que la conversation porte (cinq au plus
 * dans la liste) se peignent à l'ouverture ; la page de la passerelle les
 * remplace quand elle arrive. Le squelette ne paraît que si le cache est VIDE.
 */
type DetailsTab = 'members' | 'media' | 'stats' | 'options';

type ShareState = { readonly busy: boolean; readonly feedback: string | null };

const feedbackOf = (outcome: ConversationShareOutcome, language: ReturnType<typeof currentInterfaceLanguage>): string | null => {
  switch (outcome.kind) {
    case 'shared':
    case 'cancelled':
      return null;
    case 'copied':
      return translate(language, 'conversation.details.share.copied');
    case 'failed':
      return translate(language, 'conversation.details.share.failed');
    case 'unavailable':
      return translate(language, 'conversation.details.share.unavailable', { url: outcome.url });
  }
};

export function ConversationDetailsSheet({
  conversation,
  title,
  accent,
  viewerId,
  storyRingOf,
  deps,
  origin,
  portail,
  onClose,
  onJumpToMessage,
  canJumpTo,
  onRequestDeparture,
  focus,
  readingMode,
}: {
  readonly conversation: Conversation;
  readonly title: string;
  readonly accent: string;
  readonly viewerId: string;
  readonly storyRingOf?: StoryRingOf | undefined;
  readonly deps: ConversationsDeps;
  readonly origin: string;
  readonly portail?: PortailPartage | undefined;
  readonly onClose: () => void;
  /** « Aller au message » depuis l'écran des médias — le fil referme la feuille et y saute. */
  readonly onJumpToMessage?: ((messageId: string) => void) | undefined;
  readonly canJumpTo?: ((messageId: string) => boolean) | undefined;
  /**
   * QUITTER, SUPPRIMER POUR MOI (#7837, #7285) — l'hôte qui sait partir : il
   * DEMANDE le geste, que la coquille confirme (`requestDeparture`). Absent
   * (visiteur sans compte), aucun des deux n'est rendu.
   */
  readonly onRequestDeparture?: ((kind: DepartureKind) => void) | undefined;
  /**
   * OÙ LA FICHE S'OUVRE (revue #11211) — « Inviter » depuis le menu d'une
   * ligne ouvre l'ajout de membres, « Gérer les membres » amène la liste en
   * vue. Absent, la fiche s'ouvre sur sa tête.
   */
  readonly focus?: 'invite' | 'members' | undefined;
  /** Le mode d'affichage du fil (#24154) : depuis le fil, il se règle avec le fond. */
  readonly readingMode?: AppearanceReadingMode | undefined;
}) {
  const language = currentInterfaceLanguage();
  const queryClient = useQueryClient();
  const manageReady = useConversationManageCatalog(language);
  const management = managementOf(conversation);
  const muted = useStore(conversationStore, (state) => effectiveFlagsOf(conversation, state.overrides).isMuted);
  const query = useInfiniteQuery(conversationMembersQueryOptions(deps, conversation.id));
  useMembersLive({ deps, queryClient, conversationId: conversation.id, viewerId });
  const served = flattenConversationMembers(query.data);
  const members = served ?? conversation.participants.map(memberFromParticipant);
  const total = query.data?.pages[0]?.totalCount ?? conversation.memberCount;
  const capped = query.data === undefined && conversation.memberCountCapped === true;
  const countLabel = translate(language, total === 1 ? 'conversation.details.members.one' : 'conversation.details.members.other', {
    count: `${total}${capped ? '+' : ''}`,
  });

  /**
   * LES STATISTIQUES (#7835) — un compte INSCRIT seulement : `GET
   * /conversations/:id/stats` refuse un invité ou un visiteur (`requiredAuth`,
   * `allowAnonymous: false`). Pour eux, rien n'est demandé ni montré.
   */
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated') || deps.source === 'fixtures';
  const { hidden: gameHidden } = useGamePrefs();
  const askGroupChallenge = mayAskGroupChallenge({ type: conversation.type, signedIn, gameHidden });
  const batteryPeer = peerOf(conversation, viewerId);
  const batteryPeerId = batteryPeer?.userId ?? batteryPeer?.user?.id ?? undefined;
  /* #26646 — ce que je règle pour elle se lit une fois pour toutes les sections. */
  const personDeps = personSettingsDepsOf(deps);

  /* #12966 — la conversation non chiffrée à côté d'un tête-à-tête chiffré : la feuille se referme, le fil s'ouvre. */
  const plaintextDirect = plaintextDirectGesture({
    deps,
    conversation,
    viewerId,
    fallbackName: title,
    online: () => navigator.onLine,
    go: (id) => {
      onClose();
      navigate(href('thread', { conversation: id }));
    },
  });

  /* #14648 — monter le mode d'une conversation que le serveur lit (tête-à-tête ou groupe, au droit servi) ; une identité stable, l'état servi se lit une fois. */
  const modeSwitch = useMemo(
    () => encryptionModeSwitchGesture({ deps, queryClient, conversationId: conversation.id, online: () => navigator.onLine }),
    [deps, queryClient, conversation.id],
  );

  /* RENDRE OBSOLÈTE (#14645, #14653) — la loi du menu de la ligne (`obsolete`), le mot du catalogue de gestion ;
     un refus de la passerelle le retire aussitôt, feuille ouverte (#14690). */
  const obsoleteRefused = useStore(departureStore, (state) => state.obsoleteRefused.includes(conversation.id));
  const mayObsolete =
    manageReady &&
    !obsoleteRefused &&
    rowConversationActions({
      conversation,
      viewer: {
        id: viewerId,
        hasAccount: true,
        isAnonymous: false,
        platformRole: queryClient.getQueryData<AdminIdentity>(ADMIN_PERMISSIONS_QUERY_KEY)?.role ?? null,
      },
    }).obsolete;
  const departures: readonly DepartureKind[] =
    onRequestDeparture === undefined ? [] : [...departureKindsOf(conversation), ...(mayObsolete ? (['obsolete'] as const) : [])];
  const closing = departures.filter((kind) => kind !== 'leave');
  const canLeave = departures.includes('leave');

  /* LES ONGLETS (#17909) — les mots de gestion arrivent avec la fiche ; sans eux, « Membres » et « Médias » ont ceux de l'interface. */
  const tabsId = useId();
  const { scrollerRef, nameRef, compactRef, tabsRef, panelRef, showPanelStart } = useDetailsScroll();
  const offersOptions = manageReady && (signedIn || closing.length > 0);
  const tabs = detailsTabs({ language, manageReady, signedIn, offersOptions });
  const [chosen, setChosen] = useState<DetailsTab>('members');
  const active = tabs.some(({ id }) => id === chosen) ? chosen : 'members';
  /* « Inviter » ouvre l'ajout à l'arrivée, pas à chaque retour sur « Membres ». */
  const [entry, setEntry] = useState(focus);
  const openTab = (tab: DetailsTab) => {
    showPanelStart();
    setEntry(undefined);
    setChosen(tab);
  };
  const maySettle = manageReady && management.editIdentity;
  const [settling, setSettling] = useState(false);
  const canShare = canCreateShareLink(conversation);
  const [share, setShare] = useState<ShareState>({ busy: false, feedback: null });
  const onShare = async () => {
    setShare({ busy: true, feedback: null });
    const outcome = await shareConversationLink({
      deps,
      conversationId: conversation.id,
      origin,
      ...(portail === undefined ? {} : { portail }),
    });
    setShare({ busy: false, feedback: feedbackOf(outcome, language) });
  };

  return (
    <Sheet
      title={translate(language, 'conversation.details.title')}
      headline={<ConversationDetailsCompactTitle conversation={conversation} viewerId={viewerId} title={title} accent={accent} language={language} barRef={compactRef} />}
      {...(maySettle
        ? {
            accessory: (
              <button
                type="button"
                onClick={() => setSettling(true)}
                aria-label={translateConversationManage(language, 'conversationManage.settings.section')}
                data-conversation-details-settings
                className="btn-press grid shrink-0 place-items-center rounded-chip focus-visible:outline-2 focus-visible:-outline-offset-2"
                style={{ minHeight: 44, minWidth: 44, color: 'var(--color-ios-ink-2)', outlineColor: 'var(--accent)' }}
              >
                <GlyphSvg glyph={CONVERSATION_DETAILS_GLYPHS.gear} size={22} />
              </button>
            ),
          }
        : {})}
      bodyAs="div"
      onClose={onClose}
    >
      <div ref={scrollerRef} className="relative flex-1 overflow-y-auto" data-conversation-details>
        <ConversationDetailsHeader
          conversation={conversation}
          viewerId={viewerId}
          title={title}
          accent={accent}
          language={language}
          countLabel={countLabel}
          manageReady={manageReady}
          muted={muted}
          nameRef={nameRef}
        />

        {canShare || canLeave ? (
          <div className="flex flex-col items-center gap-2 px-4 pb-6">
            <div className="flex flex-wrap justify-center gap-2">
              {canShare ? (
                <button
                  type="button"
                  disabled={share.busy}
                  aria-busy={share.busy}
                  onClick={() => void onShare()}
                  data-conversation-details-share
                  className="flex items-center gap-2 rounded-chip px-4 font-semibold disabled:opacity-50"
                  style={{ minHeight: 44, color: 'var(--color-ios-on-brand)', backgroundColor: 'var(--accent)' }}
                >
                  <Glyph name="linkSimple" size={18} />
                  {share.busy ? translate(language, 'conversation.details.share.busy') : translate(language, 'conversation.details.share')}
                </button>
              ) : null}
              {canLeave ? (
                <DepartureButton kind="leave" language={language} onPress={() => onRequestDeparture?.('leave')} />
              ) : null}
            </div>
            <p role="status" aria-live="polite" className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
              {share.feedback ?? ''}
            </p>
          </div>
        ) : null}

        <Suspense fallback={null}>
          <ConversationEncryptionSection conversation={conversation} plaintextDirect={plaintextDirect} modeSwitch={modeSwitch} />
        </Suspense>

        {signedIn && batteryPeerId !== undefined ? (
          <Suspense fallback={null}>
            <ConversationFallSection userId={batteryPeerId} name={title} language={language} deps={personDeps} />
            <ConversationUnwellSection userId={batteryPeerId} name={title} language={language} deps={personDeps} />
            <ConversationInactivitySection userId={batteryPeerId} name={title} language={language} deps={personDeps} />
            <ConversationCallAvailabilitySection userId={batteryPeerId} name={title} language={language} deps={personDeps} />
            <ConversationPhoneCallSection userId={batteryPeerId} name={title} language={language} deps={personDeps} />
            <ConversationLocalTimeSection userId={batteryPeerId} language={language} />
            <ConversationSleepSection userId={batteryPeerId} name={title} language={language} deps={personDeps} />
            <ConversationMotionSection userId={batteryPeerId} name={title} language={language} deps={personDeps} />
            <ConversationStepsSection userId={batteryPeerId} name={title} language={language} deps={personDeps} />
            <ConversationDistanceSection userId={batteryPeerId} name={title} language={language} />
            <ConversationPhoneReachabilitySection userId={batteryPeerId} language={language} />
            <ConversationBatterySection userId={batteryPeerId} name={title} language={language} deps={personDeps} />
          </Suspense>
        ) : null}

        <ConversationPinnedSection
          conversationId={conversation.id}
          deps={deps}
          {...(onJumpToMessage === undefined ? {} : { onJumpToMessage })}
        />

        {askGroupChallenge ? (
          <Suspense fallback={null}>
            <ConversationGroupChallengeSection conversationId={conversation.id} deps={deps} />
          </Suspense>
        ) : null}

        <PinnedTabs
          label={translate(language, 'conversation.details.title')}
          tabs={tabs}
          active={active}
          onChange={openTab}
          idBase={tabsId}
          accent="var(--accent)"
          marker="details"
          barRef={tabsRef}
        />
        <div
          ref={panelRef}
          role="tabpanel"
          id={pinnedTabPanelId(tabsId, active)}
          aria-labelledby={pinnedTabId(tabsId, active)}
          data-details-panel={active}
          className="min-h-full pt-4"
        >
          {active === 'members' ? (
            <>
              <ConversationMembersSection
                conversation={conversation}
                members={members}
                pending={query.isPending}
                failed={query.isError}
                onRetry={() => void query.refetch()}
                hasMore={query.hasNextPage === true}
                loadingMore={query.isFetchingNextPage}
                onMore={() => void query.fetchNextPage()}
                viewerId={viewerId}
                accent={accent}
                deps={deps}
                language={language}
                manageReady={manageReady}
                {...(entry === undefined ? {} : { focus: entry })}
                {...(storyRingOf === undefined ? {} : { storyRingOf })}
              />
              {manageReady && management.liftBans ? (
                <ConversationBannedMembersSection conversationId={conversation.id} accent={accent} deps={deps} language={language} />
              ) : null}
            </>
          ) : null}

          {active === 'media' ? (
            <ConversationMediaSection
              conversationId={conversation.id}
              viewerId={viewerId}
              accent={accent}
              deps={deps}
              {...(onJumpToMessage === undefined ? {} : { onJumpToMessage })}
              {...(canJumpTo === undefined ? {} : { canJumpTo })}
            />
          ) : null}

          {active === 'stats' ? (
            <Suspense fallback={null}>
              <ConversationStatsSection conversationId={conversation.id} deps={deps} />
            </Suspense>
          ) : null}

          {active === 'options' && signedIn ? (
            <>
              <ConversationOptionsSection conversation={conversation} viewerId={viewerId} deps={deps} language={language} />
              <ConversationAppearanceEntry conversation={conversation} accent={accent} deps={deps} language={language} readingMode={readingMode} />
            </>
          ) : null}

          {closing.length > 0 && (active === 'options' || !offersOptions) ? (
            <div className="flex flex-wrap justify-center gap-2 px-4 pb-8">
              {closing.map((kind) => (
                <DepartureButton key={kind} kind={kind} language={language} onPress={() => onRequestDeparture?.(kind)} />
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {settling && maySettle ? (
        <Suspense fallback={null}>
          <ConversationSettingsSheet conversation={conversation} title={title} accent={accent} deps={deps} language={language} management={management} onClose={() => setSettling(false)} />
        </Suspense>
      ) : null}
    </Sheet>
  );
}

/** Les onglets que ce lecteur a : « Stats » et « Options » demandent un compte, « Options » porte aussi les départs. */
function detailsTabs({
  language,
  manageReady,
  signedIn,
  offersOptions,
}: {
  readonly language: ReturnType<typeof currentInterfaceLanguage>;
  readonly manageReady: boolean;
  readonly signedIn: boolean;
  readonly offersOptions: boolean;
}): readonly PinnedTab<DetailsTab>[] {
  const own = (key: 'members' | 'media' | 'stats' | 'options') => translateConversationManage(language, `conversationManage.tab.${key}`);
  return [
    { id: 'members', label: manageReady ? own('members') : translate(language, 'conversation.details.members.section'), icon: <Glyph name="users" size={18} /> },
    { id: 'media', label: manageReady ? own('media') : translate(language, 'conversation.details.media.section'), icon: <Glyph name="image" size={18} /> },
    ...(signedIn && manageReady ? [{ id: 'stats' as const, label: own('stats'), icon: <GlyphSvg glyph={CONVERSATION_DETAILS_GLYPHS.chartBar} size={18} /> }] : []),
    ...(offersOptions ? [{ id: 'options' as const, label: own('options'), icon: <GlyphSvg glyph={CONVERSATION_DETAILS_GLYPHS.slidersHorizontal} size={18} /> }] : []),
  ];
}

/**
 * UN GESTE DE DÉPART — à la place qu'iOS lui donne : « Quitter » à côté de
 * « Partager » (`ConversationInfoSheet.swift`, rangée d'actions), « Supprimer
 * pour moi » en bas (`ConversationPreferencesTab.swift`). Texte rouge, jamais du
 * blanc sur du rouge (`ConfirmDialog`) ; 44 px au moins.
 */
function DepartureButton({
  kind,
  language,
  onPress,
}: {
  readonly kind: DepartureKind;
  readonly language: ReturnType<typeof currentInterfaceLanguage>;
  readonly onPress: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      data-conversation-departure={kind}
      className="flex items-center gap-2 rounded-chip px-4 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{
        minHeight: 44,
        color: 'var(--color-error)',
        border: '1.5px solid color-mix(in srgb, var(--color-error) 55%, transparent)',
        outlineColor: 'var(--color-error)',
      }}
    >
      <span aria-hidden className="grid place-items-center">
        <GlyphSvg glyph={kind === 'leave' ? CONVERSATION_DETAILS_GLYPHS.signOut : CONVERSATION_DETAILS_GLYPHS.trash} size={18} />
      </span>
      {kind === 'obsolete'
        ? translateConversationManage(language, 'conversationManage.obsolete')
        : translate(language, kind === 'leave' ? 'conversation.departure.leave' : 'conversation.departure.delete')}
    </button>
  );
}

/**
 * LA FEUILLE OUVERTE ÉCOUTE LES MEMBRES (#10613) — `participant:role-updated`,
 * départs, bannissements et arrivées, sur la socket vivante, le temps où elle
 * est montée (`watchLiveSocket`). Le temps réel se charge à la demande : la
 * feuille n'en importe rien statiquement.
 */
function useMembersLive(params: {
  readonly deps: ConversationsDeps;
  readonly queryClient: ReturnType<typeof useQueryClient>;
  readonly conversationId: string;
  readonly viewerId: string;
}): void {
  const { deps, queryClient, conversationId, viewerId } = params;
  useEffect(() => {
    if (deps.source !== 'gateway') return undefined;
    let live = true;
    let stop: (() => void) | null = null;
    void Promise.all([import('@/lib/api/realtime'), import('@/lib/api/conversation-members-live')]).then(
      ([{ watchLiveSocket }, { bindConversationMembersLive }]) => {
        if (!live) return;
        stop = watchLiveSocket((socket) => bindConversationMembersLive({ socket, queryClient, conversationId, viewerId }));
      },
      () => undefined,
    );
    return () => {
      live = false;
      stop?.();
    };
  }, [deps.source, queryClient, conversationId, viewerId]);
}
