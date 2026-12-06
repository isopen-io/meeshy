import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'onglet « Publications » du détail d'une communauté** (#16878).
///
/// Il se pose DANS le défilement du détail (`CommunityDetailScreen`) : pas de
/// `ScrollView` propre, une `LazyVStack` dont la dernière carte demande la
/// page suivante. La carte est celle du fil, avec ses gestes ; un post s'ouvre
/// sur son détail, un réel dans le lecteur immersif. Chaque état a son dessin :
/// chargement (cache vide seulement), vide, échec, hors-ligne.
///
/// **On y publie** (#21455) : un membre ou le créateur ouvre le composer du fil,
/// posé dans la communauté — l'action vit dans l'état vide et au-dessus de la
/// liste, comme sur le web. La publication part par
/// la file durable avec `communityId` ; sa carte optimiste paraît dans l'onglet
/// dès l'envoi, même hors ligne (`followPending`, #21510), et l'écho de la
/// socket la remplace par son `cmid` (`admitArrival`, #20683).
struct CommunityPostsTab: View {
    @StateObject private var viewModel: CommunityPostsViewModel
    let canPublish: Bool
    /// Le publieur du composer ouvert ici. Un `FeedViewModel` à lui, dont le
    /// cache n'écrit rien : celui du fil principal garderait sinon, pour seule
    /// page, la carte optimiste d'une publication de communauté.
    @StateObject private var publisher = FeedViewModel(feedCache: CommunityComposerFeedCache())
    @State private var isComposing = false

    @Environment(\.routerCommands) private var router
    /// Publication citée depuis son bouton Repost (#15911).
    @State private var quotedPost: FeedPost?
    @Environment(\.meeshyQuoteComposerHost) private var quoteHost
    /// Publication envoyée par « Envoyer » du menu ⋯ : la vue d'envoi Meeshy, où « Partager » mène dehors (#21306).
    @State private var sentPost: SharedContentWrapper?

    init(communityId: String, canPublish: Bool) {
        _viewModel = StateObject(wrappedValue: CommunityPostsViewModel(
            communityId: communityId,
            service: PostService.shared,
            socialSocket: SocialSocketManager.shared,
            cacheProvider: { await CacheCoordinator.shared.feed },
            onError: { FeedbackToastManager.shared.showError($0) }
        ))
        self.canPublish = canPublish
    }

    /// `nil` retire l'action (loi 4) : hors membre, ou sans hôte du composer.
    private var onCreatePost: (() -> Void)? {
        guard canPublish, quoteHost != nil else { return nil }
        return {
            HapticFeedback.light()
            isComposing = true
        }
    }

    var body: some View {
        content
            .padding(.top, MeeshySpacing.sm)
            .task { await viewModel.load() }
            .onReceive(publisher.$posts) { viewModel.followPending($0) }
            .onDisappear { Task { await viewModel.flushImpressions() } }
            .modifier(QuoteComposerCover(quoted: $quotedPost, host: quoteHost))
            .modifier(MeeshySendSheet(sent: $sentPost))
            .fullScreenCover(isPresented: $isComposing) { composer }
    }

    /// Le composer du fil, posé dans la communauté. Il se referme seul
    /// (`dismiss()` de la porte) et rend l'écran au détail.
    @ViewBuilder
    private var composer: some View {
        if let host = quoteHost {
            DocumentComposerDoor(
                intent: .community(viewModel.communityId),
                viewModel: publisher,
                storyViewModel: host.storyViewModel,
                router: host.router,
                conversationListViewModel: host.conversationListViewModel,
                statusViewModel: host.statusViewModel
            )
        }
    }

    @ViewBuilder
    private var content: some View {
        if viewModel.posts.isEmpty {
            emptyContent
        } else {
            postList
        }
    }

    @ViewBuilder
    private var emptyContent: some View {
        switch viewModel.phase {
        case .idle, .loading:
            ProgressView()
                .tint(MeeshyColors.brandPrimary)
                .frame(maxWidth: .infinity, minHeight: 160)
                .accessibilityLabel(String(localized: "community.posts.loading", defaultValue: "Chargement des publications", bundle: .main))
        case .loaded:
            EmptyStateView(
                icon: "photo.on.rectangle.angled",
                title: String(localized: "community.posts.empty.title", defaultValue: "Aucune publication", bundle: .main),
                actionLabel: onCreatePost == nil
                    ? nil
                    : String(localized: "community.posts.empty.action", defaultValue: "Créer une publication", bundle: .main),
                onAction: onCreatePost
            )
            .frame(minHeight: 200)
        case .failed:
            EmptyStateView(
                icon: "exclamationmark.triangle",
                title: String(localized: "community.posts.failed.title", defaultValue: "Publications indisponibles", bundle: .main),
                actionLabel: String(localized: "common.retry", defaultValue: "Réessayer", bundle: .main),
                onAction: { Task { await viewModel.refresh() } }
            )
            .frame(minHeight: 200)
        case .offline:
            EmptyStateView(
                icon: "wifi.slash",
                title: String(localized: "community.posts.offline.title", defaultValue: "Hors ligne", bundle: .main),
                actionLabel: String(localized: "common.retry", defaultValue: "Réessayer", bundle: .main),
                onAction: { Task { await viewModel.refresh() } }
            )
            .frame(minHeight: 200)
        }
    }

    @ViewBuilder
    private var createButton: some View {
        if let onCreatePost {
            Button(action: onCreatePost) {
                Label(String(localized: "community.posts.empty.action", defaultValue: "Créer une publication", bundle: .main),
                      systemImage: "square.and.pencil")
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.bordered)
            .tint(MeeshyColors.brandPrimary)
            .accessibilityIdentifier("community.posts.create")
        }
    }

    private var postList: some View {
        LazyVStack(spacing: MeeshySpacing.md) {
            createButton
            ForEach(viewModel.posts) { post in
                FeedPostCard(
                    post: post,
                    isBookmarked: post.isBookmarkedByMe,
                    isBookmarkInFlight: viewModel.isBookmarkInFlight(post.id),
                    displayRepostCount: post.repostCount,
                    isReposted: post.isRepostedByMe,
                    onLike: { id in Task { await viewModel.toggleLike(id) } },
                    onRepost: { id in Task { await viewModel.toggleRepost(id) } },
                    onQuote: quoteHost == nil ? nil : { _ in quotedPost = post },
                    onShare: { _ in sentPost = SharedContentWrapper(subject: .publication(post)) },
                    onBookmark: { id in Task { await viewModel.toggleBookmark(id) } },
                    onTapPost: { tapped in open(tapped) }
                )
                .equatable()
                .onAppear {
                    if post.id == viewModel.posts.last?.id {
                        Task { await viewModel.loadMore() }
                    }
                }
                .countsListedImpression(of: post.id, isVideo: post.isReel, in: viewModel.impressions) {
                    viewModel.position(of: post.id)
                }
            }

            if viewModel.isLoadingMore {
                ProgressView()
                    .padding()
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.bottom, MeeshySpacing.xl)
    }

    /// Un réel s'ouvre dans le lecteur immersif, amorcé avec les SEULS réels de
    /// la communauté ; un post, sur son détail.
    private func open(_ post: FeedPost) {
        HapticFeedback.medium()
        if post.isReel {
            ReelsPresenter.shared.present(
                posts: FeedPost.reels(from: viewModel.posts),
                startId: post.id,
                from: .community
            )
        } else {
            router.openPostDetail(post, from: .community)
        }
    }
}

/// Le cache du publieur d'une communauté : il ne lit ni n'écrit rien. La carte
/// optimiste vit dans le publieur le temps de l'envoi et l'onglet la suit ; le
/// fil principal ne la voit jamais remplacer ses pages.
private struct CommunityComposerFeedCache: FeedCacheStoring {
    func load(for key: String) async -> CacheResult<[FeedPost]> { .empty }
    func save(_ items: [FeedPost], for key: String) async throws {}
    func savePreservingFreshness(_ items: [FeedPost], for key: String) async throws {}
    func patchEverywhere(itemId: String, mutate: @Sendable (inout FeedPost) -> Void) async {}
    func removeEverywhere(itemId: String) async {}
}
