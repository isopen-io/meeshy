package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import org.junit.Test

/**
 * #23512 (jumelle Android de #23325) — le sticker d'un commentaire, hissé par la passerelle sur la liste, les réponses, la
 * création et l'écho `comment:added`, se décode comme celui d'un message et se dessine par la même loi ([BubbleStickerSpec]).
 */
class PostCommentStickerTest {

    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

    private fun decode(raw: String) = json.decodeFromString(ApiPostComment.serializer(), raw)

    @Test
    fun `une reference d'emoji servie sans piece se decode et se dessine par son glyphe herite`() {
        val comment = decode(
            """{"id":"c1","content":"Trop bien","sticker":{"emoji":"🔥","ref":{"kind":"emoji","key":"1f525"}}}""",
        )

        assertThat(comment.sticker?.emoji).isEqualTo("🔥")
        assertThat(comment.carriesStickerReference).isTrue()
        val part = comment.stickerPart()!!
        assertThat(part.spec.source).isEqualTo(StickerRenderSource.Emoji("🔥"))
        assertThat(part.pictureMediaId).isNull()
        assertThat(comment.content).isEqualTo("Trop bien")
    }

    @Test
    fun `un sticker herite avec son PNG joint dessine sa recette, et designe le PNG qu'il consomme`() {
        val comment = decode(
            """{"id":"c1","content":"","sticker":{"templateId":"mee.mee-coucou","emoji":"👋"},
               "media":[{"id":"m1","mimeType":"image/png","fileUrl":"/u/s.png"}]}""",
        )

        val part = comment.stickerPart { "https://cdn$it" }!!

        assertThat(part.spec.sticker.templateId).isEqualTo("mee.mee-coucou")
        assertThat(part.spec.picture?.fileUrl).isEqualTo("https://cdn/u/s.png")
        assertThat(part.pictureMediaId).isEqualTo("m1")
    }

    @Test
    fun `un sticker de bibliotheque se dessine par son PNG`() {
        val comment = decode(
            """{"id":"c1","sticker":{"stickerId":"lib1"},"media":[{"id":"m1","mimeType":"image/webp","fileUrl":"https://x/a.webp"}]}""",
        )

        assertThat(comment.stickerPart()?.spec?.source).isEqualTo(StickerRenderSource.Picture(StickerPicture("https://x/a.webp")))
    }

    @Test
    fun `une video jointe n'est jamais prise pour le PNG d'un sticker`() {
        val comment = decode(
            """{"id":"c1","sticker":{"stickerId":"lib1"},"media":[{"id":"m1","mimeType":"video/mp4","fileUrl":"https://x/a.mp4"}]}""",
        )

        assertThat(comment.stickerPart()).isNull()
    }

    @Test
    fun `sans sticker, ou un sticker que rien ne peint, la ligne reste un commentaire ordinaire`() {
        assertThat(decode("""{"id":"c1","content":"hi"}""").stickerPart()).isNull()
        assertThat(decode("""{"id":"c1","content":"Sticker","sticker":{"ref":{"kind":"pack","pack":"mee","rev":1,"key":"coucou","alt":"👋"}}}""").stickerPart()).isNull()
    }

    @Test
    fun `une reference de pack seule reste connue du commentaire, et se re-encode telle quelle`() {
        val comment = decode("""{"id":"c1","content":"Sticker","sticker":{"ref":{"kind":"pack","pack":"mee","rev":1,"key":"coucou","alt":"👋"}}}""")

        assertThat(comment.carriesStickerReference).isTrue()
        val again = decode(json.encodeToString(ApiPostComment.serializer(), comment))
        assertThat(again.sticker).isEqualTo(comment.sticker)
    }

    @Test
    fun `un sticker herite ne porte aucune reference`() {
        assertThat(decode("""{"id":"c1","sticker":{"emoji":"🔥"}}""").carriesStickerReference).isFalse()
        assertThat(decode("""{"id":"c1","content":"hi"}""").carriesStickerReference).isFalse()
    }

    @Test
    fun `la reference d'un sticker de message se garde sans changer ce qu'il dessine`() {
        val sticker = json.decodeFromString(MessageSticker.serializer(), """{"emoji":"🔥","ref":{"kind":"emoji","key":"1f525"}}""")

        assertThat(sticker.copy(ref = null)).isEqualTo(MessageSticker(emoji = "🔥"))
        assertThat(sticker.ref).isNotNull()
        assertThat(BubbleStickerSpec.resolve(sticker, null)?.source).isEqualTo(StickerRenderSource.Emoji("🔥"))
    }

    @Test
    fun `une forme inattendue vaut absence, le commentaire se decode quand meme`() {
        val comment = decode("""{"id":"c1","content":"hi","sticker":"oops"}""")

        assertThat(comment.sticker).isNull()
        assertThat(comment.content).isEqualTo("hi")
    }

    @Test
    fun `un GIF de fournisseur garde son titre pour ligne, sans dessin`() {
        val comment = decode(
            """{"id":"c1","content":"Chat","sticker":{"ref":{"kind":"provider","provider":"klipy","media":"gif","slug":"chat","title":"Chat","width":4,"height":3}}}""",
        )

        assertThat(comment.stickerPart()).isNull()
        assertThat(comment.carriesStickerReference).isTrue()
        assertThat(comment.content).isEqualTo("Chat")
    }
}
