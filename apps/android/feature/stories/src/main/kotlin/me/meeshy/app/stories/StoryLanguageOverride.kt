package me.meeshy.app.stories

import me.meeshy.sdk.model.story.StoryViewerContentRules

/**
 * L'original choisi : il vide la chaîne du lecteur, si bien que la légende ET chaque texte du canevas retombent sur leur
 * propre texte, dans leur propre langue. La sentinelle ne peut pas entrer en collision avec un code BCP-47.
 */
object StoryLanguageOverride {
    const val ORIGINAL: String = StoryViewerContentRules.ORIGINAL_LANGUAGE_OVERRIDE

    fun isOriginal(code: String?): Boolean = code == ORIGINAL
}
