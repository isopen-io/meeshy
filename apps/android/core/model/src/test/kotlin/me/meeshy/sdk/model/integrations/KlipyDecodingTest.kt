package me.meeshy.sdk.model.integrations

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.sticker.ref.StickerProviderMedia
import org.junit.Test

class KlipyDecodingTest {

    private fun item(slug: String, extra: String = "", cdn: String = "https://static.klipy.com", files: String = "file", title: String = "Titre $slug") =
        """{"slug":"$slug","title":"$title",$extra"$files":{"sm":{"webp":{"url":"$cdn/$slug-sm.webp","width":220,"height":160}},""" +
            """"md":{"gif":{"url":"$cdn/$slug-md.gif","width":480,"height":350}}}}"""

    private fun page(vararg items: String) = """{"result":true,"data":{"data":[${items.joinToString(",")}],"current_page":2,"has_next":true}}"""

    private fun served(vararg items: String) = KlipyDecoding.page(page(*items), KlipyKind.GIFS, 1)?.items?.map { it.slug }

    @Test
    fun `une page se lit - apercu anime pour la grille, GIF pour l'envoi`() {
        val read = KlipyDecoding.page(page(item("chat")), KlipyKind.GIFS, 1)!!
        assertThat(read.items).containsExactly(
            KlipyMedia(
                "chat", KlipyKind.GIFS, "Titre chat",
                KlipyRendition("https://static.klipy.com/chat-sm.webp", 220, 160),
                KlipyRendition("https://static.klipy.com/chat-md.gif", 480, 350),
            ),
        )
        assertThat(read.page).isEqualTo(2)
        assertThat(read.hasNext).isTrue()
    }

    @Test
    fun `une publicite, un element sans media ou hors du CDN de KLIPY ne se sert pas`() {
        val refused = arrayOf(
            item("pub", extra = """"type":"ad","""),
            """{"slug":"nu"}""",
            item("ailleurs", cdn = "https://evil.test"),
            item("deguise", cdn = "https://klipy.com.evil.test"),
            item("http", cdn = "http://static.klipy.com"),
        )
        assertThat(served(*refused, item("ok"))).containsExactly("ok")
    }

    @Test
    fun `un slug hors de la grammaire des references ou un titre de plus de 300 ne se sert pas`() {
        val refused = arrayOf(item("../../a"), item("a+b"), item("s".repeat(201)), item("titre", title = "t".repeat(301)))
        assertThat(served(*refused, item("ok"))).containsExactly("ok")
    }

    @Test
    fun `la forme files au pluriel et la liste directement sous data se lisent aussi`() {
        assertThat(served(item("pluriel", files = "files"))).containsExactly("pluriel")
        val flat = """{"result":true,"data":[${item("plat")}]}"""
        assertThat(KlipyDecoding.items(flat, KlipyKind.GIFS)?.map { it.slug }).containsExactly("plat")
    }

    @Test
    fun `une reponse d'une autre forme ne se lit pas`() {
        listOf("", "pas du json", "[]", """{"data":null}""").forEach {
            assertThat(KlipyDecoding.page(it, KlipyKind.GIFS, 1)).isNull()
            assertThat(KlipyDecoding.items(it, KlipyKind.GIFS)).isNull()
        }
    }

    @Test
    fun `la reference d'un media choisi porte slug, titre et dimensions, et aucune adresse`() {
        val media = KlipyDecoding.page(page(item("chat-roux")), KlipyKind.STICKERS, 1)!!.items.single()
        val reference = media.reference!!
        assertThat(reference.media).isEqualTo(StickerProviderMedia.STICKER)
        assertThat(reference.slug).isEqualTo("chat-roux")
        assertThat(reference.title).isEqualTo("Titre chat-roux")
        assertThat(reference.width to reference.height).isEqualTo(480 to 350)
        assertThat(reference.toString()).doesNotContain("http")
        assertThat(media.copy(slug = "a+b").reference).isNull()
    }
}
