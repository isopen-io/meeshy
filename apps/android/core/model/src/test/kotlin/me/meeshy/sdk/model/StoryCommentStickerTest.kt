package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import org.junit.Test

/** #24744 — la ligne d'un commentaire de story porte son sticker, dessiné par la loi des bulles comme celle du fil. */
class StoryCommentStickerTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

    private fun story(raw: String) = json.decodeFromString(ApiPostComment.serializer(), raw).toStoryComment(StoryPrefs())

    @Test
    fun `le sticker servi rejoint la ligne de story et se dessine avec son image de repli`() {
        val row = story(
            """{"id":"c1","content":"","sticker":{"templateId":"mee.mee-coucou","emoji":"👋"},
               "media":[{"id":"m1","mimeType":"image/png","fileUrl":"/u/s.png"}]}""",
        )

        val part = row.stickerPart { "https://cdn$it" }!!

        assertThat(part.spec.sticker.templateId).isEqualTo("mee.mee-coucou")
        assertThat(part.spec.picture?.fileUrl).isEqualTo("https://cdn/u/s.png")
        assertThat(part.pictureMediaId).isEqualTo("m1")
    }

    @Test
    fun `un commentaire sans sticker n'en dessine aucun`() {
        assertThat(story("""{"id":"c1","content":"salut"}""").stickerPart()).isNull()
    }
}
