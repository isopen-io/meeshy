package me.meeshy.sdk.model.story

import me.meeshy.sdk.model.StoryItem

/** Ce que le marque-page du lecteur de stories montre (#22636) : MON marque-page et le compte, jamais négatif. */
public data class StoryBookmarkState(
    val isBookmarked: Boolean = false,
    val count: Int = 0,
)

/**
 * **Le marque-page du lecteur de stories** (#22636), le jumeau de celui du fil et des réels. L'état servi
 * (`isBookmarkedByMe`, `bookmarkCount`) fait la base ; l'intention du lecteur se pose par-dessus, et le compte se
 * recalcule TOUJOURS depuis la base — une relecture qui compte déjà mon marque-page ne le compte pas deux fois. L'écho
 * personnel de la passerelle (`post:bookmarked`, absolu) devient la base et efface l'intention qu'il confirme ou dément.
 * Immuable : le lecteur garde la dernière valeur et la remplace.
 */
public data class StoryBookmarks(
    private val intents: Map<String, Boolean> = emptyMap(),
    private val echoes: Map<String, StoryBookmarkState> = emptyMap(),
) {
    /** L'intention posée par le lecteur sur [storyId], `null` sans geste depuis la dernière base. */
    public fun intentFor(storyId: String): Boolean? = intents[storyId]

    public fun stateOf(item: StoryItem): StoryBookmarkState {
        val base = baseOf(item)
        val wanted = intents[item.id] ?: base.isBookmarked
        val delta = when {
            wanted == base.isBookmarked -> 0
            wanted -> 1
            else -> -1
        }
        return StoryBookmarkState(isBookmarked = wanted, count = (base.count + delta).coerceAtLeast(0))
    }

    /** Le geste : l'état montré s'inverse. */
    public fun toggled(item: StoryItem): StoryBookmarks =
        copy(intents = intents + (item.id to !stateOf(item).isBookmarked))

    /** L'écho absolu de la passerelle pour [postId] : il devient la base, l'intention tombe. */
    public fun echoed(postId: String, bookmarked: Boolean, count: Int): StoryBookmarks =
        copy(
            intents = intents - postId,
            echoes = echoes + (postId to StoryBookmarkState(isBookmarked = bookmarked, count = count.coerceAtLeast(0))),
        )

    private fun baseOf(item: StoryItem): StoryBookmarkState =
        echoes[item.id] ?: StoryBookmarkState(
            isBookmarked = item.isBookmarkedByMe == true,
            count = (item.bookmarkCount ?: 0).coerceAtLeast(0),
        )
}
