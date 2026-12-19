package me.meeshy.app.stories

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MessageTextScale
import org.junit.Test

/** La taille du texte d'une ligne de commentaire de story (#24744, #24745). */
class StoryCommentTextTest {

    @Test
    fun `des emojis seuls grossissent comme dans une bulle, au-dela de quatre ils restent du texte`() {
        assertThat(StoryCommentText.emojiFontSizeSp("🎉")).isEqualTo(68)
        assertThat(StoryCommentText.emojiFontSizeSp("🎉🎉🎉")).isEqualTo(51)
        assertThat(StoryCommentText.emojiFontSizeSp("🎉🎉🎉🎉🎉🎉🎉🎉")).isNull()
        assertThat(StoryCommentText.emojiFontSizeSp("bravo 🎉")).isNull()
    }

    @Test
    fun `la base de 13,5 sp suit le palier de l'auteur a demi-ecart`() {
        assertThat(StoryCommentText.fontSizeSp(null)).isEqualTo(13.5f)
        assertThat(StoryCommentText.fontSizeSp(MessageTextScale.withStep(0, 4))).isEqualTo(13.5f * 1.75f)
        assertThat(StoryCommentText.fontSizeSp(MessageTextScale.withStep(0, -2))).isEqualTo(13.5f * 0.9f)
    }
}
