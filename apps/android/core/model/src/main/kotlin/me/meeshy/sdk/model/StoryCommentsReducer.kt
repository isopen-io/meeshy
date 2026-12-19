package me.meeshy.sdk.model

import me.meeshy.sdk.lang.LanguageResolver.ContentLanguagePreferences

/**
 * Les transitions pures du fil de commentaires d'une story — iso `StoryCommentSession` iOS : pages de racines et de
 * réponses, arrivées par socket (`comment:added/updated/deleted/translation-updated/reaction-*`), réactions optimistes
 * (quatre emojis, #24721) avec anti double-tap par emoji. Chaque fonction rend la MÊME instance quand elle ne change rien.
 */
object StoryCommentsReducer {

    /** Une page de racines : les lignes inconnues s'ajoutent dans l'ordre servi, les connues sont remplacées en place. */
    fun rootsPage(state: StoryCommentsState, page: StoryCommentPage, serverCount: Int? = null): StoryCommentsState {
        val roots = fold(state.roots, page.comments.filter { it.parentId == null })
        return state.copy(
            roots = roots,
            rootCursor = page.nextCursor,
            rootsHasMore = page.hasMore && !page.nextCursor.isNullOrBlank(),
            hasLoaded = true,
            count = serverCount ?: state.count,
        )
    }

    /** Une page de réponses sous [rootId] ; [firstPage] vrai quand c'est le rechargement de tête d'un fil qu'on déplie. */
    fun repliesPage(state: StoryCommentsState, rootId: String, page: StoryCommentPage, firstPage: Boolean): StoryCommentsState =
        state.copy(
            replies = state.replies + (rootId to fold(state.repliesOf(rootId), page.comments)),
            thread = state.thread.pageLoaded(rootId, page.nextCursor, page.hasMore, firstPage),
        )

    fun threadToggled(state: StoryCommentsState, rootId: String): StoryCommentsState =
        state.copy(thread = state.thread.toggled(rootId))

    /** `comment:added` : la racine rejoint la liste, la réponse son fil si celui-ci est ouvert, le compteur parent sinon. */
    fun added(state: StoryCommentsState, comment: StoryComment, serverCount: Int?): StoryCommentsState {
        if (state.contains(comment.id)) return state
        val count = serverCount?.takeIf { it > 0 } ?: (state.count + 1)
        val parentId = comment.parentId ?: return state.copy(roots = state.roots + comment, count = count)
        val parentVisible = parentId in state.thread.expanded || parentId in state.thread.loaded
        return state.copy(
            roots = state.roots.map { if (it.id == parentId) it.copy(replyCount = it.replyCount + 1) else it },
            replies = if (parentVisible) state.replies + (parentId to (state.repliesOf(parentId) + comment)) else state.replies,
            count = count,
        )
    }

    /** `comment:updated` : la ligne est remplacée en place, les réactions du lecteur conservées. */
    fun replaced(state: StoryCommentsState, comment: StoryComment): StoryCommentsState {
        if (!state.contains(comment.id)) return state
        fun swap(old: StoryComment) = comment.copy(
            myReactions = old.myReactions,
            reactions = comment.reactions.ifEmpty { old.reactions },
            replyCount = maxOf(comment.replyCount, old.replyCount),
        )
        return state.copy(
            roots = state.roots.map { if (it.id == comment.id) swap(it) else it },
            replies = state.replies.mapValues { (_, rows) -> rows.map { if (it.id == comment.id) swap(it) else it } },
        )
    }

    /** `comment:deleted` : retrait en place d'une racine (son fil part avec elle) ou d'une réponse (le parent est décrémenté). */
    fun removed(state: StoryCommentsState, id: String): StoryCommentsState {
        state.roots.firstOrNull { it.id == id }?.let { root ->
            return state.copy(
                roots = state.roots.filterNot { it.id == id },
                replies = state.replies - id,
                thread = state.thread.purged(id),
                count = (state.count - 1 - root.replyCount).coerceAtLeast(0),
                reactionsInFlight = state.reactionsInFlight.filterNot { it.commentId == id }.toSet(),
            )
        }
        val parentId = state.parentOf(id) ?: return state
        return state.copy(
            roots = state.roots.map { if (it.id == parentId) it.copy(replyCount = (it.replyCount - 1).coerceAtLeast(0)) else it },
            replies = state.replies + (parentId to state.repliesOf(parentId).filterNot { it.id == id }),
            count = (state.count - 1).coerceAtLeast(0),
            reactionsInFlight = state.reactionsInFlight.filterNot { it.commentId == id }.toSet(),
        )
    }

    /** `comment:translation-updated` : la traduction rejoint la ligne et le texte se re-résout par le Prisme du lecteur. */
    fun translated(
        state: StoryCommentsState,
        commentId: String,
        language: String,
        entry: ApiPostTranslationEntry,
        prefs: ContentLanguagePreferences,
    ): StoryCommentsState {
        if (entry.text.isBlank() || !state.contains(commentId)) return state
        fun merge(row: StoryComment) =
            row.copy(translations = row.translations.orEmpty() + (language to entry)).resolved(prefs)
        return state.copy(
            roots = state.roots.map { if (it.id == commentId) merge(it) else it },
            replies = state.replies.mapValues { (_, rows) -> rows.map { if (it.id == commentId) merge(it) else it } },
        )
    }

    /** La réaction [emoji] du lecteur, appliquée tout de suite ; `null` quand ce même emoji est déjà en vol sur ce commentaire. */
    fun beginReaction(state: StoryCommentsState, id: String, emoji: String): StoryCommentsState? {
        val mark = StoryCommentReactionMark(id, emoji)
        if (mark in state.reactionsInFlight || !state.contains(id)) return null
        return state.mapRow(id) { it.flippingReaction(emoji) }.copy(reactionsInFlight = state.reactionsInFlight + mark)
    }

    fun settleReaction(state: StoryCommentsState, id: String, emoji: String): StoryCommentsState {
        val mark = StoryCommentReactionMark(id, emoji)
        return if (mark in state.reactionsInFlight) state.copy(reactionsInFlight = state.reactionsInFlight - mark) else state
    }

    fun rollbackReaction(state: StoryCommentsState, id: String, emoji: String): StoryCommentsState {
        val mark = StoryCommentReactionMark(id, emoji)
        if (mark !in state.reactionsInFlight) return state
        return state.mapRow(id) { it.flippingReaction(emoji) }.copy(reactionsInFlight = state.reactionsInFlight - mark)
    }

    /**
     * `comment:reaction-added/removed` : l'agrégat absolu du serveur fait foi pour le compte de [emoji] ; la réaction du
     * lecteur ne bouge que si c'est lui qui réagit ([actorId] == [myId]).
     */
    fun reaction(
        state: StoryCommentsState,
        commentId: String,
        emoji: String,
        absoluteCount: Int,
        actorId: String,
        myId: String?,
        added: Boolean,
    ): StoryCommentsState {
        if (emoji.isBlank() || !state.contains(commentId)) return state
        val mineChange = added.takeIf { myId != null && actorId == myId }
        return state.mapRow(commentId) { it.applyingReaction(emoji, absoluteCount, mineChange) }
    }

    private fun StoryCommentsState.mapRow(id: String, transform: (StoryComment) -> StoryComment): StoryCommentsState = copy(
        roots = roots.map { if (it.id == id) transform(it) else it },
        replies = replies.mapValues { (_, rows) -> rows.map { if (it.id == id) transform(it) else it } },
    )

    private fun fold(existing: List<StoryComment>, incoming: List<StoryComment>): List<StoryComment> {
        val fresh = incoming.associateBy { it.id }
        val known = existing.mapTo(HashSet()) { it.id }
        val replaced = existing.map { fresh[it.id]?.let { row -> row.copy(myReactions = row.myReactions + it.myReactions) } ?: it }
        return replaced + incoming.filter { it.id !in known }
    }
}
