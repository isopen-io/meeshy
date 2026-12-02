package me.meeshy.ui.component.contentcard

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import me.meeshy.sdk.model.contentcard.ContentCard

/**
 * **Le j'aime et le favori de la carte, tels que le lecteur les voit** (#21165, planche
 * `docs/product/planche-carte-publication-en-conversation.html` § 7.4 ; iOS `ContentLinkCardEngagement`) : mon état et
 * les deux chiffres en UN couple — jamais un liseré allumé au-dessus d'un chiffre inchangé. Une unité dans le sens du
 * geste, jamais sous zéro (la loi du fil).
 */
@Immutable
public data class ContentLinkCardEngagement(
    val isLiked: Boolean,
    val likes: Int,
    val isBookmarked: Boolean,
    val bookmarks: Int,
) {
    public fun togglingLike(): ContentLinkCardEngagement = copy(isLiked = !isLiked, likes = stepped(likes, isLiked))

    public fun togglingBookmark(): ContentLinkCardEngagement = copy(isBookmarked = !isBookmarked, bookmarks = stepped(bookmarks, isBookmarked))

    /** Le j'aime de [snapshot], le favori d'aujourd'hui : un refus du j'aime ne défait pas un favori posé depuis. */
    public fun restoringLike(snapshot: ContentLinkCardEngagement): ContentLinkCardEngagement = copy(isLiked = snapshot.isLiked, likes = snapshot.likes)

    public fun restoringBookmark(snapshot: ContentLinkCardEngagement): ContentLinkCardEngagement =
        copy(isBookmarked = snapshot.isBookmarked, bookmarks = snapshot.bookmarks)

    public companion object {
        public fun of(card: ContentCard): ContentLinkCardEngagement = ContentLinkCardEngagement(
            isLiked = card.stats.isLikedByMe,
            likes = card.stats.likes,
            isBookmarked = card.stats.isBookmarkedByMe,
            bookmarks = card.stats.bookmarks,
        )

        private fun stepped(count: Int, wasOn: Boolean): Int = (count + if (wasOn) -1 else 1).coerceAtLeast(0)
    }
}

/**
 * Ce que les gestes du lecteur ont posé, par post : l'état [served] que la carte montrait au premier geste, et l'état
 * [shown] voulu depuis. Une carte dont le serveur sert encore [served] montre [shown] ; une réponse plus récente fait foi.
 */
@Immutable
public class ContentLinkCardGestureMemory internal constructor(private val entries: Map<String, Entry>) {
    internal data class Entry(val served: ContentLinkCardEngagement, val shown: ContentLinkCardEngagement)

    public fun shown(card: ContentCard): ContentLinkCardEngagement {
        val served = ContentLinkCardEngagement.of(card)
        return entries[key(card.postId)]?.takeIf { it.served == served }?.shown ?: served
    }

    internal fun entry(postId: String): Entry? = entries[key(postId)]

    internal fun with(postId: String, entry: Entry, capacity: Int): ContentLinkCardGestureMemory {
        val kept = (entries - key(postId)).entries.toList().takeLast(capacity - 1).associate { it.key to it.value }
        return ContentLinkCardGestureMemory(kept + (key(postId) to entry))
    }

    public companion object {
        public val Empty: ContentLinkCardGestureMemory = ContentLinkCardGestureMemory(emptyMap())

        internal fun key(postId: String): String = postId.lowercase()
    }
}

/**
 * **La mémoire unique des gestes de carte** : toutes les cartes du même post lisent le même état jusqu'à la réponse du
 * serveur ; l'envoi (file durable, refus définitif) appartient à l'hôte des cartes.
 */
public class ContentLinkCardGestures(private val capacity: Int = DEFAULT_CAPACITY) {
    private val state = MutableStateFlow(ContentLinkCardGestureMemory.Empty)

    public val memory: StateFlow<ContentLinkCardGestureMemory> = state.asStateFlow()

    /** Bascule mon j'aime sur [card] et rend l'état VOULU, à envoyer. */
    public fun toggleLike(card: ContentCard): ContentLinkCardEngagement = record(card) { it.togglingLike() }

    public fun toggleBookmark(card: ContentCard): ContentLinkCardEngagement = record(card) { it.togglingBookmark() }

    /** Le serveur a refusé pour de bon : le j'aime revient à l'état servi. `false` quand aucune carte n'a touché ce post. */
    public fun refuseLike(postId: String): Boolean = refuse(postId) { entry -> entry.shown.restoringLike(entry.served) }

    public fun refuseBookmark(postId: String): Boolean = refuse(postId) { entry -> entry.shown.restoringBookmark(entry.served) }

    public fun clear() {
        state.value = ContentLinkCardGestureMemory.Empty
    }

    private fun record(card: ContentCard, change: (ContentLinkCardEngagement) -> ContentLinkCardEngagement): ContentLinkCardEngagement {
        var next = ContentLinkCardEngagement.of(card)
        state.update { memory ->
            val served = ContentLinkCardEngagement.of(card)
            next = change(memory.shown(card))
            memory.with(card.postId, ContentLinkCardGestureMemory.Entry(served = served, shown = next), capacity)
        }
        return next
    }

    private fun refuse(postId: String, restore: (ContentLinkCardGestureMemory.Entry) -> ContentLinkCardEngagement): Boolean {
        var known = false
        state.update { memory ->
            val entry = memory.entry(postId) ?: return@update memory.also { known = false }
            known = true
            memory.with(postId, entry.copy(shown = restore(entry)), capacity)
        }
        return known
    }

    private companion object {
        const val DEFAULT_CAPACITY = 64
    }
}
