package me.meeshy.app.stories

import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.story.StoryServedEngagement

/**
 * **Les réactions du lecteur de stories, par slide** : l'état local d'une slide (geste optimiste, écho temps réel)
 * prime ; à défaut, l'état SERVI — son compte, et MES réactions telles que la passerelle les sert
 * (`currentUserReactions`, lues par [servedMine]).
 */
internal class StoryReactionBook(private val servedMine: (String) -> List<String>?) {
    private val states = mutableMapOf<String, StoryReactionState>()

    operator fun get(slideId: String): StoryReactionState? = states[slideId]

    operator fun set(slideId: String, state: StoryReactionState) {
        states[slideId] = state
    }

    fun forget(slideId: String) {
        states.remove(slideId)
    }

    fun stateFor(slide: StorySlideView): StoryReactionState = states[slide.id] ?: served(slide)

    /** Retire localement [emoji] d'une slide qui porte un état local ; `true` si quelque chose a bougé. */
    fun withdraw(slideId: String, emoji: String): Boolean {
        val current = states[slideId] ?: return false
        states[slideId] = current.withdrawnLocally(emoji)
        return true
    }

    /** Applique un écho temps réel ; `true` si l'état de la slide a changé. Une slide inconnue sans état local : rien. */
    fun applied(slideId: String, slide: StorySlideView?, emoji: String, delta: Int, isOwn: Boolean): Boolean {
        val current = states[slideId] ?: slide?.let(::served) ?: return false
        val next = current.applyDelta(emoji, delta, isOwn)
        if (next == current) return false
        states[slideId] = next
        return true
    }

    private fun served(slide: StorySlideView): StoryReactionState =
        StoryReactionState(count = slide.reactionCount, mine = servedMine(slide.id).orEmpty().toSet())
}

/**
 * **La story NOMMÉE complétée par sa relecture** (#22630) : l'élément brut rafraîchi par [StoryServedEngagement] et la
 * slide qui en reprend le compte. `null` quand rien ne change ou que la story n'est plus en main.
 */
internal object StoryRequestedCompletion {
    fun completed(raw: StoryItem?, slide: StorySlideView?, served: ApiPost): Pair<StoryItem, StorySlideView>? {
        if (raw == null || slide == null) return null
        val refreshed = StoryServedEngagement.refreshed(raw, served)
        if (refreshed == raw) return null
        return refreshed to slide.copy(reactionCount = refreshed.reactionCount)
    }
}
