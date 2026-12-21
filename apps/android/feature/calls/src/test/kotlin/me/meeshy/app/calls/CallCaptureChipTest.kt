package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallCaptureKind
import org.junit.Test
import org.w3c.dom.Element

/**
 * #17963 (R1.2, R1.4, R1.6, R1.8) — la puce « X a fait une capture d'écran » / « X enregistre l'écran » (#24123), miroir de iOS `CallTopBannerStackTests`
 * (PR #18364) : le verre teinté rouge du kit, celui du bandeau de partage ; 5 s lues dans le kit partagé ; rangée au premier
 * toucher avec les bannières et rendue au second ; et, chez qui capture, aucune puce mais une ligne à son nom au journal.
 */
class CallCaptureChipTest {

    private val commentLine = Regex("""^\s*(//|\*|/\*)""")

    private fun upward(relative: String): File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, relative) }
        .first { it.exists() }

    private fun code(name: String): String =
        File(upward("src/main/kotlin/me/meeshy/app/calls"), name).readLines()
            .filterNot { commentLine.containsMatchIn(it) }
            .joinToString("\n")

    private fun kitMilliseconds(name: String): Long {
        val kit = upward("packages/shared/types/call-capture.ts").readText()
        val literal = Regex("""export const $name = ([0-9_]+);""").find(kit)?.groupValues?.get(1)
            ?: error("$name introuvable dans le kit")
        return literal.replace("_", "").toLong()
    }

    /** R1.4 — une capture ponctuelle tient la puce le temps du kit partagé, 5 s, comme iOS et le web. */
    @Test
    fun `the chip lasts the kit screenshot alert TTL`() {
        val ttl = kitMilliseconds("CALL_SCREENSHOT_ALERT_TTL_MS")
        assertThat(ttl).isEqualTo(5_000L)
        assertThat(CallScreenshotResetTimer.WINDOW_MS).isEqualTo(ttl)
    }

    /**
     * R1.2 — la puce porte le verre teinté rouge du kit, la recette même de « Écran partagé » (teinte Error à
     * [BANNER_TINT_ALPHA]), par l'unique entrée du verre de l'appel ([CallGlassPlate]) : aucun cliquet de verre ne monte.
     * Plus d'aplat rouge, aucun bouton ; l'anneau blanc puis la phrase, 44 dp, une annonce TalkBack.
     */
    @Test
    fun `the chip wears the kit red tinted glass like the share banner`() {
        val capsule = code("CallCaptureViews.kt").substringAfter("internal fun CallCaptureCapsule(").substringBefore("\n}\n")

        assertThat(capsule).contains("CallGlassPlate(")
        assertThat(capsule).contains("shape = CircleShape")
        assertThat(capsule).contains("tint = MeeshyPalette.Error.copy(alpha = BANNER_TINT_ALPHA)")
        assertThat(capsule).doesNotContain("MeeshyGlassSurface(")
        assertThat(capsule).doesNotContain(".background(")
        assertThat(capsule).doesNotContain("clickable")
        assertThat(capsule).doesNotContain("Button(")
        assertThat(capsule).contains(".border(2.dp, Color.White, CircleShape)")
        assertThat(capsule).contains(".height(44.dp)")
        assertThat(capsule).contains("liveRegion = LiveRegionMode.Assertive")
    }

    /**
     * R1.6 — au premier toucher, la puce sort par le haut AVEC les bannières (loi 11) et revient au second, par le même
     * fondu que le bandeau de partage ([CallChromeFade] : « Réduire les animations » ⇒ fondu seul, transformation et opacité
     * lues au dessin). Rien ne change de ce qui la nourrit ni de la mesure de hauteur de la pile.
     */
    @Test
    fun `the chip stows by the top edge with the banners`() {
        val overlay = code("CallCaptureViews.kt").substringAfter("class CallCaptureBannerOverlay").substringBefore("@Module")

        assertThat(overlay).contains("CallBannerPresence(face)")
        assertThat(overlay).contains("CallChromeFade(")
        assertThat(overlay).contains("isVisible = context.chrome.isVisible(CallChromeElement.CaptureAlert)")
        assertThat(overlay).contains("onRevive = context.onChromeRevive")
        assertThat(overlay).contains("stowsToward = CallVerticalEdge.Top")
        assertThat(overlay).contains("edgeMargin = CallTopBannerStack.HEADER_ROW_CLEARANCE_DP.dp")
        assertThat(overlay).contains(".reportsTopBannerHeight(CallTopBanner.Capture)")
        assertThat(overlay.indexOf("CallChromeFade(")).isLessThan(overlay.indexOf("CallCaptureCapsule("))
    }

    private fun generated(folder: String): Map<String, String> {
        val file = File(upward("src/main/res"), "$folder/strings_generated.xml")
        val nodes = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getElementsByTagName("string")
        return (0 until nodes.length).map { nodes.item(it) as Element }.associate { it.getAttribute("name") to it.textContent }
    }

    /**
     * #24123 — une capture d'écran ponctuelle et un enregistrement d'écran ne se disent pas par la même phrase : la puce
     * choisit la sienne par la sorte que le registre montre, et les deux phrases diffèrent dans les sept langues.
     */
    @Test
    fun `the chip says a screenshot and a screen recording with two different sentences`() {
        assertThat(captureAlertPhrase(CallCaptureKind.SCREENSHOT)).isEqualTo(R.string.call_capture_alert_screenshot)
        assertThat(captureAlertPhrase(CallCaptureKind.RECORDING)).isEqualTo(R.string.call_capture_alert_recording)

        val capsule = code("CallCaptureViews.kt").substringAfter("internal fun CallCaptureCapsule(").substringBefore("\n}\n")
        assertThat(capsule).contains("stringResource(captureAlertPhrase(kind), name)")
        val overlay = code("CallCaptureViews.kt").substringAfter("class CallCaptureBannerOverlay").substringBefore("@Module")
        assertThat(overlay).contains("state.peerScreenCaptureKind")
        assertThat(overlay).contains("kind = shown.kind")

        listOf("values", "values-fr", "values-es", "values-pt", "values-de", "values-it", "values-ar").forEach { folder ->
            val strings = generated(folder)
            val screenshot = strings.getValue("call_capture_alert_screenshot")
            val recording = strings.getValue("call_capture_alert_recording")
            assertThat(screenshot).isNotEqualTo(recording)
            assertThat(screenshot).contains("%1\$s")
            assertThat(recording).contains("%1\$s")
        }
        assertThat(generated("values-fr").getValue("call_capture_alert_screenshot")).isEqualTo("%1\$s a fait une capture d’écran")
        assertThat(generated("values-fr").getValue("call_capture_alert_recording")).isEqualTo("%1\$s enregistre l’écran")
    }

    /**
     * #24130 — chaque ligne du journal (vivant, sous-titres, détail, sous la bulle) porte une ICÔNE et son texte, pour les
     * onze sortes : une phrase et une icône par sorte, toutes distinctes ; l'icône est décorative, la ligne se lit par son texte.
     */
    @Test
    fun `every journal kind has its own phrase and its own decorative icon`() {
        val phrases = CallCaptureKind.entries.map { captureKindPhrase(it) }
        val icons = CallCaptureKind.entries.map { captureKindIcon(it) }
        assertThat(phrases.toSet()).hasSize(CallCaptureKind.entries.size)
        assertThat(icons.toSet()).hasSize(CallCaptureKind.entries.size)

        val line = code("CallCaptureViews.kt").substringAfter("internal fun CallCaptureLine(").substringBefore("\n}\n")
        assertThat(line).contains("Icon(captureKindIcon(kind), contentDescription = null")
        assertThat(line).contains("clearAndSetSemantics { contentDescription = spoken }")
        assertThat(generated("values-fr").getValue("call_capture_journal_audio_off")).isEqualTo("a coupé son micro")
        assertThat(generated("values-fr").getValue("call_capture_journal_screen_share_stopped")).isEqualTo("a arrêté le partage d’écran")
        assertThat(generated("values").getValue("call_capture_journal_recording_stopped")).isEqualTo("stopped the screen recording")
    }

    /** #24130 — la puce ne réagit qu'à la capture et à l'enregistrement d'écran : aucun geste de l'appel ne l'allume. */
    @Test
    fun `no gesture of the call ever names the chip`() {
        CallCaptureKind.entries.filterNot { it.raisesCaptureAlert }.forEach { kind ->
            assertThat(liveCaptureName(CallLiveCapture("x", kind, "u-awa", 0, "0:00", name = "Awa"), null, "Vous", "Awa"))
                .isEqualTo(if (kind.namesCapturer) "Awa" else "")
        }
        val overlay = code("CallCaptureViews.kt").substringAfter("class CallCaptureBannerOverlay").substringBefore("@Module")
        assertThat(overlay).contains("state.isPeerScreenCapturing")
    }

    /** R1.8 — ma propre capture entre au journal à MON nom (« Vous »), celle d'un autre garde le sien. */
    @Test
    fun `my own capture is named You in the live journal`() {
        val mine = CallLiveCapture(id = "m", kind = CallCaptureKind.SCREENSHOT, userId = "me", atMs = 1_000, elapsedLabel = "12:40", isLocal = true)
        val theirs = CallLiveCapture(id = "t", kind = CallCaptureKind.SCREENSHOT, userId = "u-awa", atMs = 1_000, elapsedLabel = "12:40", name = "Awa")

        assertThat(liveCaptureName(mine, selfId = null, youLabel = "Vous", peerName = "Awa")).isEqualTo("Vous")
        assertThat(liveCaptureName(theirs, selfId = null, youLabel = "Vous", peerName = "Équipe")).isEqualTo("Awa")
        assertThat(mine.copy(name = "Awa").isLocal).isTrue()
    }
}
