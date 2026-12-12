package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiPostComment
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.StickerRenderSource
import org.junit.Test

/**
 * #23512 — la ligne d'un commentaire-sticker dessine le sticker par la loi des bulles ([me.meeshy.sdk.model.BubbleStickerSpec]),
 * jamais son PNG de repli en double comme une photo ; le texte qui l'accompagne reste le corps de la ligne.
 */
class CommentStickerProjectionTest {

    private object Prefs : LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private val png = ApiPostMedia(id = "m1", mimeType = "image/png", fileUrl = "/u/s.png")
    private val photo = ApiPostMedia(id = "m2", mimeType = "image/jpeg", fileUrl = "/u/p.jpg", order = 1)

    private fun build(comment: ApiPostComment) = CommentProjection.build(comment, Prefs, mediaBaseUrl = "https://cdn")

    @Test
    fun `un sticker et son texte se montrent ensemble`() {
        val row = build(ApiPostComment(id = "c1", content = "Trop bien", originalLanguage = "fr", sticker = MessageSticker(emoji = "🔥")))

        assertThat(row.sticker?.source).isEqualTo(StickerRenderSource.Emoji("🔥"))
        assertThat(row.content).isEqualTo("Trop bien")
        assertThat(row.hasBody).isTrue()
    }

    @Test
    fun `le PNG de repli d'un sticker n'est pas montre une seconde fois comme photo`() {
        val row = build(
            ApiPostComment(id = "c1", content = "", sticker = MessageSticker(templateId = "mee.mee-coucou", emoji = "👋"), media = listOf(png)),
        )

        assertThat(row.sticker?.picture?.fileUrl).isEqualTo("https://cdn/u/s.png")
        assertThat(row.media).isEmpty()
        assertThat(row.hasBody).isFalse()
    }

    @Test
    fun `sans sticker, l'image jointe reste une photo`() {
        val row = build(ApiPostComment(id = "c1", content = "", media = listOf(png, photo)))

        assertThat(row.sticker).isNull()
        assertThat(row.media.map { it.id }).containsExactly("m1", "m2").inOrder()
    }

    @Test
    fun `une ligne dit si son sticker voyage par reference, ce que le menu lit pour retirer Modifier`() {
        val byRef = ApiPostComment(id = "c1", content = "", sticker = MessageSticker(emoji = "🔥", ref = kotlinx.serialization.json.buildJsonObject { put("kind", kotlinx.serialization.json.JsonPrimitive("emoji")) }))

        assertThat(build(byRef).carriesStickerReference).isTrue()
        assertThat(build(ApiPostComment(id = "c2", content = "", sticker = MessageSticker(emoji = "🔥"))).carriesStickerReference).isFalse()
    }
}
