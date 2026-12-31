import Foundation
import MeeshySDK

/// Règles PURES de la feuille de commentaires (`CommentsSheetView`) : elles ne
/// lisent que leurs entrées. La feuille garde, sous les mêmes noms, des
/// façades statiques qui y délèguent — appelants et témoins inchangés.
enum CommentSheetRules {

    /// Asks the transcription of a comment's voice (#24200) — the one send
    /// site for every comment host. The text and its translated tracks come
    /// back through `comment:media-updated`.
    static func requestVoiceTranscription(postId: String, commentId: String) {
        Task {
            try? await PostService.shared.requestCommentVoiceTranscription(postId: postId, commentId: commentId)
        }
    }

    /// Variante pour les commentaires domaine déjà mappés (`FeedComment`). C'est
    /// celle réellement branchée dans la sheet : elle sème `likedIds` à partir de
    /// `post.comments` (et des réponses chargées) qui portent désormais
    /// `currentUserReactions` (cf. `toFeedPost` / `loadReplies`). Sans ce seeding,
    /// tout commentaire déjà liké s'affichait cœur vide à l'ouverture.
    static func computeLikedIds(from comments: [FeedComment]) -> Set<String> {
        CommentHeartLedger.likedIds(in: comments)
    }

    /// Layers a freshly-fetched comment page over the current in-memory list
    /// WITHOUT discarding local-only rows the fetch's server snapshot
    /// couldn't have known about — an unconfirmed optimistic `tmp_` send, or
    /// a comment reconciled from the `comment:added` socket echo that landed
    /// while the GET was in flight. A plain `liveComments = fetched`
    /// overwrite would silently drop those. `fetched` (server-ordered,
    /// newest first) is the base; any `current` row whose id isn't present
    /// in `fetched` is kept in front — it's newer than the snapshot, matching
    /// where the composer/socket handler insert it (`at: 0`).
    static func mergeFetchedComments(current: [FeedComment], fetched: [FeedComment]) -> [FeedComment] {
        let fetchedIds = Set(fetched.map(\.id))
        let localOnly = current.filter { !fetchedIds.contains($0.id) }
        return localOnly + fetched
    }

    /// `rows` layered over what is shown, in the order of the gateway: newest first, whatever page or cache a row came
    /// from. A row older than `rows` stays after them, the feed's most liked ones included. Only a send still in flight
    /// has no place yet: it leads the list (#26661).
    static func inServedOrder(_ rows: [FeedComment], over shown: [FeedComment]) -> [FeedComment] {
        let merged = mergeFetchedComments(current: shown, fetched: rows)
        let served = persistableComments(merged).enumerated().sorted { left, right in
            left.element.timestamp == right.element.timestamp
                ? left.offset < right.offset
                : left.element.timestamp > right.element.timestamp
        }.map(\.element)
        let servedIds = Set(served.map(\.id))
        return merged.filter { !servedIds.contains($0.id) } + served
    }

    /// Among the `awaited` rows a served page does not carry, those it says nothing about: older than its last row while
    /// the thread goes on, the next pages answer for them. The others sat in what it covers, and are gone.
    static func beyondReach(of page: [FeedComment], hasMore: Bool, awaited: [FeedComment]) -> Set<String> {
        guard hasMore else { return [] }
        let servedIds = Set(page.map(\.id))
        let unserved = awaited.filter { !servedIds.contains($0.id) }
        guard let last = page.last else { return Set(unserved.map(\.id)) }
        return Set(unserved.filter { ($0.timestamp, $0.id) < (last.timestamp, last.id) }.map(\.id))
    }

    /// Ne JAMAIS persister une ligne optimiste non confirmée (id `cmid_`/`tmp_`) :
    /// une fois la ligne réconciliée en mémoire par l'écho socket, le fantôme
    /// resterait en cache pour toujours — `mergeFetchedComments` le garde en
    /// tête à chaque relecture puisque le serveur ne le renverra jamais.
    static func persistableComments(_ comments: [FeedComment]) -> [FeedComment] {
        comments.filter { !$0.id.hasPrefix("cmid_") && !$0.id.hasPrefix("tmp_") }
    }

    /// Une réécriture de cache commentaires : la clé et son contenu déjà filtré.
    struct CacheWrite {
        let key: String
        let comments: [FeedComment]
    }

    /// Clés à réécrire après une mutation de commentaire DÉJÀ appliquée en
    /// mémoire. PURE : `CommentsSheetView` est une `View` à `@State`, donc non
    /// instrumentable — la décision « quelles clés porter, et lesquelles TAIRE »
    /// vit ici pour être testable.
    ///
    /// Deux gardes, reprises telles quelles de `submitCommentEdit` :
    /// - `post-<postId>` n'est écrit QUE si l'appelant fournit `liveComments`.
    ///   Un sink peut tirer AVANT que `.task { loadFullCommentsIfNeeded() }`
    ///   n'ait chargé la page complète : persister le repli `post.comments`
    ///   (les 3 commentaires que le feed embarque) écraserait la page de 20
    ///   déjà écrite sous la même clé par `PostDetailViewModel` / `FeedViewModel`.
    /// - `replies-<parentId>` n'est écrit que pour un fil MONTÉ dans
    ///   `repliesMap`. La clé orpheline `replies-<commentId>` d'un top-level
    ///   supprimé n'est jamais écrite : plus rien ne la relira, son parent
    ///   n'existe plus.
    static func cacheWrites(
        postId: String,
        liveComments: [FeedComment]?,
        repliesMap: [String: [FeedComment]],
        touchedThreadIds: [String]
    ) -> [CacheWrite] {
        let threads = touchedThreadIds.compactMap { parentId -> CacheWrite? in
            guard let replies = repliesMap[parentId] else { return nil }
            return CacheWrite(key: "replies-\(parentId)", comments: persistableComments(replies))
        }
        guard let current = liveComments else { return threads }
        return threads + [CacheWrite(key: "post-\(postId)", comments: persistableComments(current))]
    }
}
