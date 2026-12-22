package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * #24220 — LE SITE UNIQUE de la plaque, miroir de `CallPlaqueQueueTests.test_thePillDrawsThePlaque_andTheOldNoticePillIsGone`
 * (iOS #24192) : la plaque est dessinée DANS le verre de la pilule, sur la ligne des informations secondaires — sous les
 * sous-titres, au-dessus des boutons —, jamais dans un verre à elle. Seule exception, #25690 : AVANT la connexion, sans
 * pilule, l'annonce se montre en haut de l'écran qui sonne ([CallEarlyAnnouncement]), dans le même verre que la pilule.
 */
class CallPlaqueSiteGuardTest {

    private val commentLine = Regex("""^\s*(//|\*|/\*)""")

    private fun calls(): File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "src/main/kotlin/me/meeshy/app/calls") }
        .first { File(it, "CallStage.kt").isFile }

    private fun code(name: String): String =
        File(calls(), name).readLines().filterNot { commentLine.containsMatchIn(it) }.joinToString("\n")

    @Test
    fun `the pill draws the plaque between its captions and its base row`() {
        val pill = code("CallControlsPill.kt")
        val captions = pill.indexOf("CaptionsBand(pillText")
        val plaque = pill.indexOf("PlaqueBand(")
        val baseRow = pill.indexOf("BaseRow(\n")

        assertThat(captions).isAtLeast(0)
        assertThat(plaque).isGreaterThan(captions)
        assertThat(baseRow).isGreaterThan(plaque)
    }

    /** iOS : `if let plaque = callControls.plaques.current, text.hasBaseRow` — sans boutons, la plaque attend son tour. */
    @Test
    fun `the plaque shows only with the base row`() {
        assertThat(code("CallControlsPill.kt")).contains("plaque?.takeIf { pillText.hasBaseRow }")
    }

    /** iOS : `captionsBand(…, showsFooter: callControls.plaques.current == nil)` — la plaque prend la ligne du pied. */
    @Test
    fun `the captions foot steps aside while a plaque is shown`() {
        assertThat(code("CallConnectedLayout.kt")).contains("showsFooter = shownPlaque == null")
    }

    @Test
    fun `no plaque lives outside the pill`() {
        assertThat(code("CallScreen.kt")).doesNotContain("CallPlaque")
        assertThat(code("CallEarlyAnnouncement.kt").lines().count { it.contains("CallPlaqueRow(") }).isEqualTo(1)
        val layout = code("CallConnectedLayout.kt")
        val rowSites = Regex("""CallPlaqueRow\(""").findAll(layout).map { layout.substring(0, it.range.first).takeLast(80) }.toList()
        assertThat(rowSites.all { it.contains("plaqueRow = { plaque ->") }).isTrue()
        assertThat(code("CallPlaqueRow.kt")).doesNotContain("CallGlassPlate(")
        assertThat(File(calls(), "CallPlaqueHost.kt").exists()).isFalse()
        assertThat(File(calls(), "CallToastHost.kt").exists()).isFalse()
    }
}
