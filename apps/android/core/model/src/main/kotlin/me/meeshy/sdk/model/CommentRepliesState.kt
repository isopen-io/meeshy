package me.meeshy.sdk.model


/**
 * Immutable SSOT for the 1-level reply threads under a post's top-level comments.
 *
 * Keyed by the parent comment id: which threads the viewer has [expandedIds] open, the
 * [loadingIds] currently fetching, the [loadedIds] fetched at least once (so a
 * collapse-then-re-expand never refetches), and the [repliesByParent] rows themselves.
 * Every transition is pure — the ViewModel owns *when* to call `getCommentReplies`, this
 * owns *what the reply state becomes*. Mirror of iOS `PostDetailViewModel` thread
 * management (`expandedThreads` / `repliesMap` / `loadingReplies`), collapsing the thread
 * on a load failure exactly as iOS does.
 *
 * Un fil porte soit un APERÇU ([previewedIds] : les premières réponses venues avec la page de commentaires, #26655), soit
 * sa première page entière ([loadedIds]) : l'aperçu n'est jamais pris pour le fil, le déplier lit la suite. [ends] garde
 * la fin de page telle que servie, d'où « Voir plus » reprend. Un fil court est entier par son seul aperçu
 * ([wholePreviewIds]) : le déplier ne demande rien, et un aperçu plus récent le remplace encore.
 */
data class CommentRepliesState(
    val expandedIds: Set<String> = emptySet(),
    val loadingIds: Set<String> = emptySet(),
    val loadedIds: Set<String> = emptySet(),
    val repliesByParent: Map<String, List<ApiPostComment>> = emptyMap(),
    val pendingReplyIds: Set<String> = emptySet(),
    val previewedIds: Set<String> = emptySet(),
    val ends: Map<String, CommentPageEnd> = emptyMap(),
    val wholePreviewIds: Set<String> = emptySet(),
) {
    fun isExpanded(id: String): Boolean = id in expandedIds

    fun isLoading(id: String): Boolean = id in loadingIds

    fun isLoaded(id: String): Boolean = id in loadedIds

    /** Des réponses sont là, mais ce ne sont que les premières : le fil n'a pas encore été lu. */
    fun isPreviewed(id: String): Boolean = id in previewedIds

    /** Il reste des réponses à lire et le curseur servi pour les demander. */
    fun hasMoreReplies(id: String): Boolean = ends[id]?.canContinue == true

    /** Le curseur de la prochaine lecture du fil [id] ; `null` = sa première page. */
    fun nextCursor(id: String): String? = ends[id]?.takeIf { it.canContinue }?.nextCursor

    /** True while a just-sent reply [id] awaits server confirmation. */
    fun isPendingReply(id: String): Boolean = id in pendingReplyIds

    fun repliesFor(id: String): List<ApiPostComment> = repliesByParent[id] ?: emptyList()

    /** Mes réponses encore en vol sous [id] : la passerelle ne les compte pas. */
    fun pendingRepliesUnder(id: String): Int = repliesFor(id).count { it.id in pendingReplyIds }

    /**
     * Profondeur de [id] dans le fil : 0 pour un commentaire de premier niveau (ou inconnu), +1 par
     * parent traversé dans [repliesByParent]. Le garde de cycle borne la remontée.
     */
    fun depthOf(id: String, topLevelIds: Set<String>): Int {
        var current = id
        var depth = 0
        val seen = HashSet<String>()
        while (current !in topLevelIds && seen.add(current)) {
            val parent = repliesByParent.entries.firstOrNull { (_, rows) -> rows.any { it.id == current } }?.key
                ?: break
            current = parent
            depth++
        }
        return depth
    }

    /** Open the thread [id]; inert if already open. */
    fun expanded(id: String): CommentRepliesState =
        if (id in expandedIds) this else copy(expandedIds = expandedIds + id)

    /** Close the thread [id]; inert if not open. */
    fun collapsed(id: String): CommentRepliesState =
        if (id in expandedIds) copy(expandedIds = expandedIds - id) else this

    /**
     * Begin loading the replies for [id]. Returns `null` when a load is already in flight
     * *or* the thread was already loaded once — signalling the ViewModel to skip the fetch.
     */
    fun beginLoad(id: String): CommentRepliesState? {
        if (id in loadingIds || id in loadedIds) return null
        return copy(loadingIds = loadingIds + id)
    }

    /**
     * Mark every fresh id in [ids] as loading in a single immutable step — the batch primitive
     * behind auto-preloading reply previews. Ids already loading or already loaded are dropped
     * (never refetched); an empty batch is inert. Unlike [beginLoad] this never expands a thread:
     * a preview is *loaded but collapsed*.
     */
    fun beginLoadAll(ids: Collection<String>): CommentRepliesState {
        val fresh = ids.filterNot { it in loadingIds || it in loadedIds }
        if (fresh.isEmpty()) return this
        return copy(loadingIds = loadingIds + fresh)
    }

    /**
     * From the ordered [candidateIds] (the first top-level comments known to have replies), the
     * parent ids to auto-preload: the first [limit], minus any already loaded or in flight. A
     * non-positive [limit] or no fresh candidate ⇒ empty, so the caller skips the preload fetch.
     * Bounding to the first [limit] mirrors iOS `preloadReplyPreviews` (`prefix(5)`), so preview
     * loading stays predictable rather than fanning out across an unbounded comment list.
     */
    fun previewTargets(candidateIds: List<String>, limit: Int): List<String> {
        if (limit <= 0) return emptyList()
        return candidateIds.take(limit).filterNot { it in loadedIds || it in loadingIds || it in previewedIds }
    }

    /**
     * Pose les aperçus que [roots] portent (`repliesPreview`). Un aperçu qui contient TOUT le fil vaut le fil : le déplier
     * ne demande rien. Un fil déjà LU ou en cours de lecture n'est pas touché ; celui que seul un aperçu a dit prend le plus
     * récent (la tête relue après une coupure). [resumable] faux (aperçu relu du disque) : l'aperçu s'affiche, mais déplier
     * relit le fil depuis sa première page, les réponses ayant pu changer entre-temps.
     *
     * Un aperçu VIDE n'est pas un aperçu absent : la passerelle dit qu'aucune de ces réponses ne se lit (auteurs bloqués),
     * il n'y a rien à redemander. Une racine qui ne compte plus AUCUNE réponse n'en porte pas : l'aperçu tenu se vide.
     */
    fun previewed(roots: List<ApiPostComment>, resumable: Boolean = true): CommentRepliesState {
        val served = roots.mapNotNull { root -> (root.repliesPreview ?: emptied(root))?.let { root.id to it } }
            .filterNot { (id, _) -> wasRead(id) || id in loadingIds }
        if (served.isEmpty()) return this
        val ids = served.mapTo(HashSet()) { it.first }
        val whole = served.filter { (_, preview) -> resumable && !preview.hasMore }.mapTo(HashSet()) { it.first }
        return copy(
            loadedIds = loadedIds - ids + whole,
            wholePreviewIds = wholePreviewIds - ids + whole,
            previewedIds = previewedIds + ids - whole,
            repliesByParent = repliesByParent + served.associate { (id, preview) -> id to underPreview(id, preview) },
            ends = ends + served.associate { (id, preview) ->
                id to if (resumable) CommentPageEnd(preview.nextCursor, preview.hasMore) else CommentPageEnd.LAST
            },
        )
    }

    private fun wasRead(id: String): Boolean = id in loadedIds && id !in wholePreviewIds

    private fun emptied(root: ApiPostComment): ApiCommentRepliesPreview? =
        if (root.countsNoReply && (root.id in previewedIds || root.id in wholePreviewIds)) ApiCommentRepliesPreview() else null

    /**
     * L'aperçu, mes réponses en vol devant ; s'il s'arrête avant la fin du fil, les réponses reçues au-delà de sa dernière
     * ligne restent derrière : il ne dit rien d'elles, alors qu'une ligne plus ancienne qu'il ne porte plus a été supprimée.
     */
    private fun underPreview(id: String, preview: ApiCommentRepliesPreview): List<ApiPostComment> {
        val page = merged(id, preview.items, continues = false)
        val end = isoToEpochMillisOrNull(preview.items.lastOrNull()?.createdAt)
        if (!preview.hasMore || end == null) return page
        val placed = page.mapTo(HashSet()) { it.id }
        return page + repliesFor(id).filter { it.id !in placed && (isoToEpochMillisOrNull(it.createdAt) ?: end) >= end }
    }

    /** « Voir plus de réponses » : `null` quand une lecture est en vol ou qu'il n'y a pas de suite servie. */
    fun beginLoadMore(id: String): CommentRepliesState? =
        if (id in loadingIds || !hasMoreReplies(id)) null else copy(loadingIds = loadingIds + id)

    /**
     * Range une page de réponses du fil [id] et sa fin telle que servie. [continues] = la page suit un curseur : elle
     * s'ajoute, sans doublon, à ce qui est déjà là ; sinon elle remplace l'aperçu, les réponses en vol restant devant.
     */
    fun loaded(
        id: String,
        replies: List<ApiPostComment>,
        end: CommentPageEnd = CommentPageEnd.LAST,
        continues: Boolean = false,
    ): CommentRepliesState =
        copy(
            loadingIds = loadingIds - id,
            loadedIds = loadedIds + id,
            wholePreviewIds = wholePreviewIds - id,
            previewedIds = previewedIds - id,
            repliesByParent = repliesByParent + (id to merged(id, replies, continues)),
            ends = ends + (id to end),
        )

    private fun merged(id: String, page: List<ApiPostComment>, continues: Boolean): List<ApiPostComment> {
        val held = repliesFor(id)
        val pageIds = page.mapTo(HashSet()) { it.id }
        if (!continues) return held.filter { it.id in pendingReplyIds && it.id !in pageIds } + page
        val heldIds = held.mapTo(HashSet()) { it.id }
        return held + page.filter { it.id !in heldIds }
    }

    /** Roll back a failed load for [id] — clear the loading mark; the thread collapses unless its first page is already here. */
    fun failed(id: String): CommentRepliesState =
        copy(loadingIds = loadingIds - id, expandedIds = if (id in loadedIds) expandedIds else expandedIds - id)

    /**
     * Optimistically prepend a just-sent [reply] under [parentId] and open the thread so the
     * viewer sees it instantly (Instant-App). Deliberately does *not* mark the thread loaded —
     * a later collapse-then-re-expand can still fetch the parent's existing server replies.
     */
    fun optimisticReply(parentId: String, reply: ApiPostComment): CommentRepliesState =
        copy(
            expandedIds = expandedIds + parentId,
            repliesByParent = repliesByParent + (parentId to (listOf(reply) + repliesFor(parentId))),
            pendingReplyIds = pendingReplyIds + reply.id,
        )

    /** Swap the optimistic [tempId] reply under [parentId] for the server row; inert if not pending. */
    fun confirmedReply(parentId: String, tempId: String, confirmed: ApiPostComment): CommentRepliesState {
        if (tempId !in pendingReplyIds) return this
        val current = repliesFor(parentId)
        val echoed = current.any { it.id == confirmed.id }
        return copy(
            repliesByParent = repliesByParent + (
                parentId to if (echoed) current.filterNot { it.id == tempId } else current.map { if (it.id == tempId) confirmed else it }
            ),
            pendingReplyIds = pendingReplyIds - tempId,
        )
    }

    /** Roll back a failed optimistic [tempId] reply under [parentId] — drop the row; inert if not pending. */
    fun failedReply(parentId: String, tempId: String): CommentRepliesState {
        if (tempId !in pendingReplyIds) return this
        return copy(
            repliesByParent = repliesByParent + (parentId to repliesFor(parentId).filterNot { it.id == tempId }),
            pendingReplyIds = pendingReplyIds - tempId,
        )
    }

    /**
     * A live `comment:added` [reply] from another user under [parentId] (the post-detail realtime
     * room): prepend it deduped by id — but only when the thread is already *visible* (expanded or
     * loaded), so a live reply never conjures a phantom partial thread for an unopened comment. An
     * unopened thread reflects the reply solely through the parent's bumped reply-count, and the
     * full set is fetched when the viewer expands it. Inert (same instance) when the thread is not
     * visible or the reply id is already present. Mirror of iOS inserting into `repliesMap` only
     * when `expandedThreads.contains(parentId)`; not marked pending (it is a confirmed server row).
     */
    fun receivedReply(parentId: String, reply: ApiPostComment): CommentRepliesState {
        if (parentId !in expandedIds && parentId !in loadedIds && parentId !in previewedIds) return this
        val existing = repliesFor(parentId)
        if (existing.any { it.id == reply.id }) return this
        return copy(repliesByParent = repliesByParent + (parentId to (listOf(reply) + existing)))
    }

    /**
     * Apply a freshly-merged on-demand translation to a reply [commentId] wherever it lives:
     * replace only its [ApiPostComment.translations] (every other field left untouched) so the
     * reply re-renders in the newly-available language. Inert (same instance) when no loaded
     * thread holds [commentId] (it may be a top-level comment, handled by
     * [CommentThreadState.retranslated], or on an unloaded thread page).
     */
    fun retranslated(
        commentId: String,
        translations: Map<String, ApiPostTranslationEntry>?,
    ): CommentRepliesState {
        val parent = parentOfReply(commentId) ?: return this
        return copy(
            repliesByParent = repliesByParent +
                (parent to repliesFor(parent).map {
                    if (it.id == commentId) it.copy(translations = translations) else it
                }),
        )
    }

    /**
     * Replace a reply edited elsewhere (a live `comment:updated`) wherever it lives: swap the
     * whole row for the server-authoritative [reply] in place, preserving its position in its
     * parent thread. Adopts every field (content/effects/translations/counts) because the payload
     * carries the COMPLETE new comment — the reply counterpart of [CommentThreadState.replaced] and
     * mirror of iOS `applyCommentEdit` replacing the row in `repliesMap`. Inert (same instance)
     * when no loaded thread holds [reply]'s id (it may be a top-level comment, or on an unloaded
     * thread page).
     */
    fun replacedReply(reply: ApiPostComment): CommentRepliesState {
        val parent = parentOfReply(reply.id) ?: return this
        return copy(
            repliesByParent = repliesByParent +
                (parent to repliesFor(parent).map { if (it.id == reply.id) reply else it }),
        )
    }

    /** The parent id whose loaded thread contains [replyId], or `null` if no thread holds it. */
    fun parentOfReply(replyId: String): String? =
        repliesByParent.entries.firstOrNull { (_, rows) -> rows.any { it.id == replyId } }?.key

    /**
     * Remove a reply [replyId] deleted elsewhere (a live `comment:deleted`) from whichever thread
     * holds it, dropping any pending mark it carried. Inert (same instance) when no loaded thread
     * contains it. The caller decrements the parent's reply-count via
     * [CommentThreadState.bumpReplyCount] (parent resolved through [parentOfReply]). Mirror of iOS
     * `PostDetailViewModel` scanning `repliesMap` to remove a deleted reply on `comment:deleted`.
     */
    fun removedReply(replyId: String): CommentRepliesState {
        val parent = parentOfReply(replyId) ?: return this
        return copy(
            repliesByParent = repliesByParent + (parent to repliesFor(parent).filterNot { it.id == replyId }),
            pendingReplyIds = pendingReplyIds - replyId,
        )
    }

    /**
     * Purge a top-level comment's entire reply thread — used when the parent comment itself is
     * deleted (live `comment:deleted`). Clears its expanded/loading/loaded marks, its rows, and any
     * pending reply ids beneath it, so no orphan reply rows linger. Inert (same instance) when
     * [parentId] carries no thread state. Mirror of iOS clearing `repliesMap[id]` and
     * `expandedThreads` when the top-level comment is removed.
     */
    fun removedThread(parentId: String): CommentRepliesState {
        if (parentId !in expandedIds && parentId !in loadingIds &&
            parentId !in loadedIds && parentId !in repliesByParent
        ) {
            return this
        }
        val purgedReplyIds = repliesFor(parentId).mapTo(HashSet()) { it.id }
        return copy(
            expandedIds = expandedIds - parentId,
            loadingIds = loadingIds - parentId,
            loadedIds = loadedIds - parentId,
            repliesByParent = repliesByParent - parentId,
            pendingReplyIds = pendingReplyIds - purgedReplyIds,
            previewedIds = previewedIds - parentId,
            wholePreviewIds = wholePreviewIds - parentId,
            ends = ends - parentId,
        )
    }
}
