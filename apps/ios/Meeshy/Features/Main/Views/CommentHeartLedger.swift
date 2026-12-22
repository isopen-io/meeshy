import Foundation
import MeeshySDK
import MeeshyUI

/// **The four reactions a comment row offers** (#24713), in the order the row
/// draws them. The heart stays first: it is the "like" every older client and
/// the REST fallback know.
nonisolated enum CommentQuickReactions {
    static let all: [String] = [MeeshyQuickReactions.heart, "\u{1F923}", "\u{1F44D}", "\u{1F610}"]

    /// No longer offered, still shown while someone has it on the comment
    /// (#25961): 😐 took the place of 👎, and a posted 👎 is never converted.
    static let retired: [String] = ["\u{1F44E}"]
}

/// One reaction of a comment row as it must be drawn: its count with my
/// optimistic offset, whether it is mine, and whether a tap is in flight.
nonisolated struct CommentReactionTally: Equatable, Sendable {
    struct Entry: Equatable, Identifiable, Sendable {
        let emoji: String
        let count: Int
        let isMine: Bool
        let isInFlight: Bool
        var id: String { emoji }
    }

    let entries: [Entry]

    static let empty = CommentReactionTally(entries: CommentQuickReactions.all.map {
        Entry(emoji: $0, count: 0, isMine: false, isInFlight: false)
    })
}

nonisolated extension FeedComment {
    /// The served count of one emoji. Without a served summary (older server,
    /// older cache blob) only the total is known, and it reads as hearts — what
    /// the row showed before the summary existed.
    func reactionCount(of emoji: String) -> Int {
        guard let reactionSummary else { return emoji == MeeshyQuickReactions.heart ? likes : 0 }
        return reactionSummary[emoji] ?? 0
    }

    /// Takes the absolute count of one emoji from a server aggregate; `likes`
    /// stays the total of every emoji.
    mutating func setReactionCount(_ count: Int, of emoji: String) {
        var summary = reactionSummary ?? (likes > 0 ? [MeeshyQuickReactions.heart: likes] : [:])
        summary[emoji] = count > 0 ? count : nil
        reactionSummary = summary
        likes = summary.values.reduce(0, +)
    }
}

/// The reactions of a comment thread, owned by whoever shows the thread: which
/// emojis I put on which comments, the optimistic offset laid over the server
/// count, and the taps still in flight. A displayed count is `served + delta`;
/// a socket aggregate is authoritative and clears the delta. Every method
/// defaults to the heart — the reaction a comment had before it had four.
nonisolated struct CommentHeartLedger: Equatable, Sendable {
    struct Mark: Hashable, Sendable {
        let commentId: String
        let emoji: String
    }

    private(set) var mine: Set<Mark> = []
    private(set) var delta: [Mark: Int] = [:]
    private(set) var inFlight: Set<Mark> = []

    var likedIds: Set<String> {
        Set(mine.filter { $0.emoji == MeeshyQuickReactions.heart }.map(\.commentId))
    }

    func isLiked(_ commentId: String, emoji: String = MeeshyQuickReactions.heart) -> Bool {
        mine.contains(Mark(commentId: commentId, emoji: emoji))
    }

    func isInFlight(_ commentId: String, emoji: String = MeeshyQuickReactions.heart) -> Bool {
        inFlight.contains(Mark(commentId: commentId, emoji: emoji))
    }

    func displayedLikes(of comment: FeedComment) -> Int {
        displayedCount(of: comment, emoji: MeeshyQuickReactions.heart)
    }

    func displayedCount(of comment: FeedComment, emoji: String) -> Int {
        max(0, comment.reactionCount(of: emoji) + (delta[Mark(commentId: comment.id, emoji: emoji)] ?? 0))
    }

    /// What the row of `comment` draws: the four quick reactions, in order,
    /// then a retired one that is still posted.
    func tally(of comment: FeedComment) -> CommentReactionTally {
        let stillPosted = CommentQuickReactions.retired
            .map { entry($0, of: comment) }
            .filter { $0.count > 0 || $0.isMine }
        return CommentReactionTally(entries: CommentQuickReactions.all.map { entry($0, of: comment) } + stillPosted)
    }

    private func entry(_ emoji: String, of comment: FeedComment) -> CommentReactionTally.Entry {
        CommentReactionTally.Entry(
            emoji: emoji, count: displayedCount(of: comment, emoji: emoji),
            isMine: isLiked(comment.id, emoji: emoji), isInFlight: isInFlight(comment.id, emoji: emoji))
    }

    /// Flips the reaction optimistically and locks it until `settle`. Returns
    /// the state before the tap, or `nil` when a tap on it is still in flight.
    mutating func begin(_ commentId: String, emoji: String = MeeshyQuickReactions.heart) -> Bool? {
        let mark = Mark(commentId: commentId, emoji: emoji)
        guard !inFlight.contains(mark) else { return nil }
        inFlight.insert(mark)
        let wasMine = mine.contains(mark)
        flip(mark, toMine: !wasMine)
        return wasMine
    }

    /// Unlocks the reaction; an undelivered tap is rolled back.
    mutating func settle(_ commentId: String, emoji: String = MeeshyQuickReactions.heart,
                         wasLiked: Bool, delivered: Bool) {
        let mark = Mark(commentId: commentId, emoji: emoji)
        inFlight.remove(mark)
        guard !delivered else { return }
        flip(mark, toMine: wasLiked)
    }

    /// Additive seeding from the server state of rows that just arrived —
    /// never undoes a reaction already toggled here.
    mutating func seed(from comments: [FeedComment]) {
        mine.formUnion(comments.flatMap { comment in
            (comment.currentUserReactions ?? []).map { Mark(commentId: comment.id, emoji: $0) }
        })
    }

    mutating func markLiked(_ commentIds: Set<String>) {
        mine.formUnion(commentIds.map { Mark(commentId: $0, emoji: MeeshyQuickReactions.heart) })
    }

    /// The direction a heart event carries, read from the wire `action`
    /// (`"add"` / `"remove"`). `nil` for anything else: an unknown direction
    /// must not move my heart in either sense — the only producer of these
    /// events is our own gateway, so this is a fail-safe, not a code path.
    enum HeartChange: Sendable, Equatable {
        case added
        case removed

        init?(wireAction: String) {
            switch wireAction {
            case "add": self = .added
            case "remove": self = .removed
            default: return nil
            }
        }
    }

    /// Applies the absolute aggregate of a heart event and returns the count
    /// the row must show.
    ///
    /// **« My heart » is derived from the ACTOR and the direction, never from a
    /// reactor list** (#20410). It used to read `aggregation.userIds`, which
    /// made the heart of a comment depend on a roster the payload is about to
    /// stop carrying — and that roster is already filtered per reader on the
    /// ack paths, so a blocked pair could silently flip a heart. The only
    /// reader whose membership in the roster CHANGES is the actor, and
    /// `(actorUserId, change)` determines it entirely; for anybody else, their
    /// own heart is untouched by the event. Never `hasCurrentUser` either — the
    /// gateway computes it for the event's ACTOR, so it is false for every
    /// other recipient of a broadcast.
    ///
    /// **Two things this gives up, both on purpose.** A stale local heart is no
    /// longer corrected by a third party's event — it comes back with the REST
    /// read, which is nominative and filtered. And a third party's aggregate
    /// that lands while my own tap is still IN FLIGHT keeps my optimistic
    /// offset, which over-counts by one in the narrow race where the server has
    /// already committed my tap but my own echo has not arrived yet; my own
    /// echo clears it, and it is exactly the window during which the optimistic
    /// offset is legitimate.
    mutating func reconcile(commentId: String, emoji: String = MeeshyQuickReactions.heart, count: Int,
                            change: HeartChange?, actorUserId: String, myUserId: String?) -> Int {
        let mark = Mark(commentId: commentId, emoji: emoji)
        /* Sans session, il n'y a aucun « moi » à reconnaître — donc aucun geste
           optimiste à préserver : le compte du serveur fait autorité, seul. */
        guard let myUserId else {
            delta[mark] = nil
            return count
        }
        guard actorUserId == myUserId, let change else {
            /* A third party's aggregate (or a direction we cannot read). The
               server count already carries my COMMITTED state; only a tap of
               mine still in flight is missing from it, so its offset stays. */
            if !inFlight.contains(mark) { delta[mark] = nil }
            return count
        }
        /* My own action, echoed by the server: its count is authoritative for
           me, so the optimistic offset has nothing left to correct. */
        delta[mark] = nil
        switch change {
        case .added: mine.insert(mark)
        case .removed: mine.remove(mark)
        }
        return count
    }

    mutating func reset() { self = CommentHeartLedger() }

    static func likedIds(in comments: [FeedComment]) -> Set<String> {
        Set(comments.filter { $0.currentUserReactions?.contains(MeeshyQuickReactions.heart) == true }.map(\.id))
    }

    private mutating func flip(_ mark: Mark, toMine isMine: Bool) {
        if isMine {
            mine.insert(mark)
        } else {
            mine.remove(mark)
        }
        delta[mark, default: 0] += isMine ? 1 : -1
    }
}
