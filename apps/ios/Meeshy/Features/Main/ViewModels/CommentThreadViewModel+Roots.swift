import Foundation
import MeeshySDK

/// How a root load ended, for what the surface does around it (a toast, a
/// log, the reply previews).
enum CommentRootsOutcome: Equatable {
    case cache
    case network
    case failed
    case skipped
}

/// What stands under the last root (#26661): nothing, the rest on offer, or the page on its way.
nonisolated enum CommentsNextPage: Equatable, Sendable {
    case none
    case offered
    case loading
}

/// The root comments of the thread (#13133): cache first, the first page, the
/// next pages from the cursor and the hunt of a notified root — one rule for
/// the sheet, the post detail and the story viewer.
extension CommentThreadViewModel {

    var isLoadingRoots: Bool { rootsInFlight != nil && rootsInFlight == entity }

    /// Only once the server said there is more: an unknown pagination offers nothing, and an empty list has no rest.
    var nextRootsPage: CommentsNextPage {
        guard rootsHasMore == true, !topLevelRoots.isEmpty else { return .none }
        return isLoadingRoots ? .loading : .offered
    }

    /// Top-level rows plus the replies they announce — comparable to the
    /// gateway's `commentCount`, which counts every row.
    var knownTotal: Int {
        topLevelRoots.count + topLevelRoots.reduce(0) { $0 + $1.replies }
    }

    /// Serves the cached roots at once; a fresh cache stops there, a stale or
    /// missing one is followed by the first page. An expired cache paints what
    /// the disk still holds before that page, like a stale one (#18938) — the
    /// TTL says "revalidate", never "show nothing". With `serverTotal`, a fresh
    /// cache also says whether more rows exist, and so does a first page that
    /// could not be read; a cache of nothing under a larger total has no row to
    /// offer the rest from, and the first page is read at once. `carried`: the rows the surface
    /// already shows for this post (the feed embeds the top 3 comments) — with
    /// nothing in cache they are painted at once instead of an empty section (#26655).
    @discardableResult
    func loadRoots(serverTotal: Int? = nil, carried: [FeedComment] = []) async -> CommentRootsOutcome {
        let target = entity
        guard rootsInFlight != target else { return .skipped }
        rootsInFlight = target
        defer { if rootsInFlight == target { rootsInFlight = nil } }
        let cached = await store.load(target.rootsCacheKey)
        guard entity == target else { return .skipped }
        switch cached {
        case .fresh(let comments, _):
            show(cached: comments)
            offerTheRest(ifBeyond: serverTotal)
            guard topLevelRoots.isEmpty, rootsHasMore == true else { return .cache }
            return await paint(carried, thenFirstPageOf: target, serverTotal: serverTotal)
        case .stale(let comments, _):
            return await paint(comments, thenFirstPageOf: target, serverTotal: serverTotal)
        case .expired:
            let onDisk = await store.loadIgnoringExpiry(target.rootsCacheKey) ?? []
            return await paint(onDisk.isEmpty ? carried : onDisk, thenFirstPageOf: target, serverTotal: serverTotal)
        case .empty:
            return await paint(carried, thenFirstPageOf: target, serverTotal: serverTotal)
        }
    }

    /// Rows already in hand, then the first page over them.
    private func paint(
        _ rows: [FeedComment], thenFirstPageOf target: CommentThreadEntity, serverTotal: Int?
    ) async -> CommentRootsOutcome {
        guard entity == target else { return .skipped }
        if !rows.isEmpty { show(cached: rows) }
        let outcome = await fetchRootsPage(cursor: nil, for: target).outcome
        if outcome == .failed { offerTheRest(ifBeyond: serverTotal) }
        return outcome
    }

    /// A served total only ever adds: a larger one offers the rest, a smaller one (an old card) proves no end, and a
    /// notified comment is still looked for. An end that was read stays one, whatever the total counts besides.
    private func offerTheRest(ifBeyond serverTotal: Int?) {
        let wasReadToItsEnd = rootsHasMore == false && rootsNextCursor == nil && unconfirmedRoots.isEmpty
        let isLarger = serverTotal.map { $0 > knownTotal } ?? false
        guard rootsNextCursor != nil || (isLarger && !wasReadToItsEnd) else { return }
        rootsHasMore = true
    }

    /// The next (older) page, in its place and deduplicated. An unknown
    /// pagination starts from the first page, and a page that only brings back
    /// what the cache already showed is followed by the next one: one press
    /// adds rows, or reaches the end (#26661). A page that fails stays on
    /// offer, as on the web and on Android; nothing announced, nothing offered.
    @discardableResult
    func loadMoreRoots() async -> CommentRootsOutcome {
        let target = entity
        guard rootsInFlight != target, rootsHasMore != false else { return .skipped }
        rootsInFlight = target
        defer { if rootsInFlight == target { rootsInFlight = nil } }
        for _ in 0..<CommentTargetHunter.defaultMaxPages {
            let cursor = rootsNextCursor
            let read = await fetchRootsPage(cursor: cursor, for: target)
            if read.outcome == .failed, rootsHasMore == nil { rootsHasMore = false }
            guard read.outcome == .network, !read.addsRows, let next = rootsNextCursor, next != cursor else {
                return read.outcome
            }
        }
        return .network
    }

    /// The first page again, merged over what is shown (a socket reconnect).
    func refreshFirstRootsPage() async {
        let target = entity
        guard rootsInFlight != target else { return }
        rootsInFlight = target
        defer { if rootsInFlight == target { rootsInFlight = nil } }
        await fetchRootsPage(cursor: nil, for: target)
    }

    /// A notified root beyond the loaded pages: follows the cursor until one
    /// of `ids` is there (bounded — `CommentTargetHunter`), or a page fails.
    @discardableResult
    func loadRootsUntilPresent(_ ids: Set<String>) async -> Bool {
        var hasFailed = false
        return await CommentTargetHunter.hunt(
            isPresent: { [weak self] in self?.roots.contains { ids.contains($0.id) } ?? true },
            hasMore: { [weak self] in !hasFailed && (self.map { $0.rootsHasMore != false } ?? false) },
            loadNextPage: { [weak self] in hasFailed = await self?.loadMoreRoots() == .failed }
        )
    }

    /// Cached (or carried) rows over the shown ones: they wait for the page that will confirm them.
    private func show(cached rows: [FeedComment]) {
        unconfirmedRoots.formUnion(Set(rows.map(\.id)).subtracting(roots.map(\.id)))
        roots = CommentSheetRules.inServedOrder(rows, over: roots)
        onRootsLoaded(rows)
    }

    /// A served page over the shown rows. Read from the top it answers for every row known before it left; further
    /// down, only for the cached rows nothing had confirmed: a row it covers without serving it is gone, whatever this
    /// device alone knows (a send in flight, an echo that landed meanwhile) stays. A page that does not say whether more
    /// follows answers for nothing past its last row. Returns the rows still waiting.
    private func land(_ page: [FeedComment], hasMore: Bool, answeringFor awaited: Set<String>) -> Set<String> {
        let beyond = CommentSheetRules.beyondReach(
            of: page, hasMore: hasMore, awaited: roots.filter { awaited.contains($0.id) })
        let gone = awaited.subtracting(beyond).subtracting(page.map(\.id))
        roots = CommentSheetRules.inServedOrder(page, over: roots.filter { !gone.contains($0.id) })
        onRootsLoaded(page)
        return beyond
    }

    /// Where the next page starts. The first page read again (a reconnect) over several served pages joins them: the
    /// pagination stays at their end, and what is already shown is not asked twice. When it joins none of them, more
    /// than a page arrived meanwhile: its own cursor fills the gap. Only rows a page served tell: an echo or an own send
    /// that landed before this reading says nothing of the rows the cut hid.
    private func moveOn(to next: String?, after page: [FeedComment], beyond: Set<String>, isReadAgain: Bool) {
        let pageIds = Set(page.map(\.id))
        let joins = isReadAgain && !servedRoots.isDisjoint(with: pageIds) && !servedRoots.isDisjoint(with: beyond)
        unconfirmedRoots = joins ? beyond.intersection(unconfirmedRoots) : beyond
        servedRoots = isReadAgain && !joins ? pageIds : servedRoots.union(pageIds)
        rootsNextCursor = joins ? rootsNextCursor : next
        rootsHasMore = rootsNextCursor != nil
    }

    @discardableResult
    private func fetchRootsPage(
        cursor: String?, for target: CommentThreadEntity
    ) async -> (outcome: CommentRootsOutcome, addsRows: Bool) {
        let known = Set(CommentSheetRules.persistableComments(roots).map(\.id))
        do {
            let response = try await postService.getComments(
                postId: target.id, cursor: cursor, limit: target.rootsPageSize,
                replies: CommentReplyPreviews.rowsPerRoot)
            let page = await mapped(response.data, parentId: nil)
            let previews = await servedReplyPreviews(in: response.data)
            guard entity == target else { return (.skipped, false) }
            let hasMore = response.pagination?.hasMore
            let next = response.pagination?.nextCursor.flatMap { hasMore == true && !$0.isEmpty ? $0 : nil }
            let beyond = land(page, hasMore: hasMore ?? true, answeringFor: cursor == nil ? known : unconfirmedRoots)
            moveOn(to: next, after: page, beyond: beyond, isReadAgain: cursor == nil)
            onRootsFetched(response.data)
            let adopted = adopt(previews)
            await store.save(target.rootsCacheKey, CommentSheetRules.persistableComments(roots))
            await persistReplyPreviews(adopted)
            return (.network, page.contains { !known.contains($0.id) })
        } catch {
            // Une lecture annulée n'est pas une panne : elle ne dit rien et ne ferme pas la pagination.
            guard !Task.isCancelled, !(error is CancellationError) else { return (.skipped, false) }
            return (entity == target ? .failed : .skipped, false)
        }
    }
}
