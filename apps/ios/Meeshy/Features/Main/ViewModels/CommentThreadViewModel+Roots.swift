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

/// The root comments of the thread (#13133): cache first, the first page, the
/// next pages from the cursor and the hunt of a notified root — one rule for
/// the sheet, the post detail and the story viewer.
extension CommentThreadViewModel {

    var isLoadingRoots: Bool { rootsInFlight != nil && rootsInFlight == entity }

    /// Top-level rows plus the replies they announce — comparable to the
    /// gateway's `commentCount`, which counts every row.
    var knownTotal: Int {
        topLevelRoots.count + topLevelRoots.reduce(0) { $0 + $1.replies }
    }

    /// Serves the cached roots at once; a fresh cache stops there, a stale or
    /// missing one is followed by the first page. An expired cache paints what
    /// the disk still holds before that page, like a stale one (#18938) — the
    /// TTL says "revalidate", never "show nothing". With `serverTotal`, a fresh
    /// cache also says whether more rows exist. `carried`: the rows the surface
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
            absorb(comments)
            if let serverTotal { rootsHasMore = serverTotal > knownTotal }
            return .cache
        case .stale(let comments, _):
            return await paint(comments, thenFirstPageOf: target)
        case .expired:
            let onDisk = await store.loadIgnoringExpiry(target.rootsCacheKey) ?? []
            return await paint(onDisk.isEmpty ? carried : onDisk, thenFirstPageOf: target)
        case .empty:
            return await paint(carried, thenFirstPageOf: target)
        }
    }

    /// Rows already in hand, then the first page over them.
    private func paint(_ rows: [FeedComment], thenFirstPageOf target: CommentThreadEntity) async -> CommentRootsOutcome {
        guard entity == target else { return .skipped }
        guard !rows.isEmpty else { return await fetchRootsPage(cursor: nil, for: target) }
        absorb(rows)
        return await fetchRootsPage(cursor: nil, for: target, dropping: Set(rows.map(\.id)))
    }

    /// The next (older) page — appended, deduplicated. An unknown pagination
    /// asks for page 1; only a known end stops. A failure ends the pagination.
    @discardableResult
    func loadMoreRoots() async -> CommentRootsOutcome {
        let target = entity
        guard rootsInFlight != target, rootsHasMore != false else { return .skipped }
        rootsInFlight = target
        defer { if rootsInFlight == target { rootsInFlight = nil } }
        let outcome = await fetchRootsPage(cursor: rootsNextCursor, for: target)
        if outcome == .failed { rootsHasMore = false }
        return outcome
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
    /// of `ids` is there (bounded — `CommentTargetHunter`).
    @discardableResult
    func loadRootsUntilPresent(_ ids: Set<String>) async -> Bool {
        await CommentTargetHunter.hunt(
            isPresent: { [weak self] in self?.roots.contains { ids.contains($0.id) } ?? true },
            hasMore: { [weak self] in self.map { $0.rootsHasMore != false } ?? false },
            loadNextPage: { [weak self] in await self?.loadMoreRoots() }
        )
    }

    /// Merges a page over the shown rows, keeping what only this device knows
    /// (an optimistic send, a socket echo). `dropping`: stale cached rows the
    /// page no longer serves (deleted meanwhile) do not survive it — unless
    /// they are older than `reach`, the oldest row the page covers: those
    /// belong to the next pages and stay after it.
    private func absorb(_ comments: [FeedComment], dropping stale: Set<String> = [], reach: Date = .distantPast) {
        let unserved = stale.subtracting(comments.map(\.id))
        let kept = roots.filter { !unserved.contains($0.id) }
        let beyond = roots.filter { unserved.contains($0.id) && $0.timestamp < reach }
        roots = CommentSheetRules.mergeFetchedComments(current: kept, fetched: comments) + beyond
        onRootsLoaded(comments)
    }

    @discardableResult
    private func fetchRootsPage(
        cursor: String?, for target: CommentThreadEntity, dropping stale: Set<String> = []
    ) async -> CommentRootsOutcome {
        do {
            let response = try await postService.getComments(
                postId: target.id, cursor: cursor, limit: target.rootsPageSize,
                replies: CommentReplyPreviews.rowsPerRoot)
            let page = await mapped(response.data, parentId: nil)
            let previews = await servedReplyPreviews(in: response.data)
            guard entity == target else { return .skipped }
            let hasMore = response.pagination?.hasMore ?? false
            absorb(page, dropping: stale,
                   reach: hasMore ? page.map(\.timestamp).min() ?? .distantFuture : .distantPast)
            rootsNextCursor = response.pagination?.nextCursor
            rootsHasMore = hasMore
            onRootsFetched(response.data)
            let adopted = adopt(previews)
            await store.save(target.rootsCacheKey, CommentSheetRules.persistableComments(roots))
            await persistReplyPreviews(adopted)
            return .network
        } catch {
            // Une lecture annulée n'est pas une panne : elle ne dit rien et ne ferme pas la pagination.
            guard !Task.isCancelled, !(error is CancellationError) else { return .skipped }
            return entity == target ? .failed : .skipped
        }
    }
}
