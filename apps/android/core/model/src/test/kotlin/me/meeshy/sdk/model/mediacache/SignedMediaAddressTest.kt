package me.meeshy.sdk.model.mediacache

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.net.MediaPathEncoding
import org.junit.Test

/** Une adresse signée change chaque heure, son fichier non. Jumelle de `MediaCacheIdentityTests` (iOS, #25229). */
class SignedMediaAddressTest {
    private val base = "https://gate.meeshy.me/api/v1"
    private val key = "2026/12/68c07400/9f86d081884c7d65.pdf"

    private fun signed(hour: Int, of: String = key) =
        "$base/attachments/signed/68f0c0.68f1c1.${1_760_000_400 + hour * 3600}.mac$hour/${of.replace("/", "%2F")}"

    @Test
    fun `le meme fichier garde sa cle d'une heure a l'autre, celle de son adresse sans signature`() {
        assertThat(MediaCacheKey.of(signed(0))).isEqualTo(MediaCacheKey.of(signed(1)))
        assertThat(MediaCacheKey.of(signed(0))).isEqualTo(MediaCacheKey.of("$base/attachments/file/$key"))
        assertThat(MediaCacheKey.of("thumb:${signed(0)}")).isEqualTo(MediaCacheKey.of("thumb:${signed(1)}"))
        assertThat(MediaCacheKey.of("thumb:${signed(0)}")).isNotEqualTo(MediaCacheKey.of(signed(0)))
    }

    @Test
    fun `deux fichiers signes a la meme heure n'ont jamais la meme cle`() {
        assertThat(MediaCacheKey.of(signed(0))).isNotEqualTo(MediaCacheKey.of(signed(0, "2026/12/68c07400/autre.pdf")))
    }

    @Test
    fun `une adresse ordinaire ne change pas de cle`() {
        listOf("https://cdn.meeshy.me/u/a.jpg", "$base/attachments/file/2026/a.mp4", "$base/attachments/signed/illisible/a.mp4").forEach {
            assertThat(SignedMediaAddress.parse(it)).isNull()
            assertThat(MediaCacheKey.all(it)).containsExactly(MediaCacheKey.of(it))
        }
        assertThat(MediaCacheKey.all(signed(0))).hasSize(2)
    }

    @Test
    fun `la fiche de la piece rend l'adresse du meme fichier, sur le meme hote`() {
        val address = SignedMediaAddress.parse(signed(0))!!
        val fresh = signed(200)
        val sheet = """{"data":{"attachment":{"fileUrl":"${signed(200, "2026/12/68c07400/original.pdf")}",
            |"renditions":[{"url":"${fresh.replace("gate.meeshy.me", "ailleurs.example")}"}]}}}""".trimMargin()

        assertThat(address.sheetUrl).isEqualTo("$base/attachments/68f0c0/metadata")
        assertThat(address.servedIn(sheet)).isEqualTo(fresh)
        assertThat(address.servedIn("""{"data":{"attachment":{"fileUrl":null}}}""")).isNull()
    }

    @Test
    fun `un nom accentue ou espace se retrouve quelle que soit sa forme encodee`() {
        val accented = "$base/attachments/signed/68f0c0.68f1c1.1760000400.mac/2026%2F12%2Fr%C3%A9sum%C3%A9%20final.pdf"
        assertThat(SignedMediaAddress.parse(accented)?.stable).isEqualTo("$base/attachments/file/2026/12/résumé%20final.pdf")
        assertThat(MediaPathEncoding.encode("a/😀 b.pdf")).isEqualTo("a/%F0%9F%98%80%20b.pdf")
    }
}
