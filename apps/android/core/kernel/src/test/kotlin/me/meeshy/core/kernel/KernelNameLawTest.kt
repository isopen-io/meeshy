package me.meeshy.core.kernel

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.service.KernelCategory
import org.junit.Test

/** Un nom fabriqué par une app ne se montre pas, un nom choisi ne se remplace jamais (#26578) : les cas communs aux trois apps. */
class KernelNameLawTest {

    private val vectors = Json.parseToJsonElement(sharedFixture("kernel-names.vectors.json")).jsonObject
    private val words = mapOf(
        KernelCategory.IMAGE to "{photo}", KernelCategory.VIDEO to "{video}",
        KernelCategory.AUDIO to "{audio}", KernelCategory.DOCUMENT to "{document}",
    )

    private fun cases(name: String): List<JsonObject> = vectors.getValue(name).jsonArray.map { it.jsonObject }

    private fun JsonObject.text(key: String): String = getValue(key).jsonPrimitive.content

    @Test
    fun `les cas communs sont bien la`() {
        assertThat(listOf("chosen", "shown", "free").map { cases(it).size }).containsExactly(14, 7, 5).inOrder()
    }

    @Test
    fun `le nom qu'une personne a choisi reste, celui d'une app n'en est pas un`() {
        cases("chosen").forEach { case ->
            assertWithMessage(case.text("name")).that(KernelNameLaw.chosen(case.text("name"), case.text("mimeType")))
                .isEqualTo(case.getValue("expected").jsonPrimitive.contentOrNull)
        }
    }

    @Test
    fun `un element que personne n'a nomme se montre par son genre et son instant`() {
        cases("shown").forEach { case ->
            val stamp = DateTimeFormatter.ofPattern("yyyy-MM-dd HH.mm.ss").withZone(ZoneId.of(case.text("timeZone"))).format(Instant.parse(case.text("addedAt")))

            val shown = KernelNameLaw.shown(case.text("name"), case.text("mimeType")) { "${words.getValue(it)} $stamp" }

            assertWithMessage(case.text("name")).that(shown).isEqualTo(case.text("expected"))
        }
    }

    @Test
    fun `un nom deja pris se numerote avant son extension`() {
        cases("free").forEach { case ->
            val taken = case.getValue("taken").jsonArray.map { it.jsonPrimitive.content }.toSet()

            assertWithMessage("${case.text("name")} $taken").that(KernelNameLaw.free(case.text("name"), taken)).isEqualTo(case.text("expected"))
        }
    }

    @Test
    fun `sans extension, celle du type est celle qu'ecrivent l'iPhone et le web`() {
        val written = listOf("image/jpeg", "image/heif", "image/avif", "audio/aac", "audio/x-m4a", "audio/webm", "video/quicktime", "text/plain; charset=utf-8", "IMAGE/PNG")
            .map { KernelNameLaw.shown("", it) { "x" } }

        assertThat(written).containsExactly("x.jpeg", "x.heif", "x.avif", "x.aac", "x.m4a", "x.webm", "x.mov", "x.txt", "x.png").inOrder()
    }

    @Test
    fun `la piece d'un message garde ne dit que le nom qu'on lui a donne`() {
        fun piece(name: String?) = KernelKeptPiece(role = KernelKeptPiece.ORIGINAL, offset = 0, size = 1, mimeType = "image/jpeg", name = name)

        assertThat(piece("plage.jpg").chosenName).isEqualTo("plage.jpg")
        assertThat(piece("3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0.jpg").chosenName).isNull()
        assertThat(piece(null).chosenName).isNull()
    }

    @Test
    fun `ce qu'on dit d'une demande refusee est le nom que la personne connait`() {
        fun asked(name: String?, mimeType: String? = null) = KernelKeepRequest("https://x/a", KernelKeepSource.CONVERSATION, name = name, mimeType = mimeType).chosenName

        assertThat(asked(" contrat.pdf ")).isEqualTo("contrat.pdf")
        assertThat(asked("compressed_3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0.mp4")).isNull()
        assertThat(asked("video-3a3871b0-3db8-4c5d-a42a-24e6e49fc1d0", "video/mp4")).isNull()
        assertThat(asked("  ")).isNull()
        assertThat(asked(null)).isNull()
    }
}
