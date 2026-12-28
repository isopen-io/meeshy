package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.StickerRenderSource
import me.meeshy.sdk.translation.AutomaticTranslationRule
import org.junit.Rule
import org.junit.Test

/** #14314 — sous chaque carte du fil, les trois commentaires les plus aimés, dans la langue du lecteur (iOS `topComments`). */
class FeedCommentsPreviewBuilderTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule()

    private val reader = MeeshyUser(id = "me", username = "moi", systemLanguage = "fr")

    private fun comment(id: String, likes: Int = 0, text: String = "texte $id", parentId: String? = null, effects: Int? = null, french: String? = null) =
        ApiPostComment(
            id = id, content = text, originalLanguage = "en", parentId = parentId, likeCount = likes, effectFlags = effects,
            author = ApiAuthor(id = "a-$id", username = "user$id", displayName = "Nom $id"),
            translations = french?.let { mapOf("fr" to ApiPostTranslationEntry(text = it)) },
        )

    private fun build(comments: List<ApiPostComment>?, count: Int = 0) =
        FeedCommentsPreviewBuilder.build(comments, count, reader, mediaBaseUrl = null)

    @Test
    fun `the three most liked comments lead, the next commenters show as faces`() {
        val preview = build(listOf(comment("a", 1), comment("b", 9), comment("c", 4), comment("d", 0), comment("e", 2)), count = 12)!!

        assertThat(preview.top.map { it.id }).containsExactly("b", "c", "e").inOrder()
        assertThat(preview.nextCommenters.map { it.id }).containsExactly("a", "d").inOrder()
        assertThat(preview.total).isEqualTo(12)
        assertThat(preview.top.first().authorName).isEqualTo("Nom b")
    }

    @Test
    fun `a comment reads in the reader language`() {
        val preview = build(listOf(comment("a", text = "Hello", french = "Bonjour")))!!

        assertThat(preview.top.single().text).isEqualTo("Bonjour")
    }

    @Test
    fun `a reply, a blurred or ephemeral comment and an empty text never show on the card`() {
        val preview = build(
            listOf(
                comment("reply", likes = 50, parentId = "x"),
                comment("blur", likes = 40, effects = MessageEffectFlags.BLURRED.toInt()),
                comment("empty", likes = 30, text = "  "),
                comment("ok", likes = 1),
            ),
        )!!

        assertThat(preview.top.map { it.id }).containsExactly("ok")
    }

    @Test
    fun `no readable comment draws nothing`() {
        assertThat(build(null)).isNull()
        assertThat(build(listOf(comment("reply", parentId = "x")))).isNull()
    }

    @Test
    fun `a row carries its author, its hearts and its served persistent effects`() {
        val row = build(listOf(comment("a", likes = 7, effects = MessageEffectFlags.GLOW.toInt())))!!.top.single()

        assertThat(row.authorId).isEqualTo("a-a")
        assertThat(row.likeCount).isEqualTo(7)
        assertThat(row.effects.hasPersistentEffect).isTrue()
    }

    @Test
    fun `un commentaire-sticker sans texte se montre sur la carte par son sticker`() {
        val sticker = ApiPostComment(id = "s", content = "", likeCount = 3, sticker = MessageSticker(emoji = "🔥"))

        val row = build(listOf(sticker))!!.top.single()

        assertThat(row.text).isEmpty()
        assertThat(row.sticker?.source).isEqualTo(StickerRenderSource.Emoji("🔥"))
    }

    @Test
    fun `un sticker et son texte se montrent ensemble sur la carte`() {
        val row = build(listOf(ApiPostComment(id = "s", content = "Trop bien", sticker = MessageSticker(emoji = "🔥"))))!!.top.single()

        assertThat(row.text).isEqualTo("Trop bien")
        assertThat(row.sticker).isNotNull()
    }
}
