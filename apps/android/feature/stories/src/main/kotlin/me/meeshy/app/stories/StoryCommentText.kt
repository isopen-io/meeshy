package me.meeshy.app.stories

import me.meeshy.sdk.model.MessageTextScale
import me.meeshy.ui.component.bubble.EmojiDetector

/** La taille du texte d'une ligne de commentaire de story : emojis seuls agrandis (#24744), sinon la base au demi-palier (#24745). */
internal object StoryCommentText {

    /** La base d'un commentaire de story, iso iOS `StoryCommentRowView` (13,5 pt). */
    const val BASE_SP: Float = 13.5f

    /** Un à quatre emojis seuls grossissent comme dans une bulle de message ; `null` sinon. */
    fun emojiFontSizeSp(text: String): Int? = EmojiDetector.fontSizeSp(EmojiDetector.emojiOnlyCount(text))

    /** La base multipliée par le facteur de commentaire du palier porté par [effectFlags]. */
    fun fontSizeSp(effectFlags: Int?): Float = (BASE_SP * MessageTextScale.commentFactorOf(effectFlags)).toFloat()

    /** L'interligne suit la taille : un texte agrandi ne se chevauche pas. */
    fun lineHeightSp(effectFlags: Int?): Float = fontSizeSp(effectFlags) * LINE_HEIGHT_RATIO

    private const val LINE_HEIGHT_RATIO: Float = 1.3f
}
