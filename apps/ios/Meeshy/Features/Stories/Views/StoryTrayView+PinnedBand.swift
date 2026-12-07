import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI

// MARK: - Pinned Mini Story Trail (revealed inside the collapsed header)

/// Compact story trail that TAKES THE TITLE'S PLACE inside the header bar. It
/// cross-fades in as the full-size `StoryTrayView` scrolls up under the header:
/// once scrolled, the user no longer reads « Meeshy Feed » / « Meeshy Chats »
/// but sees the trail, immediately left of the trailing action buttons
/// (directive user 2026-08-13). It used to render as a second row BELOW a title
/// that stayed on screen for nothing.
///
/// Rings render smaller (`.storyTrayCompact`, 36pt) with the same design
/// and horizontal scroll as the full trail, without the username caption — the
/// bar has room for one row of rings, not for a caption under each.
///
/// No leading "+" button: it duplicated an affordance the strip already
/// carries, since touching the connected user's own avatar leads to composing
/// (same directive). The "+" badge survives where it belongs — on the big
/// avatar of the full-size trail, visible when the header is expanded.
struct PinnedStoryTrailBand: View {
    /// U1 inc.2 — namespace zoom injecté par RootView (no-op < iOS 18/nil).
    @Environment(\.zoomTransitionNamespace) private var zoomNamespace
    @ObservedObject var viewModel: StoryViewModel
    /// Same negative scroll offset the `CollapsibleHeader` consumes (0 at rest,
    /// more negative as the content scrolls up).
    let scrollOffset: CGFloat
    /// Optionnel : surcharge de présentation. `nil` (défaut) → coordinator (cf.
    /// `StoryTrayView.onViewStory`), unifiant la mini-trail avec la grande trail.
    var onViewStory: ((String) -> Void)? = nil

    @EnvironmentObject private var statusViewModel: StatusViewModel
    @EnvironmentObject private var storyViewerCoordinator: StoryViewerCoordinator
    // Capturés pour réinjection sur la sheet MyStoriesView (sa sheet interne
    // SharePickerView « Transférer » crasherait sur un env object manquant).
    @Environment(\.meeshyRouter) private var meeshyRouter
    @Environment(\.meeshyConversationList) private var conversationListViewModel
    @State private var selectedProfileUser: ProfileSheetUser?
    /// S5 — le tap sur son propre anneau ouvre désormais le VIEWER (parité avec
    /// la grande trail). La gestion reste atteignable par appui long
    /// (`contextMenuExtras`), seul chemin restant vers `MyStoriesView` — et donc
    /// vers l'édition d'une story publiée — depuis le header replié.
    @State private var showMyStories = false
    /// Même chaînage déterministe que la grande trail : l'intention est posée
    /// pendant la fermeture, exécutée par `onDismiss` (cf. `StoryTrayActions`).
    @State private var myStoriesFollowUp = DeferredSheetFollowUp<MyStoriesFollowUp>()
    /// Session d'édition d'une story publiée (composer en mode édition).
    @State private var editingStorySession: StoryEditSession?
    /// #10483 — la mini-trail compte ses anneaux comme la grande trail, dans
    /// la même file partagée.

    // Le rythme de la bascule titre → trail appartient au header : lui fait
    // disparaître le titre sur exactement la même courbe. Deux jeux de
    // constantes auraient laissé un instant où ni l'un ni l'autre n'occupe la
    // fente — ou pire, les deux.
    private static var bandHeight: CGFloat { CollapsibleHeaderMetrics.inlineAccessoryHeight }

    private var reveal: CGFloat {
        CollapsibleHeaderMetrics.inlineAccessoryReveal(scrollOffset: scrollOffset)
    }

    private var currentUserId: String {
        AuthManager.shared.currentUser?.id ?? ""
    }

    var body: some View {
        let groups = viewModel.trayProjection.visibleGroups(for: currentUserId, at: Date())
        // Le groupe self ne filtre PAS l'expiration : un historique expiré reste le seul accès self du band.
        let own = viewModel.trayProjection.ownGroup(for: currentUserId)
        // Le band monte dès que la bascule commence, sans condition sur le
        // contenu : sa PREMIÈRE cellule est toujours l'avatar de l'utilisateur
        // connecté, et depuis le retrait du « + » de tête c'est par lui que
        // passe la composition. Le conditionner à l'existence d'une story
        // laisserait un header scrollé sans aucun accès aux stories — ni les
        // siennes, ni la création. Le seuil reste une garde de PERFORMANCE :
        // au repos, aucun anneau n'est matérialisé.
        if reveal > 0.001 {
            StoryCoverRefresh(signal: viewModel.coverRenders) { band(groups: groups, ownGroup: own) }
                // La hauteur suit la révélation : la fente du titre n'est pas
                // encore assez haute au début de la bascule, et un band pleine
                // hauteur y déborderait par le haut, hors du header.
                // L'OPACITÉ, elle, appartient au header — c'est lui qui tient
                // les deux moitiés du fondu croisé titre ↔ trail.
                .frame(height: Self.bandHeight * reveal, alignment: .top)
                .clipped()
                .allowsHitTesting(reveal > 0.6)
                .onDisappear { Task { await SharedImpressionBatchers.flushRail() } }
                .profileCover(item: $selectedProfileUser) { user in
                    UserProfileSheet(
                        user: user,
                        moodEmoji: statusViewModel.statusForUser(userId: user.userId ?? "")?.moodEmoji,
                        onMoodTap: statusViewModel.moodTapHandler(for: user.userId ?? ""),
                        presenceProvider: { PresenceManager.shared.knownPresenceState(for: $0) },
                        postsContent: ProfilePostsOpener.postsContent { selectedProfileUser = nil }, dependencies: .live
                    )
                }
                .relayingMeeshyRouter(meeshyRouter) { $0.myStoriesSheet(
                    isPresented: $showMyStories,
                    followUp: $myStoriesFollowUp,
                    viewModel: viewModel,
                    userId: currentUserId,
                    statusViewModel: statusViewModel,
                    router: $1,
                    conversationListViewModel: conversationListViewModel,
                    perform: { action in
                        switch action {
                        case .openViewer(let postId):
                            storyViewerCoordinator.present(StoryViewerRequest(
                                id: currentUserId, singleGroup: true, postId: postId))
                        case .createStory:
                            viewModel.showStoryComposer = true
                        case .editStory(let story):
                            editingStorySession = StoryEditSession(
                                story: story,
                                composer: StoryComposerViewModel(editing: story))
                        case .resumeDraft(let draftId):
                            viewModel.openComposer(resumingDraftId: draftId)
                        }
                    }
                ) }
                .storyEditComposerCover(session: $editingStorySession, viewModel: viewModel)
        }
    }

    private func band(groups: [StoryGroup], ownGroup: StoryGroup?) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            // `LazyHStack` — même fix que F5 sur la grande trail : un `HStack`
            // montait TOUS les groupes (avatars `.storyTrayCompact` animés en
            // spring repeatForever) à CHAQUE traversée du seuil de reveal du
            // scroll, y compris hors écran. Lazy = seuls les ~8 anneaux
            // visibles vivent (et animent).
            LazyHStack(alignment: .top, spacing: MeeshySpacing.md) {
                // Sa propre story EN TÊTE, à la place qu'occupait le bouton
                // « + »: depuis son retrait, c'est
                // cet avatar-ci qui porte l'accès à la composition — deux
                // affordances pour le même geste étaient une surcharge, pas une
                // commodité. Le « + » survit là où il a du sens : en haut à
                // gauche du grand avatar de la trail dépliée.
                if let ownGroup {
                    StoryRingCell(
                        group: ownGroup,
                        context: .storyTrayCompact,
                        showsUsername: false,
                        onViewStory: {
                            // Parité avec la grande trail: le tap ouvre la LISTE de gestion,
                            // où vivent les onglets Publiées / Brouillons —
                            // et d'où l'on crée une story.
                            showMyStories = true
                        },
                        onShowProfile: { selectedProfileUser = .from(storyGroup: ownGroup) },
                        contextMenuExtras: [
                            AvatarContextMenuItem(
                                label: StoryTrayCopy.manageStories,
                                icon: "rectangle.stack.fill"
                            ) { showMyStories = true }
                        ],
                        moodEmoji: statusViewModel.statusForUser(userId: ownGroup.id)?.moodEmoji,
                        onMoodTap: statusViewModel.moodTapHandler(for: ownGroup.id)
                    )
                    .equatable()
                    .zoomTransitionSource(id: ownGroup.id, in: zoomNamespace)
                } else {
                    selfAvatarCell
                }
                ForEach(groups, id: \.id) { group in
                    LivePresence { StoryRingCell(
                        group: group,
                        context: .storyTrayCompact,
                        showsUsername: false,
                        onViewStory: {
                            ContentOpenReporter.shared.openStory(of: group)
                            presentStory(userId: group.id)
                        },
                        onShowProfile: { selectedProfileUser = .from(storyGroup: group) },
                        moodEmoji: statusViewModel.statusForUser(userId: group.id)?.moodEmoji,
                        onMoodTap: statusViewModel.moodTapHandler(for: group.id)
                    )
                    .equatable() }
                    // U1 inc.2 — la mini-trail épinglée zoome aussi.
                    .zoomTransitionSource(id: group.id, in: zoomNamespace)
                    .countsImpression(of: StoryRailReach.displayedStoryId(of: group), recountsOnChange: false, presence: SharedImpressionBatchers.railPresence) {
                        SharedImpressionBatchers.storyRail.record($0)
                    }
                    .countsImpression(of: statusViewModel.statusForUser(userId: group.id)?.id, presence: SharedImpressionBatchers.railPresence) {
                        SharedImpressionBatchers.moodRail.record($0)
                    }
                }
            }
            .padding(.leading, MeeshySpacing.lg)
            // Fin de piste : la trail court jusqu'au bord droit de l'écran et
            // passe SOUS les boutons d'actions (supersession 2026-08-18 — « de
            // bout d'écran à bout d'écran »). Sans cet encart, le dernier anneau
            // vient au repos précisément là où le chrome le couvre : on peut
            // l'atteindre, jamais le voir. La valeur vit dans le catalogue du
            // header, seul endroit qui connaisse la largeur de son chrome.
            .padding(.trailing, CollapsibleHeaderMetrics.accessoryTrailingClearance)
            .padding(.top, MeeshySpacing.xxs)
            .padding(.bottom, MeeshySpacing.xs)
        }
        // No own background — this view is injected as the `CollapsibleHeader`
        // accessory slot, so the header surface masks the content underneath.
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Même chemin de présentation que `StoryTrayView.presentStory` — unifie la
    /// mini-trail épinglée avec la grande trail via le coordinator par défaut.
    private func presentStory(userId: String) {
        if let onViewStory {
            onViewStory(userId)
        } else {
            storyViewerCoordinator.present(
                StoryViewerRequest(id: userId, startAtFirstUnviewed: true)
            )
        }
    }

    /// Anneau « Moi » quand AUCUN groupe de stories n'existe encore. Sans lui,
    /// un utilisateur sans story verrait un band amputé de sa première cellule
    /// — donc, depuis le retrait du « + », sans aucun chemin vers la
    /// composition depuis un header scrollé.
    ///
    /// Le routage passe par le MÊME résolveur que la grande trail
    /// (`StoryTrayActionResolver`) : un historique entièrement expiré mène à la
    /// liste de gestion, l'absence totale de story mène droit au composer.
    private var selfAvatarCell: some View {
        let currentUser = AuthManager.shared.currentUser
        let uid = currentUserId
        let hasAnyStory = viewModel.hasStories(forUserId: uid)
        return MeeshyAvatar(
            name: currentUser?.displayName ?? currentUser?.username ?? String(localized: "story.tray.me", defaultValue: "Moi", bundle: .main),
            context: .storyTrayCompact,
            accentColor: DynamicColorGenerator.colorForName(currentUser?.username ?? ""),
            avatarURL: currentUser?.avatar,
            storyState: .none,
            moodEmoji: statusViewModel.statusForUser(userId: uid)?.moodEmoji,
            ring: currentUser?.profileDecor?.avatarRing,
            onTap: {
                switch StoryTrayActionResolver.avatarTap(hasMyStory: false, hasAnyStory: hasAnyStory) {
                case .manageStories: showMyStories = true
                case .createStory:   viewModel.showStoryComposer = true
                }
                HapticFeedback.medium()
            },
            contextMenuItems: StoryCameraFirstRule.createItems { viewModel.showStoryComposer = true }
        )
        // Le nom de la personne ne dit rien de la destination : l'annonce vient
        // de la même règle que le routage, comme sur la grande trail.
        .accessibilityLabel(
            StoryTrayActionResolver.avatarAccessibilityLabel(hasMyStory: false, hasAnyStory: hasAnyStory)
        )
        .accessibilityAddTraits(.isButton)
    }
}
