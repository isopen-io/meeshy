import Foundation
import MeeshySDK

/// What the surface knows of the reply threads it only previews (#26655): a
/// collapsed thread shows its first replies, served with the page of roots.
struct CommentReplyPreviews {
    /// A collapsed thread shows its first two replies.
    static let rowsPerRoot = 2

    /// Threads whose rows come from a preview or from the cache, never from a
    /// reading of the thread itself: a newer preview replaces them.
    private(set) var held: Set<String> = []
    /// Threads known to go on after the rows shown: expanding reads the rest.
    private(set) var unfinished: Set<String> = []
    /// Threads whose last page of roots brought the preview shown: nothing left to ask.
    private(set) var served: Set<String> = []

    mutating func hold(_ commentId: String, goesOn: Bool, isServed: Bool) {
        held.insert(commentId)
        if goesOn { unfinished.insert(commentId) } else { unfinished.remove(commentId) }
        if isServed { served.insert(commentId) } else { served.remove(commentId) }
    }

    /// The served preview was left aside: the thread is open, or already read.
    mutating func leftAside(_ commentId: String) {
        served.remove(commentId)
    }

    mutating func wasRead(_ commentId: String) {
        held.remove(commentId)
        unfinished.remove(commentId)
    }
}

/// The beginning of a thread, as its root carried it.
nonisolated struct ServedReplyPreview: Sendable {
    let commentId: String
    let rows: [FeedComment]
    let hasMore: Bool
    let nextCursor: String?
}

extension CommentThreadViewModel {

    /// The first replies of the first five roots that have some: the cached
    /// ones first (a story refetches its own), then one reading per thread the
    /// page of roots did not preview — an older gateway —, side by side.
    /// `onlyUnread`, after a next page: the threads already shown stay as they
    /// are, a story's too — reading them again at every press would ask twice
    /// and cut an open one back to its first page (#26661).
    func preloadReplyPreviews(onlyUnread: Bool = false) async {
        await restoreCachedReplies()
        let unknown = previewedRoots.map(\.id).filter { id in
            entity.isLive && !onlyUnread ? !replyPreviews.served.contains(id) : replies[id] == nil
        }
        await withTaskGroup(of: Void.self) { group in
            for id in unknown {
                group.addTask { await self.loadReplies(commentId: id) }
            }
        }
    }

    /// The cached replies of those roots, without the network. A copy shorter
    /// than what its root announces is only the beginning of the thread.
    func restoreCachedReplies() async {
        guard !entity.isLive else { return }
        for root in previewedRoots where replies[root.id] == nil {
            guard let cached = await cachedReplies(of: root.id), replies[root.id] == nil else { continue }
            replies[root.id] = cached
            replyPreviews.hold(root.id, goesOn: cached.count < root.replies, isServed: false)
            onRepliesLoaded(cached)
        }
    }

    private var previewedRoots: ArraySlice<FeedComment> {
        topLevelRoots.filter { $0.replies > 0 }.prefix(5)
    }

    private func cachedReplies(of commentId: String) async -> [FeedComment]? {
        switch await store.load("replies-\(commentId)") {
        case .fresh(let replies, _), .stale(let replies, _): replies
        case .expired, .empty: nil
        }
    }

    /// The previews a page of roots carries; none from an older gateway. An
    /// EMPTY preview is an answer — no reply this reader may read —, so its
    /// thread is not asked again; a missing one says nothing, and is read.
    func servedReplyPreviews(in roots: [APIPostComment]) async -> [ServedReplyPreview] {
        let langs = preferredLanguages()
        return await Task.detached(priority: .userInitiated) {
            roots.compactMap { root -> ServedReplyPreview? in
                guard let preview = root.repliesPreview else { return nil }
                return ServedReplyPreview(
                    commentId: root.id,
                    rows: preview.items.map { FeedComment(api: $0, preferredLanguages: langs, parentId: root.id) },
                    hasMore: preview.hasMore,
                    nextCursor: preview.nextCursor)
            }
        }.value
    }

    /// Shows the previews of the collapsed threads nobody read (a story takes
    /// them all: its replies are never final), and returns them. The rows held
    /// beyond an unfinished preview stay after it, so the cached end of a
    /// thread is still there offline.
    func adopt(_ previews: [ServedReplyPreview]) -> [ServedReplyPreview] {
        let adopted = previews.filter { mayAdopt($0.commentId) }
        let adoptedIds = Set(adopted.map(\.commentId))
        for preview in previews where !adoptedIds.contains(preview.commentId) {
            replyPreviews.leftAside(preview.commentId)
        }
        guard !adopted.isEmpty else { return [] }
        var threads = replies
        for preview in adopted {
            threads[preview.commentId] = Self.rows(of: preview, over: threads[preview.commentId] ?? [])
            repliesHasMore[preview.commentId] = preview.hasMore
            repliesNextCursor[preview.commentId] = preview.nextCursor
            replyPreviews.hold(preview.commentId, goesOn: preview.hasMore, isServed: true)
        }
        replies = threads
        onRepliesLoaded(adopted.flatMap(\.rows))
        return adopted
    }

    private func mayAdopt(_ commentId: String) -> Bool {
        guard !expandedThreads.contains(commentId), !loadingReplies.contains(commentId) else { return false }
        return entity.isLive || replies[commentId] == nil || replyPreviews.held.contains(commentId)
    }

    private static func rows(of preview: ServedReplyPreview, over held: [FeedComment]) -> [FeedComment] {
        let servedIds = Set(preview.rows.map(\.id))
        let end = preview.rows.map(\.timestamp).max() ?? .distantPast
        let kept = held.filter { row in
            guard !servedIds.contains(row.id) else { return false }
            let isUnsent = CommentSheetRules.persistableComments([row]).isEmpty
            return isUnsent || (preview.hasMore && row.timestamp > end)
        }
        return preview.rows + kept
    }

    /// A whole thread replaces its cached copy; the beginning of one is only
    /// written where nothing longer is kept.
    func persistReplyPreviews(_ previews: [ServedReplyPreview]) async {
        guard !entity.isLive else { return }
        for preview in previews {
            if preview.hasMore, await cachedReplies(of: preview.commentId) != nil { continue }
            await store.save("replies-\(preview.commentId)", preview.rows)
        }
    }
}
