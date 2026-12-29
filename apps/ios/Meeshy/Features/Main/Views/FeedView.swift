import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI


// MARK: - Feed View
struct FeedView: View {
    /// **La dernière dépendance qui manquait au MEUBLE**.
    ///
    /// `DocumentComposerDoor` en a besoin, et l'arbre iPad l'avait déjà sous
    /// la main (`iPadRootView.conversationViewModel`) — il ne descendait
    /// simplement pas jusqu'ici. C'est tout ce qui séparait le fil iPad du
    /// composer que le fil iPhone emploie depuis T3.1.
    let conversationListViewModel: ConversationListViewModel

    @Environment(\.colorScheme) private var colorScheme
    private var isDark: Bool { colorScheme == .dark }
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    @Environment(\.routerCommands) private var routerCommands
    @Environment(\.meeshyRouter) private var meeshyRouter
    @EnvironmentObject var statusViewModel: StatusViewModel
    // Stories in the iPad feed: the tray reads the shared StoryViewModel (loaded
    // by `iPadRootView`). FeedView is iPad-only, so these objects are always
    // injected by `iPadRootView`'s environment.
    @EnvironmentObject private var storyViewModel: StoryViewModel
    // Présentation unifiée du viewer de story (même coordinator que la story tray
    // et que `ThemedFeedOverlay` côté iPhone). Injecté par `iPadRootView`.
    @EnvironmentObject var storyViewerCoordinator: StoryViewerCoordinator
    @StateObject var viewModel = FeedViewModel()
    /// Le post que le fil amène en haut (#21306), posé par `FeedFocusDoor`.
    @State var feedScrollTarget: String?
    /// Source UNIQUE de « quel réel joue ». `@State` et NON `@StateObject` (#7010) :
    /// ce body n'en lit rien, et l'abonnement re-diffait tout `FeedView` au scroll.
    @State private var reelAutoplay = ReelFeedAutoplayCoordinator()
    @State var showComposer = false
    @State var composerText = ""
    @State var postVisibility: String = "PUBLIC"
    /// Audience nommée de la publication en cours (EXCEPT/ONLY). Vide tant que
    /// l'auteur reste sur une visibilité qui n'en demande pas.
    @State  var postVisibilityUserIds: [String] = []

    /// A QUALIFYING composition (video || audio || >= 2 images —
    /// `ReelComposition.qualifiesAsReel`) defaults to a REEL; the author can
    /// force a plain POST via the composer's Réel⇄Post toggle. A non-qualifying
    /// composition (single image, documents) is ALWAYS a POST — the toggle
    /// hides and `defaultType` ignores this flag.
    @State var composerForcePlainPost = false
    @State private var showAudioComposer = false
    /// Offset de défilement relayé au header SANS invalider ce body :
    /// `@State` retient la référence sans s'y abonner, et seul le
    /// `ScrollOffsetReader` monté autour du header se re-rend à chaque tick.
    /// Même montage que `ConversationListView` et `ContactsHubView`.
    /// L'ancien `CGFloat` d'état ré-exécutait ce body ENTIER — 1 449 lignes,
    /// toutes les cartes du fil et leurs closures — à la cadence de
    /// l'affichage (#6226).
    @State private var scrollRelay = ScrollOffsetRelay()
    /// Holds the freshly-minted `meeshy.me/l/<token>` URL when the user taps
    /// the share button on a post — the `.sheet` further down presents the
    /// system share UI as soon as this is non-nil and clears it on dismiss.
    @State var sentPost: SharedContentWrapper?
    @State var editingPost: FeedPost?
    /// Réel dont les commentaires sont présentés en feuille depuis le feed. Le
    /// bouton « commentaire » d'une carte réel ouvre la `CommentsSheetView`
    /// DIRECTEMENT (parité avec les cartes post du feed) au lieu de pousser le
    /// viewer plein écran — l'utilisateur commente sans quitter le fil.
    @State var reelCommentsPost: FeedPost?

    // Post reaction state — hoisted to parent so socket events update all cards without
    // mutating FeedPost values (pure socket-driven path, mirrors FeedCommentsSheet pattern).
    // Feed list does NOT join individual post rooms (too many rooms for a scrolling list).
    // Room join only happens in PostDetailView for the single focused post.
    // Optimistic bookmark / repost / share states: FeedPost has no server-issued
    // flag for every path so the parent View tracks them locally — toggled on tap,
    // cleared on API failure. Les règles d'amorçage/réconciliation : `FeedPostEngagementState`.
    @State var engagement = FeedPostEngagementState()

    // Impression tracking — une impression par APPARITION à l'écran. Le
    // groupement, la persistance et le flush (sortie d'écran / arrière-plan /
    // relance) sont portés par `ImpressionBatcher`.
    @StateObject private var impressions = ImpressionBatcher(source: "feed", surface: .feed)

    // Attachment states
    @State var pendingAttachments: [MessageAttachment] = []
    /// `clientMutationId` of a post/reel recovered from the offline queue and
    /// pre-filled as a draft when the composer opened onto a stuck unsent post.
    /// The re-send supersedes this row so it replaces the stuck one (no duplicate
    /// on reconnect). `nil` when the compose is fresh.
    @State var recoveredPostCmid: String?

    // (#6226) `audioRecorder` retiré : déclaré ici, il n'était LU nulle part
    // dans `FeedView*` — un abonnement à vingt hertz et une instance
    // d'enregistreur vivante pour personne.
    @State var quoteTargetPost: FeedPost?

    private var posts: [FeedPost] { viewModel.posts }

    /// Fingerprint of the like/bookmark/repost "by me" flags across the loaded
    /// feed, used ONLY to drive the re-seeding `adaptiveOnChange` below.
    /// `FeedPost: Equatable` is intentionally id-only, so observing
    /// `viewModel.posts` there skipped re-seeding whenever a refresh returned the
    /// SAME ids with DIFFERENT flags; this fingerprint changes whenever any flag does.
    private var feedFlagsFingerprint: [String] {
        viewModel.posts.map { "\($0.id)|\($0.isLiked)|\($0.isBookmarkedByMe)|\($0.isRepostedByMe)" }
    }

    /// #4621 — le pluriel appartient au CATALOGUE, pas à un ternaire Swift.
    ///
    /// Le code choisissait entre deux clés selon `count > 1` : une règle
    /// française plaquée sur les sept langues. L'arabe a SIX catégories de
    /// pluriel, et aucune n'était atteignable ainsi ; le russe ou le polonais,
    /// si l'app s'y ouvre un jour, en ont quatre. Une seule clé, avec ses
    /// `variations.plural`, laisse chaque langue appliquer LA SIENNE.
    private var newPostsBannerText: String {
        String(
            localized: "feed.new-posts.count",
            defaultValue: "\(viewModel.newPostsCount) nouveaux posts",
            bundle: .main
        )
    }

    var body: some View {
        postActionPresentations(feedBody)
    }

    private var feedBody: some View {
        ZStack {
            FeedAmbientBackdrop()

            feedScrollView

            // Header shown on iPhone AND iPad: the scroll content already
            // reserves `CollapsibleHeaderMetrics.expandedHeight` of top padding,
            // so on iPad it simply fills the space that was previously left empty.
            VStack(spacing: 0) {
                // Le titre « Feed » et ses boutons restent toujours en place
                // (#24573) ; la bande compacte de stories se révèle dans sa
                // rangée, SOUS la barre, quand le grand rail passe sous elle.
                // Seul ce reader se re-rend au fil du défilement — cette
                // racine écrit `scrollRelay.offset` sans s'y abonner.
                ScrollOffsetReader(relay: scrollRelay) { offset in
                    CollapsibleHeader(
                        title: "Feed",
                        scrollOffset: offset,
                        showBackButton: false,
                        titleColor: theme.textPrimary,
                        backArrowColor: MeeshyColors.indigo500,
                        backgroundColor: theme.backgroundPrimary,
                        // Le slot trailing : les Réels, la carte des publications
                        // (l'ancienne « À proximité », où vit la carte des posts
                        // d'hier — mode Discover, staff) et les Amis (#21316).
                        trailing: { feedHeaderActions },
                        accessory: {
                            AnyView(
                                // Lancement unifié via StoryViewerCoordinator (cf.
                                // PinnedStoryTrailBand.presentStory) — même chemin que la trail des chats.
                                PinnedStoryTrailBand(
                                    viewModel: storyViewModel,
                                    scrollOffset: offset
                                )
                            )
                        }
                    )
                }
                Spacer()
            }

        }
        // **Le fil iPad monte le MEUBLE** (directive porteur 2026-09-06 : iPad et
        // iOS utilisent le même composer). L'ancien composer écrit à la main
        // (`composerOverlay`, RETIRÉ le 2026-09-06) publiait `storyEffects: nil` :
        // des publications d'une autre nature que l'iPhone (#5322). L'origine est
        // la MÊME que celle du fil iPhone (`.feedComposer`) — une origine « iPad »
        // aurait fabriqué une seconde vérité à tenir d'accord avec la première.
        .relayingMeeshyRouter(meeshyRouter) { $0.feedPostComposer(
            isPresented: $showComposer, router: $1, viewModel: viewModel,
            storyViewModel: storyViewModel, statusViewModel: statusViewModel,
            conversationListViewModel: conversationListViewModel
        ) }
        .relayingMeeshyRouter(meeshyRouter) {
            $0.modifier(FeedFocusDoor(router: $1, viewModel: viewModel, scrollTarget: $feedScrollTarget))
        }
    }

    /// Actions du header, dans l'ordre de lecture : les Réels, la CARTE, puis les
    /// Amis (#21316). Le chemin iPhone (`ThemedFeedOverlay.feedHeaderActions`)
    /// porte le même trio. La carte est l'ancienne entrée « À proximité » : elle
    /// ouvre la carte des publications, et la carte des posts du feed y vit
    /// toujours (mode Discover, réservé au staff de la plateforme).
    ///
    /// La marge droite vient du header (`CollapsibleHeaderMetrics.trailingActionsInset`),
    /// pas d'un padding local : posée ici, elle divergeait de celle de la liste
    /// de conversations. Et ces boutons ne s'effacent JAMAIS au défilement
    /// (#24573, directive porteur) : la barre « Feed » reste entière.
    private var feedHeaderActions: some View {
        HStack(spacing: MeeshySpacing.sm) {
            reelsButton
            mapButton
            FriendsHeaderButton(chrome: .plain)
        }
    }

    private var reelsButton: some View {
        Button {
            ReelsPresenter.shared.presentFresh()
        } label: {
            Image(systemName: "play.rectangle.on.rectangle.fill")
                .font(.system(size: MeeshyIconSize.md, weight: .semibold))
                .foregroundStyle(MeeshyColors.indigo500)
                .frame(width: 36, height: 36)
                .contentShape(Rectangle())
                .meeshyTapTarget()
                .padding(-MeeshyTapTarget.inset(forVisualSide: 36))
        }
        .buttonStyle(.plain)
        // Les réels dans leur propre fenêtre (iPad) : le fil des publications reste dans la fenêtre principale.
        .contextMenu {
            if DetachedWindowOpener.shared.isAvailable {
                Button {
                    DetachedWindowOpener.shared.open(.reels(startId: nil))
                } label: {
                    Label(
                        String(localized: "window.detach.reels", defaultValue: "Ouvrir les réels dans une nouvelle fenêtre", bundle: .main),
                        systemImage: "macwindow.badge.plus"
                    )
                }
            }
        }
        .accessibilityLabel(String(localized: "feed.header.reels", defaultValue: "Lancer les Réels", bundle: .main))
        .accessibilityIdentifier("feed.header.reels")
    }

    /// LE bouton carte du header : la carte des publications par PROXIMITÉ. Elle
    /// interroge le serveur pour tout ce qui est découvrable AUTOUR, feed ou pas.
    private var mapButton: some View {
        Button {
            routerCommands.push(.nearbyDiscovery())
        } label: {
            Image(meeshySymbol: MapPinGlyph.systemImage)
                .font(.system(size: MeeshyIconSize.md, weight: .semibold))
                .foregroundStyle(MeeshyColors.indigo500)
                .frame(width: 36, height: 36)
                .contentShape(Rectangle())
                .meeshyTapTarget()
                .padding(-MeeshyTapTarget.inset(forVisualSide: 36))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "feed.nearby.open", defaultValue: "Publications à proximité", bundle: .main))
        .accessibilityHint(String(localized: "feed.nearby.open.hint", defaultValue: "Ouvre la carte des publications trouvables autour de vous", bundle: .main))
        .accessibilityIdentifier("feed.header.nearby")
    }

    /// « N nouveaux posts » : un bouton de verre du kit, qui monte en `.rise`
    /// et ramène en haut du fil (#21859, feed-18).
    private func newPostsPill(scrollProxy: ScrollViewProxy) -> some View {
        Button {
            meeshyWithMotion(.travel, reduceMotion: reduceMotion) {
                scrollProxy.scrollTo("feed-top", anchor: .top)
            }
            viewModel.acknowledgeNewPosts()
        } label: {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "arrow.up")
                    .font(.caption.weight(.bold))
                Text(newPostsBannerText)
                    .font(.subheadline.weight(.semibold))
            }
            .foregroundStyle(theme.textPrimary)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.vertical, MeeshySpacing.smPlus)
            .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .accessibilityLabel(String(format: String(localized: "a11y.feed.new_posts.label", defaultValue: "%d nouveaux posts", bundle: .main), viewModel.newPostsCount))
        .accessibilityHint(String(localized: "a11y.feed.new_posts.hint", defaultValue: "Remonte en haut du fil pour les voir", bundle: .main))
        .padding(.top, 120)
        .transition(.move(edge: .top).combined(with: .opacity))
    }

    // MARK: - Composer Placeholder
    private func openComposer() {
        meeshyWithMotion(.travel, reduceMotion: reduceMotion) {
            showComposer = true
        }
    }

    /// La porte du composeur. Une publication en attente ne se signale que par
    /// l'horloge de sa carte (décision du porteur, #14879).
    private var composerPlaceholder: some View {
        FeedComposerPlaceholder(onCompose: openComposer, onRecordAudio: openAudioComposer)
            .padding(.bottom, MeeshySpacing.sm)
    }

    private func openAudioComposer() {
        showAudioComposer = true
    }

    // MARK: - Feed Scroll View
    private var feedScrollView: some View {
        // GeometryReader extérieur : fournit les bornes globales du viewport au
        // coordinator d'autoplay. Les cartes réel publient leur frame (.global)
        // via `reportReelFrame` ; `onPreferenceChange` les agrège et élit le réel
        // centré. iOS 16-compatible (pas d'API scroll iOS 17).
        GeometryReader { viewportProxy in
            let viewportFrame = viewportProxy.frame(in: .global)
            scrollContent
                .onPreferenceChange(ReelVisibilityPreferenceKey.self) { frames in
                    reelAutoplay.update(
                        frames: frames,
                        viewportMinY: viewportFrame.minY,
                        viewportMaxY: viewportFrame.maxY
                    )
                }
        }
    }

    private var scrollContent: some View {
        ScrollViewReader { scrollProxy in
            MeeshyRefreshableScroll(
                onRefresh: {
                    async let feedRefresh: Void = viewModel.refresh()
                    async let storyRefresh: Void = storyViewModel.loadStories(forceNetwork: true)
                    _ = await (feedRefresh, storyRefresh)
                },
                coordinateSpaceName: "feedScroll",
                onScrollOffsetChange: { offset in
                    scrollRelay.relayFeedOffset(offset)
                },
                topPadding: CollapsibleHeaderMetrics.expandedHeight
            ) {
                LazyVStack(spacing: MeeshySpacing.lg) {
                    Color.clear.frame(height: 0).id("feed-top")

                    // Story tray — same component used by the conversation list
                    // and the iPhone feed so stories load identically here. Le tap
                    // ouvre le viewer via StoryViewerCoordinator (chemin unique),
                    // exactement comme la liste de conversations.
                    //
                    // Absent sur iPad : les deux colonnes sont visibles EN MÊME
                    // TEMPS et la liste de conversations porte déjà ce même tray.
                    // L'afficher ici le montrait DEUX FOIS côte à côte, avec les
                    // mêmes avatars — la seconde occurrence n'apprend rien et
                    // repousse le fil vers le bas. `sizeClass == .regular` est le
                    // discriminant qui monte `iPadRootView` (cf. AdaptiveRootView),
                    // donc le tray de la colonne droite est là par construction.
                    // Les stories restent chargées : les anneaux d'auteur des
                    // cartes en dépendent.
                    if sizeClass != .regular {
                        StoryTrayView(viewModel: storyViewModel)
                    }

                    composerPlaceholder

                    // Error state
                    if let error = viewModel.error {
                        VStack(spacing: MeeshySpacing.md) {
                            Image(systemName: "exclamationmark.triangle")
                                .font(.largeTitle)
                                .foregroundStyle(.secondary)
                                .accessibilityHidden(true)
                            Text(String(localized: "feed.load.error", defaultValue: "Impossible de charger le fil"))
                                .font(.headline)
                            Text(error)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Button(String(localized: "common.retry", defaultValue: "Réessayer")) {
                                Task { await viewModel.loadFeed() }
                            }
                            .buttonStyle(.bordered)
                        }
                        .accessibilityElement(children: .combine)
                        .padding()
                    }

                    // Empty state when no posts and no error
                    if viewModel.hasLoaded && viewModel.posts.isEmpty && !viewModel.isLoading && viewModel.error == nil {
                        AdaptiveContentUnavailableView(
                            String(localized: "feed.empty.title", defaultValue: "Aucune publication de vos contacts"),
                            systemImage: "text.bubble"
                        )
                    }

                    // Cold-start skeleton list: only when no cached posts AND a load is in flight. Mirrors the
                    // height of the real cards so the surrounding layout never jumps when the first batch arrives.
                    if SkeletonVisibilityResolver.shouldShowSkeleton(
                        isLoading: viewModel.isLoading,
                        hasCachedData: !viewModel.posts.isEmpty
                    ) {
                        SkeletonFeedList()
                            .transition(.opacity)
                    }

                    // Posts with infinite scroll
                    ForEach(posts) { post in
                        FeedPostRow(
                            post: post,
                            viewModel: viewModel,
                            reelAutoplay: reelAutoplay,
                            engagement: engagement.snapshot(for: post),
                            authorStoryRing: storyViewModel.storyRingState(forUserId: post.authorId),
                            authorMoodEmoji: statusViewModel.statusForUser(userId: post.authorId)?.moodEmoji,
                            actions: postRowActions
                        )
                            .equatable().id(post.id)
                            .onAppear { viewModel.cardAppeared(post) }
                            .countsListedImpression(of: post.id, isVideo: post.isReel, in: impressions) { posts.firstIndex { $0.id == post.id } }
                    }

                    // La page suivante arrive : des cartes fantômes, jamais un indicateur sur du fond nu (#6987)
                    if viewModel.isLoadingMore {
                        SkeletonFeedList(count: 2)
                            .transition(.opacity)
                    }
                }
                .padding(.top, MeeshySpacing.md)
                .padding(.bottom, 100)
            }
            .modifier(FeedScrollTarget(target: $feedScrollTarget, proxy: scrollProxy))
            .overlay(alignment: .top) {
                ZStack {
                    if viewModel.newPostsCount > 0 {
                        newPostsPill(scrollProxy: scrollProxy)
                    }
                }
                .meeshyMotion(.rise, value: viewModel.newPostsCount > 0)
            }
        }
        .task {
            // Wire persistence layer on first appearance
            if viewModel.feedStore == nil {
                let deps = DependencyContainer.shared
                let store = FeedStore(persistence: deps.feedPersistence)
                viewModel.setupPersistence(
                    store: store,
                    socketHandler: deps.feedSocketHandler,
                    persistence: deps.feedPersistence
                )
                store.startObserving()
                await store.loadInitial()
            }

            if viewModel.posts.isEmpty {
                await viewModel.loadFeed()
            }
            // Seed liked / bookmark / repost state from the loaded posts (SDK-derived
            // `isLiked`, server-enriched `isBookmarkedByMe` / `isRepostedByMe`).
            // Preserves existing optimistic state: only seeds posts not yet tracked.
            engagement.seedFromLoadedPosts(viewModel.posts)
            // Defensive fallback for backends that haven't been upgraded yet
            // — pull bookmark IDs from the local cache so the filled icon
            // still appears for older sessions or when the server payload
            // is stale.
            await hydrateBookmarkSeeding()
            viewModel.subscribeToSocketEvents()
            // Load stories for the tray (same call as the conversation list /
            // iPhone feed). Cheap no-op when already loaded by iPadRootView.
            await storyViewModel.loadStories()
        }
        .adaptiveOnChange(of: feedFlagsFingerprint) { _, _ in
            engagement.reconcile(with: viewModel.posts)
        }
        .onReceive(SocialSocketManager.shared.postReactionAdded.receive(on: DispatchQueue.main)) { event in
            engagement.applyReactionAdded(
                emoji: event.emoji, userId: event.userId, postId: event.postId,
                currentUserId: AuthManager.shared.currentUser?.id
            )
        }
        .onReceive(SocialSocketManager.shared.postReactionRemoved.receive(on: DispatchQueue.main)) { event in
            engagement.applyReactionRemoved(
                emoji: event.emoji, userId: event.userId, postId: event.postId,
                currentUserId: AuthManager.shared.currentUser?.id
            )
        }
        // Unification du like : `post:liked`/`post:unliked` (événement CANONIQUE
        // absolu) purge le delta optimiste et confirme `isLiked` pour l'acteur.
        // Le chemin `post:reaction-*` ci-dessus reste pour les emojis NON-❤️.
        .onReceive(SocialSocketManager.shared.postLiked.receive(on: DispatchQueue.main)) { event in
            engagement.applyPostLiked(
                postId: event.postId, userId: event.userId,
                currentUserId: AuthManager.shared.currentUser?.id
            )
        }
        .onReceive(SocialSocketManager.shared.postUnliked.receive(on: DispatchQueue.main)) { event in
            engagement.applyPostUnliked(
                postId: event.postId, userId: event.userId,
                currentUserId: AuthManager.shared.currentUser?.id
            )
        }
        // Bookmark : même réconciliation canonique que le like (événement PERSONNEL).
        .onReceive(SocialSocketManager.shared.postBookmarked.receive(on: DispatchQueue.main)) { payload in
            engagement.applyPostBookmarked(
                postId: payload.postId, bookmarked: payload.bookmarked,
                hasAbsoluteCount: payload.bookmarkCount != nil
            )
        }
        .onDisappear {
            viewModel.unsubscribeFromSocketEvents()
            viewModel.feedStore?.stopObserving()
            // Flush, PAS cancel : annuler ici jetait le lot en cours de
            // groupement à chaque sortie du feed.
            Task { await impressions.flushNow() }
        }
        .sheet(isPresented: $showAudioComposer) {
            AudioPostComposerView(
                onPublish: { audioURL, mimeType, durationMs, transcription in
                    showAudioComposer = false
                    Task {
                        // La langue n'est plus passée ici : elle est celle de la
                        // transcription, et `PublishIntent` l'en tire. Ce site
                        // passait déjà `transcription?.language` — le paramètre
                        // n'était qu'une porte ouverte sur la divergence du
                        // jumeau de la feuille, qui empruntait la langue du
                        // sélecteur de TEXTE quand la transcription manquait.
                        await publishAudioPost(audioURL: audioURL, mimeType: mimeType, durationMs: durationMs, transcription: transcription)
                    }
                },
                onPublishBorrowed: { sound, _ in
                    showAudioComposer = false
                    Task { await publishBorrowedSoundPost(sound) }
                }
            )
        }
        // Story viewer présentation : unifiée via StoryViewerCoordinator au
        // niveau root (`.fullScreenCover(item:)`). L'ancien cover local
        // `(isPresented:)` + `selectedStoryUserId` séparé provoquait une capture
        // périmée de l'uid (écran noir « story introuvable »). Supprimé.
    }


    // MARK: - Post Action Presentations
    //
    // Partage, commentaires de réel, édition et citation sont déclenchés depuis
    // les CARTES du feed — jamais depuis le composer. Ces présentations vivaient
    // pourtant sur l'overlay inline iPad, monté sous `if showComposer` :
    // composer fermé, la vue portant le `.sheet` n'existait pas, donc
    // « Partager » et « Citer » ne produisaient rien. Pire, l'item restait armé
    // et bloquait les présentations suivantes du feed jusqu'au redémarrage.
    // Elles sont désormais ancrées au `body`, monté en permanence — et c'est cet
    // ancrage qui a permis de retirer l'overlay sans rien emporter.
    private func postActionPresentations(_ content: some View) -> some View {
        content
            .modifier(MeeshySendSheet(sent: $sentPost))
            .sheet(item: $reelCommentsPost) { post in
                // Même feuille de commentaires que les cartes post (`FeedPostCard`) —
                // ouverte directement depuis le bouton commentaire d'un réel du feed.
                CommentsSheetView(post: post, accentColor: post.authorColor)
            }
            .postEditCover(item: $editingPost) { post, draft in
                await viewModel.updatePost(post.id, content: draft.content, language: draft.language, type: draft.type, removeMediaIds: draft.removeMediaIds.isEmpty ? nil : draft.removeMediaIds, location: draft.location, visibility: draft.visibility, visibilityUserIds: draft.visibilityUserIds, known: draft.known, storyEffects: draft.storyEffects, additions: draft.additions)
            }
            .relayingMeeshyRouter(meeshyRouter) { view, router in view.fullScreenCover(item: $quoteTargetPost) { quoted in
                QuoteComposerDoor(
                    quoted: quoted,
                    storyViewModel: storyViewModel,
                    router: router,
                    conversationListViewModel: conversationListViewModel,
                    statusViewModel: statusViewModel,
                    onFinish: { quoteTargetPost = nil }
                )
            } }
    }
}

// See FeedPostCard.swift, FeedPostCard+Media.swift
// See FeedCommentsSheet.swift (CommentsSheetView, CommentRowView)
