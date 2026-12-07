import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI


struct StoryTrayView: View {
    @ObservedObject var viewModel: StoryViewModel
    /// Optionnel : surcharge de présentation. `nil` (défaut) → chemin canonique
    /// unique via `StoryViewerCoordinator` (`.fullScreenCover(item:)` au niveau
    /// root). Avant, chaque hôte (feeds iPad/iPhone) câblait son propre
    /// `.fullScreenCover(isPresented:)` + variable `selectedStoryUserId` séparée :
    /// SwiftUI évaluait le cover avec l'uid encore `nil` (capture périmée) → écran
    /// noir « story introuvable ». Le coordinator capture la requête atomiquement.
    var onViewStory: ((String) -> Void)? = nil
    var onAddStatus: (() -> Void)? = nil

    private var theme: ThemeManager { ThemeManager.shared }
    /// U1 — namespace zoom injecté par RootView (nil hors de ce sous-arbre
    /// ou < iOS 18 : les helpers sont no-op, transition historique).
    @Environment(\.zoomTransitionNamespace) private var zoomNamespace
    // Lecture directe sans @ObservedObject — évite que chaque event presence force
    // un re-render complet du tray. La présence est rafraîchie lors des refreshs naturels.
    private var presenceManager: PresenceManager { PresenceManager.shared }
    @EnvironmentObject private var statusViewModel: StatusViewModel
    // Capturés uniquement pour être RÉINJECTÉS sur la sheet « Mes stories » :
    // une présentation crée une nouvelle hiérarchie, et la sheet interne
    // `SharePickerView` (« Transférer ») crasherait sur un environment object
    // manquant. (Le cover du composer, lui, est monté aux racines depuis S5 —
    // cf. `StoryComposerCover`.)
    @Environment(\.meeshyRouter) private var meeshyRouter
    @Environment(\.meeshyConversationList) private var conversationListViewModel
    @EnvironmentObject private var storyViewerCoordinator: StoryViewerCoordinator
    @State private var selectedProfileUser: ProfileSheetUser?
    /// Sheet « Mes stories envoyées » (gestion : ouvrir, vues, partager,
    /// republier, supprimer). Directive user 2026-07-14.
    @State private var showMyStories = false
    /// Intention posée pendant la fermeture de la sheet, exécutée par son
    /// `onDismiss` — remplace le pari des 350 ms (cf. `StoryTrayActions`).
    @State private var myStoriesFollowUp = DeferredSheetFollowUp<MyStoriesFollowUp>()
    /// Session d'édition d'une story publiée (composer en mode édition).
    @State private var editingStorySession: StoryEditSession?
    /// #10483 — chaque story dont l'anneau apparaît est un affichage, compté
    /// une fois par montage du rail.
    /// La hauteur de la bande — la réserve `FloatingButtonSafeZone.storyBand`
    /// la dégage des bulles flottantes (#9363), et doit la contenir.
    static let trayHeight: CGFloat = StoryEntryMetrics.height

    /// La place que mon cadre réserve dans la bande (#19988 ; aucune sans cadre).
    static var decorReserve: StoryEntryMetrics.DecorReserve {
        StoryEntryMetrics.decorReserve(ProfileDecorResolver.ring(AuthManager.shared.currentUser?.profileDecor?.avatarRing))
    }

    var body: some View {
        VStack(spacing: 0) {
            // Cache-first: only show the skeleton row when the carousel
            // has no cached groups AND a load is in flight. Once any
            // story arrives (even from a stale cache) we drop straight
            // into the live scroll view so the row never jumps.
            if SkeletonVisibilityResolver.shouldShowSkeleton(
                isLoading: viewModel.isLoading,
                hasCachedData: !viewModel.storyGroups.isEmpty
            ) {
                SkeletonStoryTrayRow()
            } else {
                StoryCoverRefresh(signal: viewModel.coverRenders) { storyScrollView }
            }
        }
        .frame(height: Self.trayHeight + Self.decorReserve.top + Self.decorReserve.bottom)
        .onDisappear { Task { await SharedImpressionBatchers.flushRail() } }
        .relayingMeeshyRouter(meeshyRouter) { $0.myStoriesSheet(
            isPresented: $showMyStories,
            followUp: $myStoriesFollowUp,
            viewModel: viewModel,
            userId: AuthManager.shared.currentUser?.id ?? "",
            statusViewModel: statusViewModel,
            router: $1,
            conversationListViewModel: conversationListViewModel,
            perform: { action in
                // Aucun `Task`, aucun `sleep` : `onDismiss` s'exécute APRÈS la
                // fin réelle du dismiss, la présentation cible est libre.
                switch action {
                case .openViewer(let postId):
                    storyViewerCoordinator.present(StoryViewerRequest(
                        id: AuthManager.shared.currentUser?.id ?? "",
                        singleGroup: true, postId: postId))
                case .createStory:
                    viewModel.showStoryComposer = true
                case .editStory(let story):
                    editingStorySession = StoryEditSession(
                        story: story,
                        composer: StoryComposerViewModel(editing: story))
                case .resumeDraft(let draftId):
                    // La reprise passe par le cover racine, via l'UNIQUE
                    // écrivain (`openComposer(resumingDraftId:)`) : l'id est
                    // posé AVANT la présentation, garanti par construction.
                    viewModel.openComposer(resumingDraftId: draftId)
                }
            }
        ) }
        .storyEditComposerCover(session: $editingStorySession, viewModel: viewModel)
        // NOTE : la tuile « Stories » du profil est désormais servie par le
        // listener `openMyStories` de la RACINE (RootView / iPadRootView) —
        // un listener ici ne couvrait que les écrans où un tray est monté et
        // aurait présenté en double depuis chaque instance.
        .profileCover(item: $selectedProfileUser) { user in
            UserProfileSheet(
                user: user,
                moodEmoji: statusViewModel.statusForUser(userId: user.userId ?? "")?.moodEmoji,
                onMoodTap: statusViewModel.moodTapHandler(for: user.userId ?? ""),
                presenceProvider: { PresenceManager.shared.knownPresenceState(for: $0) },
                postsContent: ProfilePostsOpener.postsContent { selectedProfileUser = nil }, dependencies: .live
            )
        }
        // L'EXPIRATION AU FIL DE L'EAU — une story expire 24 h après sa
        // publication, mais le tray ne la balayait qu'aux CHARGEMENTS
        // (démarrage, tirer pour rafraîchir, reconnexion). Une app restée au
        // premier plan plus d'un jour sans reconnecter (un iPad posé sur un
        // support) gardait l'avatar d'un ami dont toutes les stories étaient
        // éteintes : le toucher ouvrait un lecteur qui n'avait rien à jouer.
        // Balayé à l'affichage, puis à cadence fixe tant que le tray est visible
        // (`StoryViewModel.sweepExpiredStoriesWhileVisible`, annulé avec la `.task`).
        .task { await viewModel.sweepExpiredStoriesWhileVisible() }
    }

    // MARK: - Story Scroll View

    private var storyScrollView: some View {
        let currentUserId = AuthManager.shared.currentUser?.id ?? ""
        let visibleGroups = viewModel.trayProjection.visibleGroups(for: currentUserId, at: Date())
        // F5 — cap stagger to first 10 visible rings. Beyond that the
        // 0.05s × index delay becomes a multi-second "pop-in" parade
        // (50 rings = 2.5s) which feels like lag, not animation.
        // Late rings appear instantly when scrolled into view.
        let staggerCap = 10
        return ScrollView(.horizontal, showsIndicators: false) {
            // F5 — `LazyHStack` instead of `HStack` so off-screen rings
            // are not materialised. A heavy user with 50+ story groups
            // previously instantiated all 50 `MeeshyAvatar` instances at
            // tray load (~8-12MB) even when only 4-5 fit on screen.
            LazyHStack(spacing: StoryEntryMetrics.itemSpacing) {
                myStoryButton
                    .bounceOnAppear(delay: 0)

                ForEach(Array(visibleGroups.enumerated()), id: \.element.id) { visibleIndex, group in
                    Group {
                        if visibleIndex < staggerCap {
                            storyRingCell(for: group)
                                .staggeredAppear(index: visibleIndex, baseDelay: 0.05)
                        } else {
                            storyRingCell(for: group)
                        }
                    }
                }
            }
            .padding(.horizontal, StoryEntryMetrics.paddingHorizontal)
            .padding(.vertical, StoryEntryMetrics.paddingVertical)
        }
    }

    // MARK: - My Story Button (utilisateur connecté)

    private var myStoryButton: some View {
        MyStoryButton(
            viewModel: viewModel,
            onViewMyStory: {
                // Chemin de présentation unique : le coordinator (covers
                // RootView / iPadRootView) remplace l'ancien fullScreenCover
                // local — « ma story » est un contexte « personne précise ».
                storyViewerCoordinator.present(StoryViewerRequest(
                    id: AuthManager.shared.currentUser?.id ?? "",
                    singleGroup: true
                ))
            },
            onAddStatus: onAddStatus,
            onManageStories: { showMyStories = true },
            onShowProfile: { selectedProfileUser = myProfileUser() },
            myMoodEmoji: statusViewModel.statusForUser(
                userId: AuthManager.shared.currentUser?.id ?? ""
            )?.moodEmoji
        )
        // U1 inc.2 — « ma story » zoome aussi (id vide jamais matché → fallback).
        .zoomTransitionSource(id: AuthManager.shared.currentUser?.id ?? "", in: zoomNamespace)
    }

    /// Résolution du profil « Moi » : le groupe de stories (avatar/couleur à
    /// jour, comme pour les autres utilisateurs via `StoryRingCell`) l'emporte
    /// quand il existe ; sinon repli sur `MeeshyUser` — « Voir le profil »
    /// doit fonctionner même sans aucune story active.
    private func myProfileUser() -> ProfileSheetUser? {
        let currentUser = AuthManager.shared.currentUser
        let userId = currentUser?.id ?? ""
        let myGroup = viewModel.storyGroupForUser(userId: userId).flatMap { $0.isFullyExpired() ? nil : $0 }
        if let myGroup { return .from(storyGroup: myGroup) }
        guard let currentUser else { return nil }
        return .from(user: currentUser)
    }

    // MARK: - Story Ring

    /// Full-size trail ring — thin wrapper over the shared `StoryRingCell` so
    /// the grande trail and the pinned mini-trail render an identical cell,
    /// only differing by `context` size.
    private func storyRingCell(for group: StoryGroup) -> some View {
        LivePresence { StoryRingCell(
            group: group,
            onViewStory: {
                ContentOpenReporter.shared.openStory(of: group)
                presentStory(userId: group.id)
            },
            onShowProfile: { selectedProfileUser = .from(storyGroup: group) },
            moodEmoji: statusViewModel.statusForUser(userId: group.id)?.moodEmoji,
            onMoodTap: statusViewModel.moodTapHandler(for: group.id)
        )
        .equatable() }
        // U1 — source de la transition zoom : la bulle « devient » le viewer
        // (id = userId du groupe, apparié au sourceID du cover RootView).
        .zoomTransitionSource(id: group.id, in: zoomNamespace)
        .countsImpression(of: StoryRailReach.displayedStoryId(of: group), recountsOnChange: false, presence: SharedImpressionBatchers.railPresence) {
            SharedImpressionBatchers.storyRail.record($0)
        }
        .countsImpression(of: statusViewModel.statusForUser(userId: group.id)?.id, presence: SharedImpressionBatchers.railPresence) {
            SharedImpressionBatchers.moodRail.record($0)
        }
    }

    /// Chemin de présentation unique pour toute la trail (feeds + chats). Si un
    /// hôte fournit `onViewStory`, on le respecte ; sinon on passe par le
    /// coordinator — `.fullScreenCover(item:)` au root capture la requête sans
    /// race d'uid, éliminant l'écran noir « story introuvable » du chemin feeds.
    private func presentStory(userId: String) {
        if let onViewStory {
            onViewStory(userId)
        } else {
            storyViewerCoordinator.present(
                StoryViewerRequest(id: userId, startAtFirstUnviewed: true)
            )
        }
    }

}

// MARK: - Thumbnail Helper

/// URL de la miniature de la dernière story du groupe — user request
/// « dans la tray il faut mettre la vue miniature de la
/// dernière story du groupe ». `stories` est trié ascendant par
/// `createdAt` (cf. `FeedDataResponse.toStoryGroups`), donc `last` =
/// plus récente. Préfère `thumbnailUrl` (servi optimisé par le
/// gateway) au full `url` si dispo. Fallback sur l'avatar du profil
/// pour les stories text-only (pas de media). Un second résolveur serait une
/// seconde écriture de la même cascade (cover composite locale >
/// `thumbnailUrl` serveur > `url` image > avatar), et la première à diverger.
/// Garde : `LentilleChromeSourceGuardTests`.
///
/// **#4002 — la lecture disque a quitté le `body`.** Local-first : une cover
/// composite rendue à la publication (texte + dessin + calques) l'emporte sur
/// la vignette serveur (fond brut, sans surcouches). Cette résolution passe par
/// le disque, et elle était faite ICI, dans le `body` d'une cellule répétée par
/// anneau : 451 ms sur 100 s au Time Profiler, écran INACTIF, avec des pics à
/// 34,5 % de CPU. `StoryCoverURLMemo` la mémoïse — et traite explicitement les
/// deux craintes que le commentaire d'origine opposait à toute mémoïsation
/// (cover écrite après coup, purge de logout), au lieu de les éviter en
/// n'en faisant aucune.
func latestStoryThumbnailURL(_ group: StoryGroup) -> String? {
    StoryCoverURLMemo.coverURL(for: group)
}

// MARK: - My Story Button (extracted struct to avoid PAC issues with @ViewBuilder + @EnvironmentObject)

private struct MyStoryButton: View {
    let viewModel: StoryViewModel
    let onViewMyStory: () -> Void
    var onAddStatus: (() -> Void)?
    var onManageStories: (() -> Void)?
    var onShowProfile: (() -> Void)?

    /// Les deux pastilles de ma tuile — créer, humeur — sont JUMELLES : elles prennent le côté et le liseré que la
    /// loi des badges donne à la pastille d'humeur de cette empreinte (`StoryEntryMetrics.badges`, #22622). Leur
    /// cible tactile reste de 44 pt.
    private static var badges: AvatarBadgeLayout { StoryEntryMetrics.badges }
    private static var plusHitMargin: CGFloat { MeeshyTapTarget.inset(forVisualSide: badges.moodSide) }

    // Lecture directe sans @ObservedObject — leaf view rendue dans le tray,
    // évite que chaque changement de thème force un re-render du bouton.
    private var theme: ThemeManager { ThemeManager.shared }
    /// Humeur du compte courant, passée par le parent (P1-3a — même règle que
    /// `StoryRingCell` : pas d'abonnement StatusViewModel par cellule).
    var myMoodEmoji: String? = nil

    var body: some View {
        let currentUser = AuthManager.shared.currentUser
        let userId = currentUser?.id ?? ""
        // Un groupe entièrement expiré est traité comme « pas de story » : on
        // affiche le bouton d'ajout, jamais un anneau dont le viewer se fermerait
        // aussitôt (`skipUnplayableStoriesIfNeeded`). Cohérent avec le filtre du tray.
        let myGroup = viewModel.storyGroupForUser(userId: userId).flatMap { $0.isFullyExpired() ? nil : $0 }
        let hasMyStory = myGroup != nil
        let hasAnyStory = viewModel.hasStories(forUserId: userId)
        let userName = currentUser?.displayName ?? currentUser?.username ?? String(localized: "story.tray.me", defaultValue: "Moi", bundle: .main)
        let accentColor = DynamicColorGenerator.colorForName(currentUser?.username ?? "")
        let decorReserve = StoryEntryMetrics.decorReserve(ProfileDecorResolver.ring(currentUser?.profileDecor?.avatarRing))
        let storyState: StoryRingState = myGroup.map { $0.hasUnviewed ? .unread : .read } ?? .none

        VStack(spacing: StoryEntryMetrics.labelSpacing) {
            ZStack {
                MeeshyAvatar(
                    name: userName,
                    context: StoryEntryMetrics.avatarContext,
                    accentColor: accentColor,
                    avatarURL: myGroup.flatMap { latestStoryThumbnailURL($0) } ?? currentUser?.avatar,
                    storyState: storyState,
                    moodEmoji: myMoodEmoji,
                    ring: currentUser?.profileDecor?.avatarRing,
                    onTap: {
                        // Une seule règle, testable, pour le routage ET pour
                        // l'annonce VoiceOver (cf. `StoryTrayActionResolver`).
                        // Supersession 2026-08-02 : le tap ouvre la LISTE —
                        // les onglets Publiées / Brouillons vivent là.
                        switch StoryTrayActionResolver.avatarTap(hasMyStory: hasMyStory, hasAnyStory: hasAnyStory) {
                        case .manageStories: onManageStories?()
                        case .createStory:   viewModel.showStoryComposer = true
                        }
                        HapticFeedback.medium()
                    },
                    onMoodTap: { _ in
                        onAddStatus?()
                        HapticFeedback.medium()
                    },
                    contextMenuItems: {
                        // Supersession 2026-08-02 : le TAP ouvre la liste de
                        // gestion (onglets Publiées / Brouillons) — la lecture
                        // DIRECTE, elle, retrouve sa porte ici.
                        var items: [AvatarContextMenuItem] = []
                        if hasMyStory {
                            items.append(AvatarContextMenuItem(label: StoryTrayCopy.viewMyStory, icon: "play.circle.fill") {
                                onViewMyStory()
                                HapticFeedback.medium()
                            })
                        }
                        // Découplé de `hasMyStory` : un envoi en cours, une
                        // publication échouée, ou un historique entièrement
                        // expiré (`hasAnyStory`) n'a produit AUCUNE story
                        // ACTIVE, et c'est précisément ce travail-là qu'on
                        // vient gérer.
                        if !hasMyStory,
                           hasAnyStory
                            || !viewModel.activeUploads.isEmpty
                            || !StoryPublishService.shared.failedItems.isEmpty {
                            items.append(AvatarContextMenuItem(label: StoryTrayCopy.manageStories, icon: "rectangle.stack.fill") {
                                onManageStories?()
                                HapticFeedback.medium()
                            })
                        }
                        items.append(contentsOf: StoryCameraFirstRule.createItems { viewModel.showStoryComposer = true })
                        items.append(AvatarContextMenuItem(label: StoryTrayCopy.changeMood, icon: "face.smiling.inverse") {
                            onAddStatus?()
                            HapticFeedback.medium()
                        })
                        // Parité avec `StoryRingCell` (les AUTRES utilisateurs) :
                        // accès à sa PROPRE feuille de profil (posts, bio…)
                        // depuis le même avatar, sans passer par les
                        // paramètres. Directive user 2026-08-11.
                        items.append(AvatarContextMenuItem(label: StoryTrayCopy.viewProfile, icon: "person.fill") {
                            onShowProfile?()
                            HapticFeedback.medium()
                        })
                        return items
                    }()
                )
                // Le libellé porte sur la cible RÉELLEMENT tapée — l'avatar — et
                // sur elle seule. `MeeshyAvatar` s'annonce avec le nom de la
                // personne (« Moi »), ce qui ne dit rien de la destination ;
                // `.combine` refait ici un élément unique dont le libellé est
                // ensuite remplacé. Posé plus haut, sur le `VStack` racine, il
                // aurait avalé les trois autres cibles du sous-arbre (bouton
                // mood, badge « + », contrôles d'upload) : sous VoiceOver le
                // badge « + » aurait cessé d'être un bouton nommé, alors que
                // c'est justement l'affordance « composer TOUJOURS ».
                .accessibilityElement(children: .combine)
                .accessibilityLabel(StoryTrayActionResolver.avatarAccessibilityLabel(hasMyStory: hasMyStory, hasAnyStory: hasAnyStory))
                // Fusionné, l'élément héritait du type de ses enfants (une
                // image) : VoiceOver annonçait une destination sans dire que
                // c'était actionnable.
                .accessibilityAddTraits(.isButton)
                .overlay {
                    if myMoodEmoji == nil {
                        moodPlaceholderButton
                            .avatarBadge(centeredAt: Self.badges.moodCenter, footprint: Self.badges.footprint)
                    }
                }
                .overlay {
                    if let surfaced = StoryUploadPresentation.surfaced(in: viewModel.activeUploads) {
                        StoryUploadOverlay(
                            upload: surfaced.upload,
                            progress: viewModel.uploadProgress,
                            stackedCount: surfaced.stackedCount
                        )
                    }
                }
                // C5 — le badge « + » est appliqué APRÈS l'anneau d'upload,
                // donc AU-DESSUS : composer une 2e story pendant qu'une monte
                // n'est plus interdit, et l'anneau en état `.failed`
                // (`allowsHitTesting(isFailed)`) ne doit pas lui voler le tap.
                .overlay(alignment: .topLeading) {
                    // Composer entry badge — discoverable affordance for adding
                    // a new story without going through long-press menu. Visible
                    // et tapable EN PERMANENCE, y compris pendant un upload. The
                    // plus sign uses brand gradient matching the published
                    // `MeeshyColors.brandGradient`.
                    Button {
                        viewModel.showStoryComposer = true
                        HapticFeedback.medium()
                    } label: {
                        // User request: le (+) était COUPÉ en
                        // haut du tray — un offset négatif le faisait
                        // déborder du cadre de la cellule, et le
                        // conteneur scrollable rognait tout dépassement.
                        // Le disque est ENTIÈREMENT contenu dans les
                        // bounds de l'avatar (topLeading sans débord) :
                        // seul son liseré dépasse, dans la marge du tray.
                        // Son côté est celui de la pastille d'humeur que
                        // la loi des badges donne à cette tuile : les deux
                        // pastilles de « Moi » sont jumelles. Glyphe figé
                        // (déborderait s'il scalait, doctrine 86i) ; le
                        // bouton porte le libellé.
                        Image(systemName: "plus")
                            .font(MeeshyFont.fixedGlyph(MeeshyIconSize.lg, weight: .bold))
                            .foregroundStyle(Color.white)
                            .frame(width: Self.badges.moodSide, height: Self.badges.moodSide)
                            .background(
                                Circle()
                                    .fill(MeeshyColors.brandGradient)
                                    .avatarBadgeRim(theme.backgroundPrimary, width: Self.badges.rim)
                            )
                            // Cible de 44 pt autour du disque (#9363) : la
                            // marge du tray l'accueille.
                            .padding(Self.plusHitMargin)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .offset(x: -Self.plusHitMargin, y: -Self.plusHitMargin)
                    .accessibilityLabel(String(localized: "story.tray.addStory",
                                               defaultValue: "Ajouter une story"))
                }

                // Story count dots (si plusieurs stories)
                if let group = myGroup, group.stories.count > 1 {
                    storyCountDots(group)
                }
            }
            .padding(EdgeInsets(top: decorReserve.top, leading: decorReserve.side, bottom: decorReserve.bottom, trailing: decorReserve.side))

            Text(String(localized: "story.tray.me", defaultValue: "Moi", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                .foregroundStyle(theme.textSecondary)
        }
    }

    private var moodPlaceholderButton: some View {
        Button {
            onAddStatus?()
            HapticFeedback.medium()
        } label: {
            // La pastille vide tient la place de l'humeur : le côté, le
            // glyphe et le liseré que la loi des badges donne à la pastille
            // d'humeur de cette tuile — la même que celle d'un pair, et la
            // jumelle du (+). Emoji figé (déborderait s'il scalait,
            // doctrine 86i).
            Text("\u{1F4AD}")
                .font(MeeshyFont.emoji(Self.badges.moodGlyph))
                .frame(width: Self.badges.moodSide, height: Self.badges.moodSide)
                .avatarBadgeRim(theme.backgroundPrimary, width: Self.badges.rim)
                .meeshyTapTarget()
                .padding(-MeeshyTapTarget.inset(forVisualSide: Self.badges.moodSide))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "story.tray.a11y.changeMood", defaultValue: "Changer mon mood", bundle: .main))
    }

    private func storyCountDots(_ group: StoryGroup) -> some View {
        HStack(spacing: MeeshySpacing.xxs) {
            ForEach(0..<min(group.stories.count, 5), id: \.self) { _ in
                Circle()
                    .fill(group.hasUnviewed ? Color.white.opacity(MeeshyOpacity.intense) : Color.white.opacity(MeeshyOpacity.medium))
                    .frame(width: 4, height: 4)
            }
            if group.stories.count > 5 {
                Text("+")
                    .font(MeeshyFont.relative(MeeshyFont.microSize, weight: .bold))
                    .foregroundStyle(Color.white.opacity(MeeshyOpacity.strong))
            }
        }
        .offset(y: 28)
        .accessibilityHidden(true)
    }
}

// MARK: - Story Upload Overlay

private struct StoryUploadOverlay: View {
    let upload: StoryViewModel.StoryUploadState
    @ObservedObject var progress: StoryUploadProgressStore
    /// Publications empilées derrière celle-ci (C5). > 0 → pastille « +N ».
    let stackedCount: Int

    private var isFailed: Bool { upload.phase.isFailed }

    /// L'anneau reste à 0 % tant qu'aucun octet n'est parti : la règle
    /// d'attente vit dans `UploadPhase.isWaiting`, partagée avec la ligne de
    /// « Mes stories ».
    private var displayedProgress: Double {
        upload.phase.isWaiting ? 0 : progress.fraction(for: upload.id)
    }

    private var a11yLabel: String {
        StoryUploadPresentation.a11yLabel(
            for: upload.phase,
            progress: progress.fraction(for: upload.id),
            stackedCount: stackedCount
        )
    }

    var body: some View {
        ZStack {
            Image(uiImage: upload.thumbnailImage)
                .resizable()
                .scaledToFill()
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .clipShape(Circle())
                .opacity(MeeshyOpacity.light)

            Circle()
                .stroke(Color.white.opacity(MeeshyOpacity.subtle), lineWidth: 3)
                .frame(width: 50, height: 50)

            if isFailed {
                Circle()
                    .stroke(MeeshyColors.error, lineWidth: 3)
                    .frame(width: 50, height: 50)

                // Glyphe dans un cercle d'upload de dimension fixe 50×50 : figé (déborderait s'il scalait, doctrine 86i)
                Image(systemName: "exclamationmark.triangle")
                    .font(MeeshyFont.fixedGlyph(MeeshyIconSize.sm, weight: .bold))
                    .foregroundStyle(Color.white)
            } else {
                Circle()
                    .trim(from: 0, to: displayedProgress)
                    .stroke(
                        MeeshyColors.brandGradient,
                        style: StrokeStyle(lineWidth: 3, lineCap: .round)
                    )
                    .frame(width: 50, height: 50)
                    .rotationEffect(.degrees(-90))
                    .animation(.linear(duration: 0.3), value: displayedProgress)

                // Texte dans un cercle d'upload de dimension fixe 50×50 : figé (déborderait s'il scalait, doctrine 86i)
                Text("\(Int(displayedProgress * 100))%")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Color.white)
            }
        }
        .overlay(alignment: .bottomTrailing) {
            if stackedCount > 0 {
                // Glyphe dans un cercle de dimension FIXE 18×18 : police figée
                // (déborderait s'il scalait, doctrine 86i) ; le libellé
                // accessible complet vit sur l'overlay.
                Text("+\(stackedCount)")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(Color.white)
                    .frame(width: 18, height: 18)
                    .background(
                        Circle()
                            .fill(MeeshyColors.indigo600)
                            .overlay(Circle().stroke(Color.black.opacity(MeeshyOpacity.medium), lineWidth: 1))
                    )
                    .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(a11yLabel)
        // Purement informatif : cet overlay ne prend JAMAIS le geste destiné à
        // l'avatar dessous.
        //
        // Il portait auparavant `allowsHitTesting(isFailed)` plus un tap-retry
        // et un menu contextuel. En échec — exactement quand l'utilisateur a
        // besoin d'atteindre son travail — le `/!` avalait donc le tap et
        // rendait la liste inaccessible. Réessayer et supprimer vivent dans
        // `MyStoriesView`, sur une ligne qui montre en plus le motif de
        // l'échec : une pastille de 50 pt n'était pas une surface d'action
        // défendable.
        .allowsHitTesting(false)
    }
}

// MARK: - Story Cover Refresh

struct StoryCoverRefresh<Content: View>: View {
    @ObservedObject var signal: StoryCoverRenderSignal
    let content: () -> Content

    var body: some View { content() }
}
