import Foundation
import Combine
import os
import MeeshySDK
import MeeshyUI

// MARK: - Feed Cache Seam

/// Reads the persisted feed so the reel pager can cold-start instantly and stay
/// populated offline. App-side (not SDK): it reaches into the named Meeshy
/// `CacheCoordinator.feed` store and encodes the product rule "open reels from
/// whatever feed page is cached". `.fresh`/`.stale` yield their snapshot;
/// `.expired`/`.empty` yield an empty list.
protocol ReelFeedCacheReading: Sendable {
    func cachedFeed(forKey key: String) async -> [FeedPost]
}

struct CacheCoordinatorReelFeedCache: ReelFeedCacheReading {
    func cachedFeed(forKey key: String) async -> [FeedPost] {
        switch await CacheCoordinator.shared.feed.load(for: key) {
        case .fresh(let posts, _), .stale(let posts, _):
            return posts
        case .expired, .empty:
            return []
        }
    }
}

/// Drives the immersive reel pager: holds the ordered list of reel posts,
/// the cursor for the affinity thread, the currently-visible reel, and the
/// optimistic like / bookmark state.
///
/// The pager opens instantly from whatever reels the feed already loaded
/// (cache-first seed), then pages the **affinity discovery thread** via
/// `getReels(seedReelId:)` — the dedicated `/posts/feed/reels` endpoint that
/// ranks reels by affinity to the entry reel (`seedReelId`), excludes the
/// viewer's own reels, and carries `isBookmarkedByMe`. A fresh launch (no entry
/// reel) pages the seedless « Pour toi » thread.
@MainActor
final class ReelsViewModel: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    @Published private(set) var reels: [FeedPost] = []
    /// Réel actuellement visible. Le `didSet` gère l'appartenance à la post room
    /// (`ROOMS.post`) du réel actif : on quitte l'ancienne, on rejoint la nouvelle.
    /// C'est ce qui rend le like du reel viewer cohérent en TEMPS RÉEL avec le feed
    /// et le détail (le gateway émet `post:liked` vers la post room — unification).
    @Published var currentId: String? {
        didSet {
            guard oldValue != currentId else { return }
            if let old = oldValue { SocialSocketManager.shared.leavePostRoom(postId: old) }
            if let new = currentId { SocialSocketManager.shared.joinPostRoom(postId: new) }
        }
    }
    @Published private(set) var isLoadingMore = false
    @Published private(set) var hasLoadedOnce = false

    /// Motif du dernier échec de chargement, `nil` quand le dernier
    /// aller-retour a abouti. Sans lui, une panne réseau au démarrage à froid
    /// se rendait « Aucun réel pour le moment » : le lecteur croyait qu'il
    /// n'existait rien, et n'avait aucun moyen de réessayer. Le journal seul
    /// ne corrige personne — il ne quitte pas la machine du développeur.
    @Published private(set) var loadFailure: String?

    @Published private(set) var likedIds: Set<String> = []
    @Published private(set) var bookmarkedIds: Set<String> = []
    /// Réels repartagés durant CETTE session de visionnage — append-only
    /// (comme `FeedView.postRepostedIds`, un repost ne se défait pas ici).
    @Published private(set) var repostedIds: Set<String> = []

    private var likeDelta: [String: Int] = [:]
    /// Optimistic bookmark-count bump per post id — same role as `likeDelta`.
    /// Purged when the canonical absolute count arrives on `post:bookmarked`.
    private var bookmarkDelta: [String: Int] = [:]
    private var repostDelta: [String: Int] = [:]
    /// Optimistic comment-count bump per post id (applied on top of the server
    /// count) so the reel's comment counter rises the instant a comment is sent.
    @Published private var commentDelta: [String: Int] = [:]
    private var heartInFlight: Set<String> = []
    private var bookmarkInFlight: Set<String> = []
    private var repostInFlight: Set<String> = []

    private var nextCursor: String?
    private var hasMore = true
    private var isFetching = false
    /// Le réel d'entrée (réel touché dans le feed) qui sème le thread d'affinité.
    /// `nil` pour un lancement « fresh » (long-press) → thread « Pour toi ».
    private var seedReelId: String?
    private var coldStartTask: Task<Void, Never>?
    private var cancellables = Set<AnyCancellable>()
    private let service: PostServiceProviding
    private let cache: ReelFeedCacheReading
    /// #10483 — l'impression d'un réel porte sa surface (`reels`) ; la source
    /// `feed` reste celle du compteur historique. Persistée, elle part dans le
    /// lot de la vue et de la durée (#26654) : un réel balayé, une requête.
    private lazy var impressions = ImpressionBatcher(source: "feed", surface: .reels, audience: audience)
    /// « Enregistrer » (#15994) : l'écrivain du fil — cache des favoris et toasts compris.
    private lazy var bookmarker = PostBookmarkWriter()
    /// #10501 — l'impression du réel actuellement à l'écran.
    private var listedImpression: String?
    /// #10483 — l'entrée du lecteur : le PREMIER réel compté porte la marque
    /// de la porte qui l'a ouvert (tap du fil ou du profil, notification,
    /// lien) ; les suivants, atteints par balayage, sont un listing `reels`.
    private let openSources: DetailOpenSourceProviding
    private let audience: any AudienceEventsRecording
    private var entryConsumed = false
    /// #22630 — les j'aime et favoris encore en file hors ligne, reposés sur
    /// la relecture du réel d'entrée : elle ne défait pas un geste pas encore parti.
    private let pendingEngagement: @MainActor () async -> FeedPendingEngagement
    private var entryRereadTask: Task<Void, Never>?

    /// Same key `FeedViewModel` writes the main feed under — the reel pager
    /// reuses that cache so a cold-start launch shares the feed's offline data.
    private static let feedCacheKey = "main-feed"

    init(
        service: PostServiceProviding = PostService.shared,
        cache: ReelFeedCacheReading = CacheCoordinatorReelFeedCache(),
        postDeletedEvents: AnyPublisher<String, Never> = SocialSocketManager.shared.postDeleted.eraseToAnyPublisher(),
        openSources: DetailOpenSourceProviding = DetailOpenSources.shared,
        audience: any AudienceEventsRecording = AudienceEventsQueue.shared,
        pendingEngagement: @escaping @MainActor () async -> FeedPendingEngagement = FeedPendingEngagement.live
    ) {
        self.service = service
        self.openSources = openSources
        self.audience = audience
        self.cache = cache
        self.pendingEngagement = pendingEngagement
        subscribeToLikeEvents()
        subscribeToBookmarkEvents()
        subscribeToPostDeletedEvents(postDeletedEvents)
    }

    /// S'abonne à l'événement CANONIQUE absolu `post:liked`/`post:unliked` (le ❤️
    /// du reel viewer y passe désormais, comme le feed et le détail). Le compteur
    /// `likeCount` fait autorité : on pose la base, on purge le delta optimiste et
    /// on confirme `isLiked` pour l'acteur.
    private func subscribeToLikeEvents() {
        SocialSocketManager.shared.postLiked
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.applyServerLike($0.postId, likeCount: $0.likeCount, userId: $0.userId, liked: true) }
            .store(in: &cancellables)
        SocialSocketManager.shared.postUnliked
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.applyServerLike($0.postId, likeCount: $0.likeCount, userId: $0.userId, liked: false) }
            .store(in: &cancellables)
    }

    private func applyServerLike(_ postId: String, likeCount: Int, userId: String, liked: Bool) {
        guard let index = reels.firstIndex(where: { $0.id == postId }) else { return }
        reels[index].likes = likeCount
        likeDelta[postId] = nil
        guard userId == AuthManager.shared.currentUser?.id else { return }
        reels[index].isLiked = liked
        if liked { likedIds.insert(postId) } else { likedIds.remove(postId) }
    }

    /// S'abonne à `post:bookmarked`. Le favori est PERSONNEL : le gateway n'émet
    /// l'événement que vers la feed room de l'utilisateur (`emitToUser`), donc tout
    /// événement reçu est notre propre action (depuis n'importe quelle session/vue).
    /// On réconcilie l'état local — idempotent avec l'optimistic update du toggle —
    /// ET le flag sur le modèle, pour que la persistance survive à la fermeture/réouverture.
    private func subscribeToBookmarkEvents() {
        SocialSocketManager.shared.postBookmarked
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.applyServerBookmark($0.postId, bookmarked: $0.bookmarked, bookmarkCount: $0.bookmarkCount) }
            .store(in: &cancellables)
    }

    /// Canonical reconciliation mirroring `applyServerLike` : the absolute
    /// `bookmarkCount` (when provided by the gateway) makes authority, so we set
    /// the model count and purge the optimistic delta. The icon is confirmed via
    /// `bookmarkedIds`. A nil count (older gateway) only reconciles the icon.
    private func applyServerBookmark(_ postId: String, bookmarked: Bool, bookmarkCount: Int?) {
        if bookmarked { bookmarkedIds.insert(postId) } else { bookmarkedIds.remove(postId) }
        if let index = reels.firstIndex(where: { $0.id == postId }) {
            reels[index].isBookmarkedByMe = bookmarked
            if let count = bookmarkCount {
                reels[index].bookmarkCount = count
                bookmarkDelta[postId] = nil
            }
        }
    }

    /// S'abonne à `post:deleted` (miroir de `FeedViewModel` : même événement,
    /// même retrait en direct). Contrairement au like/bookmark, ce flux est
    /// injecté en paramètre plutôt que lu sur `SocialSocketManager.shared`
    /// directement — la valeur par défaut couvre l'usage réel, l'injection
    /// permet aux tests de piloter l'événement sans mocker tout `SocialSocketProviding`.
    private func subscribeToPostDeletedEvents(_ events: AnyPublisher<String, Never>) {
        events
            .receive(on: DispatchQueue.main)
            .sink { [weak self] postId in self?.removeDeletedReel(postId) }
            .store(in: &cancellables)
    }

    /// Retire un reel supprimé (temps réel) du pager. Si c'était le reel
    /// COURANT, `currentId` avance vers celui qui prend sa place à l'index
    /// (le suivant), ou recule d'un cran s'il n'y a plus rien après lui ;
    /// `nil` si le pager devient vide (la vue affiche alors l'état vide).
    private func removeDeletedReel(_ postId: String) {
        guard let index = reels.firstIndex(where: { $0.id == postId }) else { return }
        let wasCurrent = currentId == postId
        reels.remove(at: index)
        guard wasCurrent else { return }
        currentId = reels.isEmpty ? nil : reels[min(index, reels.count - 1)].id
    }

    /// À appeler quand le viewer se ferme : quitte la post room du réel actif.
    func leaveActivePostRoom() {
        if let id = currentId { SocialSocketManager.shared.leavePostRoom(postId: id) }
    }

    var currentIndex: Int? {
        guard let currentId else { return nil }
        return reels.firstIndex { $0.id == currentId }
    }

    var currentReel: FeedPost? {
        guard let currentIndex else { return reels.first }
        return reels[currentIndex]
    }

    // MARK: - Loading

    /// Seeds the pager from posts already loaded in the feed so it opens
    /// instantly (cache-first), then cold-starts only when the seed is empty
    /// (long-press launch with no feed context).
    func seed(posts: [FeedPost], startId: String?) {
        // The entry reel seeds the affinity thread for all subsequent paging.
        seedReelId = startId
        let seeded = FeedPost.reels(from: posts)
        if !seeded.isEmpty {
            apply(reels: seeded, startId: startId)
            rereadEntry(startId)
        }
        if reels.isEmpty {
            coldStartTask = Task { [weak self] in await self?.coldStart(startId: startId) }
        }
    }

    /// Awaits the in-flight cold-start (cache seed + network revalidation). Used
    /// by tests to observe the terminal state deterministically; a no-op when no
    /// cold-start was launched (the pager was seeded from feed context).
    func awaitColdStart() async {
        await coldStartTask?.value
    }

    /// Cold-start launch (long-press feed button with no on-screen feed context).
    /// Hydrates cache-first from the persisted feed so the pager opens instantly
    /// and works offline, then revalidates from the network. A network failure
    /// leaves the cached reels in place instead of dropping to an empty screen.
    private func coldStart(startId: String?) async {
        let cached = FeedPost.reels(from: await cache.cachedFeed(forKey: Self.feedCacheKey))
        if !cached.isEmpty, reels.isEmpty {
            apply(reels: cached, startId: startId)
        }
        await fetch(reset: true)
    }

    private func apply(reels newReels: [FeedPost], startId: String?) {
        reels = newReels
        absorbServerFlags(newReels)
        currentId = startId.flatMap { id in newReels.contains { $0.id == id } ? id : nil } ?? newReels.first?.id
        hasLoadedOnce = true
    }

    func loadMoreIfNeeded(currentReel: FeedPost) async {
        guard let index = reels.firstIndex(where: { $0.id == currentReel.id }) else { return }
        if index >= reels.count - 3 {
            await fetch(reset: false)
        }
    }

    /// Rejoue le chargement après une panne. C'est ce que fait le bouton
    /// « Réessayer » de l'écran vide — un contrôle sans effet n'en serait pas un.
    func retryLoad() async {
        await fetch(reset: reels.isEmpty)
    }

    private func fetch(reset: Bool) async {
        guard !isFetching, reset || hasMore else { return }
        isFetching = true
        if !reset { isLoadingMore = true }
        defer {
            isFetching = false
            isLoadingMore = false
            hasLoadedOnce = true
        }
        do {
            let preferred = readerLanguages
            // Thread d'affinité dédié (exclut le seed + les réels du viewer, porte
            // `isBookmarkedByMe`). `FeedPost.reels` reste un garde-fou : la réponse
            // est déjà `type: REEL`, on filtre par sécurité.
            let response = try await service.getReels(seedReelId: seedReelId, cursor: reset ? nil : nextCursor, limit: 20)
            let mapped = response.data.map { $0.toFeedPost(preferredLanguages: preferred) }
            let newReels = FeedPost.reels(from: mapped)
            // L'ordre est STABLE sous le lecteur (#9702) : la passerelle reclasse
            // sa page à chaque lecture (les réels vus coulent, la graine est
            // exclue). Le réel regardé et ce qui le précède gardent leur place ;
            // une relecture ne réordonne que la suite, une page de plus s'ajoute.
            reels = reset
                ? ReelThreadOrder.refreshed(current: reels, anchorId: currentId, served: newReels)
                : ReelThreadOrder.appended(current: reels, served: newReels)
            absorbServerFlags(newReels)
            nextCursor = response.pagination?.nextCursor
            hasMore = response.pagination?.hasMore ?? (nextCursor != nil)
            // Sans réel regardé (premier chargement sur cache vide), le premier
            // réel servi le devient.
            if currentId == nil || !reels.contains(where: { $0.id == currentId }) {
                currentId = reels.first?.id
            }
            if loadFailure != nil { loadFailure = nil }
        } catch {
            // Le motif est PUBLIÉ, pas seulement journalisé : l'écran vide doit
            // pouvoir dire « panne » plutôt que « rien », et offrir un réessai.
            loadFailure = String(localized: "common.error.generic")
            // Transient network failures (offline blip, timeout) must NOT
            // permanently kill pagination: `hasMore` is left untouched (still
            // `true`) and `nextCursor` is preserved, so the next
            // `loadMoreIfNeeded` retries the SAME page instead of silently
            // no-op'ing forever (the guard at the top of this function requires
            // `hasMore` for a non-reset fetch to even reach the network).
            Logger.media.error("ReelsViewModel.fetch(reset: \(reset)) failed, keeping cursor for retry: \(error.localizedDescription, privacy: .public)")
        }
    }

    // MARK: - Entry reread (#22630)

    /// Le réel d'entrée s'affiche AUSSITÔT sur ce que la porte tenait (cache du
    /// fil, profil, favoris, recherche), puis se relit en silence : compteur et
    /// état de mon j'aime, favori, vues. Un échec garde ce qu'on avait, sans
    /// spinner ni motif d'échec — la page est déjà là.
    private func rereadEntry(_ startId: String?) {
        guard let startId, reels.contains(where: { $0.id == startId }) else { return }
        entryRereadTask?.cancel()
        entryRereadTask = Task { [weak self] in await self?.absorbServedEntry(startId) }
    }

    private var readerLanguages: [String] {
        ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .post)
    }

    /// Attend la relecture du réel d'entrée — pour les témoins.
    func awaitEntryReread() async {
        await entryRereadTask?.value
    }

    private func absorbServedEntry(_ id: String) async {
        let preferred = readerLanguages
        guard let fetched = try? await service.getPost(postId: id).toFeedPost(preferredLanguages: preferred),
              fetched.id == id, fetched.isReel, !Task.isCancelled else { return }
        let pending = await pendingEngagement()
        guard let served = pending.reapplied(to: [fetched]).first else { return }
        absorbServed(served)
    }

    /// Remplace l'élément par sa version servie. Un geste EN VOL garde sa
    /// valeur locale : la réponse de son propre envoi tranchera.
    private func absorbServed(_ served: FeedPost) {
        guard let index = reels.firstIndex(where: { $0.id == served.id }) else { return }
        let local = reels[index]
        var merged = served
        if heartInFlight.contains(served.id) {
            merged.likes = local.likes
            merged.isLiked = local.isLiked
        } else {
            likeDelta[served.id] = nil
            if served.isLiked { likedIds.insert(served.id) } else { likedIds.remove(served.id) }
        }
        if bookmarkInFlight.contains(served.id) {
            merged.bookmarkCount = local.bookmarkCount
            merged.isBookmarkedByMe = local.isBookmarkedByMe
        } else {
            bookmarkDelta[served.id] = nil
            if served.isBookmarkedByMe { bookmarkedIds.insert(served.id) } else { bookmarkedIds.remove(served.id) }
        }
        reels[index] = merged
    }

    private func absorbServerFlags(_ posts: [FeedPost]) {
        for post in posts {
            if post.isLiked { likedIds.insert(post.id) }
            if post.isBookmarkedByMe { bookmarkedIds.insert(post.id) }
        }
    }

    // MARK: - Derived display state

    func isLiked(_ id: String) -> Bool { likedIds.contains(id) }
    func isBookmarked(_ id: String) -> Bool { bookmarkedIds.contains(id) }
    func isReposted(_ id: String) -> Bool { repostedIds.contains(id) }

    /// Repost count including the optimistic bump from a just-fired repost —
    /// même rôle que `bookmarkCount`.
    func repostCount(_ post: FeedPost) -> Int {
        max(0, post.repostCount + (repostDelta[post.id] ?? 0))
    }

    func likeCount(_ post: FeedPost) -> Int {
        max(0, post.likes + (likeDelta[post.id] ?? 0))
    }

    /// Bookmark count including the optimistic delta from a just-toggled bookmark
    /// (reconciled to the absolute server count on `post:bookmarked`).
    func bookmarkCount(_ post: FeedPost) -> Int {
        max(0, post.bookmarkCount + (bookmarkDelta[post.id] ?? 0))
    }

    /// Comment count including the optimistic bump from a just-sent comment.
    func commentCount(_ post: FeedPost) -> Int {
        max(0, post.commentCount + (commentDelta[post.id] ?? 0))
    }

    /// Called when the comment sheet confirms a comment was sent for `postId` —
    /// bumps the reel's comment counter immediately (the rail reads `commentCount`).
    func didSendComment(postId: String) {
        commentDelta[postId, default: 0] += 1
        noteAction(.commented)
    }

    // MARK: - Interactions (optimistic)

    /// **Poser un émoji AUTRE que le cœur** (comme sur les stories »).
    ///
    /// Le cœur garde `toggleLike` : il porte l'état `isLiked`, le compteur
    /// affiché, la réconciliation optimiste et son repli REST — tout un
    /// appareil que le serveur alimente par l'événement canonique `post:liked`.
    /// Un émoji quelconque n'a rien de tout cela : il n'existe pas de
    /// « isLaughed » ni de compteur par émoji dans cette vue.
    ///
    /// Le geste est donc ADDITIF, jamais un basculement : poser 😂 ne retire
    /// pas ❤️ et ne se dé-pose pas d'un second appui — ce serait promettre un
    /// état que la vue ne sait ni afficher ni réconcilier. Le retrait passe par
    /// les surfaces qui montrent le détail des réactions.
    ///
    /// Aucun rollback optimiste : rien n'est peint localement, donc rien à
    /// défaire. L'échec est silencieux ici et le restera tant que le rail
    /// n'affichera pas les réactions autres que le cœur.
    func react(_ post: FeedPost, emoji: String) {
        guard emoji != MeeshyQuickReactions.heart else {
            toggleLike(post)
            return
        }
        noteAction(.reacted)
        Task {
            try? await withTaskTimeout(seconds: TaskTimeoutDefaults.socialReaction) {
                _ = try await SocialSocketManager.shared.addPostReaction(
                    postId: post.id, emoji: emoji)
            }
        }
    }

    func toggleLike(_ post: FeedPost) {
        let id = post.id
        guard !heartInFlight.contains(id) else { return }
        heartInFlight.insert(id)
        let wasLiked = likedIds.contains(id)
        applyLike(id: id, liked: !wasLiked)
        if !wasLiked { noteAction(.reacted) }
        Task {
            do {
                // Socket PRIMAIRE (réaction ❤️) — NORMALISE le reels sur le feed et le
                // détail (qui écrivaient déjà via socket). Le serveur émet l'événement
                // canonique `post:liked` → `applyServerLike` réconcilie base + delta.
                // Timeout dur : protège contre un SocialSocketManager bloqué (heartInFlight
                // resterait verrouillé). Miroir de `FeedView.togglePostHeart`.
                try await withTaskTimeout(seconds: TaskTimeoutDefaults.socialReaction) {
                    if wasLiked {
                        _ = try await SocialSocketManager.shared.removePostReaction(
                            postId: id, emoji: StoryViewerView.heartEmoji
                        )
                    } else {
                        _ = try await SocialSocketManager.shared.addPostReaction(
                            postId: id, emoji: StoryViewerView.heartEmoji
                        )
                    }
                }
            } catch {
                // Fallback REST (mutuellement exclusif avec le socket : déclenché SEULEMENT
                // si le socket échoue). Rollback de l'optimistic UNIQUEMENT si le REST
                // échoue aussi — sinon le like est persisté côté serveur.
                let restOK: Bool
                do {
                    if wasLiked { try await service.unlike(postId: id) }
                    else { try await service.like(postId: id) }
                    restOK = true
                } catch {
                    // La limite du jour (#9571) se dit ; le geste se défait.
                    DailyGestureLimitNotice.surface(error)
                    restOK = false
                }
                if !restOK { applyLike(id: id, liked: wasLiked) }
            }
            heartInFlight.remove(id)
        }
    }

    private func applyLike(id: String, liked: Bool) {
        if liked {
            guard !likedIds.contains(id) else { return }
            likedIds.insert(id)
            likeDelta[id] = (likeDelta[id] ?? 0) + 1
        } else {
            guard likedIds.contains(id) else { return }
            likedIds.remove(id)
            likeDelta[id] = (likeDelta[id] ?? 0) - 1
        }
    }

    func toggleBookmark(_ post: FeedPost) {
        let id = post.id
        guard !bookmarkInFlight.contains(id) else { return }
        bookmarkInFlight.insert(id)
        let wasBookmarked = bookmarkedIds.contains(id)
        if wasBookmarked {
            bookmarkedIds.remove(id)
            bookmarkDelta[id] = (bookmarkDelta[id] ?? 0) - 1
        } else {
            bookmarkedIds.insert(id)
            bookmarkDelta[id] = (bookmarkDelta[id] ?? 0) + 1
            noteAction(.bookmarked)
        }
        Task { [weak self] in
            guard let self else { return }
            await bookmarker.write(bookmarked: !wasBookmarked, postId: id, post: post, onRejected: { [weak self] in
                guard let self else { return }
                if wasBookmarked {
                    bookmarkedIds.insert(id)
                    bookmarkDelta[id] = (bookmarkDelta[id] ?? 0) + 1
                } else {
                    bookmarkedIds.remove(id)
                    bookmarkDelta[id] = (bookmarkDelta[id] ?? 0) - 1
                }
            })
            bookmarkInFlight.remove(id)
        }
    }

    /// Repartage direct (sans citation), append-only — mirroir de
    /// `FeedView.togglePostRepost`. Optimiste : `repostedIds`/`repostDelta`
    /// s'appliquent immédiatement, rollback UNIQUEMENT si l'API échoue (le
    /// backend n'offre pas d'« un-repost », donc pas de toggle possible).
    func repost(_ post: FeedPost) {
        let id = post.id
        guard !repostInFlight.contains(id) else { return }
        repostInFlight.insert(id)
        repostedIds.insert(id)
        repostDelta[id, default: 0] += 1
        noteAction(.shared)
        Task {
            defer { repostInFlight.remove(id) }
            do {
                let cible = RepostTargeting.target(
                    cardId: id, cardType: post.type,
                    repostOfId: post.repost?.id, originalRepostOfId: post.repost?.originalRepostOfId
                )
                try await RepostPublisher(postService: service).publish(
                    .simple(postId: cible.postId, targetType: cible.targetType, visibility: nil)
                )
                FeedbackToastManager.shared.showSuccess(String(localized: "feed.post.repost.success", defaultValue: "Repartage", bundle: .main))
            } catch {
                repostedIds.remove(id)
                repostDelta[id, default: 0] -= 1
                FeedbackToastManager.shared.showError(String(localized: "feed.post.repost.error", defaultValue: "Erreur lors du repost", bundle: .main))
            }
        }
    }

    /// Records a share on `post` and mints a **deduplicated** tracking link.
    /// Returns the absolute
    /// `meeshy.me/l/<token>` short URL so the caller can present the system share
    /// sheet, or `nil` on failure (the caller falls back to the raw post URL).
    ///
    /// Replaces the old plain `share(postId:)` path, which incremented the server
    /// `shareCount` on EVERY tap with no dedup — re-taps inflated the counter even
    /// though nothing new was shared (a reel showed 23 shares for 4 unique views).
    /// The `generateLink: true` path upserts one link per (post, sharer): the
    /// counter rises at most once per sharer, exactly like the feed.
    func shareLink(for post: FeedPost) async -> String? {
        noteAction(.shared)
        do {
            let result = try await service.share(postId: post.id, platform: "system", generateLink: true)
            return result.shortUrl
        } catch {
            return nil
        }
    }

    // MARK: - Options « … » (parité avec le menu du feed — FeedViewModel)

    /// Suppression optimiste, avec rollback si l'API échoue. Réutilise
    /// `removeDeletedReel` (même logique d'avancement du pager que l'événement
    /// temps réel `post:deleted`) pour ne pas dupliquer la règle d'avancement.
    func deletePost(_ postId: String, reason: String? = nil) async {
        await withdrawPost(postId, .delete(reason: reason))
    }

    /// Suppression, retrait ou passage en privé (#11535) : même retrait optimiste, même retour arrière.
    func withdrawPost(_ postId: String, _ withdrawal: PublicationWithdrawal) async {
        guard let removedIndex = reels.firstIndex(where: { $0.id == postId }) else { return }
        let removedReel = reels[removedIndex]
        let snapshotCurrentId = currentId
        removeDeletedReel(postId)
        let advancedTo = currentId
        do {
            try await withdrawal.perform(postId: postId, with: service)
            FeedbackToastManager.shared.showSuccess(withdrawal.successText(deleted: String(localized: "feed.post.deleted", defaultValue: "Publication supprimée", bundle: .main)))
        } catch {
            // Remet CE réel à sa place — la page chargée pendant l'appel reste — et ne ramène le pager
            // dessus que si l'utilisateur n'a pas bougé depuis (`OptimisticRollback`).
            reels = OptimisticRollback.restoring(removedReel, at: removedIndex, into: reels)
            if currentId == advancedTo { currentId = snapshotCurrentId }
            FeedbackToastManager.shared.showError(withdrawal.failureText(deleteError: String(localized: "feed.post.deleteError", defaultValue: "Erreur lors de la suppression", bundle: .main)))
        }
    }

    func reportPost(_ postId: String) async {
        do {
            try await ReportService.shared.reportPost(postId: postId, reportType: "inappropriate", reason: nil)
            FeedbackToastManager.shared.showSuccess(String(localized: "feed.post.reported", defaultValue: "Publication signalée", bundle: .main))
        } catch {
            FeedbackToastManager.shared.showError(String(localized: "feed.post.reportError", defaultValue: "Erreur lors du signalement", bundle: .main))
        }
    }

    /// Ferme / rouvre les commentaires d'un réel (#16541) — même geste que le fil.
    func toggleComments(_ postId: String) async {
        guard let current = reels.first(where: { $0.id == postId })?.commentsDisabled else { return }
        await CommentSettingsToggle.run(postId: postId, current: current, service: service) { closed in
            guard let index = reels.firstIndex(where: { $0.id == postId }) else { return }
            reels[index].commentsDisabled = closed
        }
    }

    /// La modération change la visibilité d'un réel, qui reste à l'écran (#26974).
    func changeAudience(_ postId: String, _ change: PublicationAudienceChange,
                        with service: any PublicationAudienceServiceProviding = PublicationAudienceService()) async {
        guard let current = reels.first(where: { $0.id == postId }) else { return }
        await PublicationAudienceModeration.run(postId: postId, current: current.visibility, change: change, service: service) { served in
            guard let index = reels.firstIndex(where: { $0.id == postId }) else { return }
            reels[index].visibility = served
        }
    }

    func pinPost(_ postId: String) async {
        do {
            try await service.pinPost(postId: postId)
            FeedbackToastManager.shared.showSuccess(String(localized: "feed.post.pinned", defaultValue: "Publication épinglée", bundle: .main))
        } catch {
            FeedbackToastManager.shared.showError(String(localized: "feed.post.pinError", defaultValue: "Erreur lors de l'épinglage", bundle: .main))
        }
    }

    /// Met à jour le texte d'un reel possédé. Miroir de `FeedViewModel.updatePost`
    /// mais sur `reels` : mutation optimiste immédiate, re-hydratation depuis la
    /// réponse serveur, rollback sur échec.
    func updatePost(
        _ postId: String,
        content: String,
        language: String? = nil,
        type: String? = nil,
        removeMediaIds: [String]? = nil,
        location: PostLocationUpdate? = nil,
        visibility: String? = nil,
        visibilityUserIds: [String]? = nil,
        known: Set<PostEditField> = EditPostDraft.documentFields, storyEffects: StoryEffects? = nil, additions: PostEditAdditions = PostEditAdditions()
    ) async {
        guard let idx = reels.firstIndex(where: { $0.id == postId }) else { return }
        let snapshot = reels[idx]
        var optimistic = snapshot
        optimistic.content = content
        optimistic.translatedContent = nil
        optimistic.translations = nil
        switch location {
        case .set(let place): optimistic.location = place
        case .remove: optimistic.location = nil
        case nil: break
        }
        // L'audience bouge tout de suite, comme le texte : sans cela le badge
        // de visibilité garde l'ancienne valeur jusqu'au prochain
        // rafraîchissement et l'auteur croit son resserrement perdu.
        if let visibility {
            optimistic.visibility = visibility
            optimistic.visibilityUserIds = visibilityUserIds
        }
        reels[idx] = optimistic
        do {
            // Le corps ne se construit plus ici : `known` dit ce que la
            // surface a su RENDRE, `PostEditPayload.build` en tire le PUT. Un
            // champ non déclaré est OMIS, et le serveur préserve le sien.
            let updated = try await service.update(postId: postId, known: known, draft: additions.completing(PostEditDraft(
                content: content, visibility: visibility, visibilityUserIds: visibilityUserIds,
                originalLanguage: language, type: type, removeMediaIds: removeMediaIds, storyEffects: storyEffects,
                location: location
            )))
            if let newIdx = reels.firstIndex(where: { $0.id == postId }) {
                reels[newIdx] = updated.toFeedPost(preferredLanguages: readerLanguages)
            }
            FeedbackToastManager.shared.showSuccess(String(localized: "feed.post.edited", defaultValue: "Publication modifiée", bundle: .main))
        } catch {
            if let rollbackIdx = reels.firstIndex(where: { $0.id == postId }) {
                reels[rollbackIdx] = snapshot
            }
            if !DailyGestureLimitNotice.surface(error) {
                FeedbackToastManager.shared.showError(String(localized: "feed.post.editError", defaultValue: "Erreur lors de la modification", bundle: .main))
            }
        }
    }

    /// Une micro-action sur le réel à l'écran, notée dans sa session d'engagement.
    private func noteAction(_ type: EngagementAction.ActionType) {
        EngagementTracker.shared.recordAction(type, surface: .reels)
    }

    func recordView(_ id: String) {
        // Le lecteur de réels EST un écran détail (#10483) : chaque réel qui
        // s'installe à l'écran compte une vue (et une impression ci-dessous),
        // ici seulement — le tap qui présente le lecteur n'envoie que `open`.
        audience.record([.view(postId: id, durationMs: nil, surface: .reels, entry: readerEntry(for: id))])
        // Impression (portée) — le réel est apparu à l'écran. Comptée à CHAQUE
        // apparition : revenir sur un réel déjà vu est une nouvelle impression.
        // La déduplication de session qui vivait ici plafonnait le compteur à 1
        // par réel et par lancement d'app.
        closeListedImpression()
        listedImpression = impressions.recordListed(id, position: reels.firstIndex { $0.id == id }, isVideo: true)
        // Un réel installé occupe tout l'écran jusqu'au suivant.
        if let listedImpression { impressions.noteVisible(fraction: 1, of: listedImpression) }
    }

    /// Le réel à l'écran cède la place : sa mesure de visibilité se clôt.
    private func closeListedImpression() {
        guard let previous = listedImpression else { return }
        listedImpression = nil
        impressions.noteGone(previous)
    }

    private func readerEntry(for id: String) -> ContentEntry {
        guard entryConsumed else {
            entryConsumed = true
            return openSources.consumeEntry(for: id)
        }
        return .listing(.reels)
    }

    /// Le lecteur se ferme : les impressions en attente partent.
    func flushImpressions() async {
        closeListedImpression()
        await impressions.flushNow()
    }
}
