package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/**
 * #17343 — the captions and the journal live INSIDE the pill, above its base row, in the same glass, on a duo as on a
 * group. The open (…) keeps the captions (#24207), an option drawn in the pill replaces them, and a stowed pill leaves the captions in a glass without
 * its base row (law 11 of `docs/product/appels-vue-finale.md`). Mirrors iOS `CallPillText`.
 */
class CallPillTextTest {
    private fun text(
        captions: Boolean = true,
        layer: CallScreenLayer = CallScreenLayer.Idle,
        revealed: Boolean = true,
    ): CallPillText = CallPillText.resolve(isCaptionsEnabled = captions, layer = layer, isChromeRevealed = revealed)

    private val journal = CallScreenLayer.Panel(CallScreenPanel.Journal)

    @Test
    fun `captions on at rest live in the pill`() {
        assertThat(text()).isEqualTo(CallPillText.Captions)
    }

    @Test
    fun `captions off at rest the pill carries no text`() {
        assertThat(text(captions = false)).isEqualTo(CallPillText.None)
    }

    /** #24207 — the Captions button lives in the (…): turning it on shows the zone in the same touch, menu still open. */
    @Test
    fun `#24207 the open menu keeps the captions in the pill, over a stowed journal too`() {
        assertThat(text(layer = CallScreenLayer.Menu)).isEqualTo(CallPillText.Captions)
        assertThat(text(layer = CallScreenLayer.MenuOverJournal)).isEqualTo(CallPillText.Captions)
        assertThat(text(layer = CallScreenLayer.Menu.togglingMenu())).isEqualTo(CallPillText.Captions)
    }

    @Test
    fun `#24207 an open menu with my captions off carries no text`() {
        assertThat(text(captions = false, layer = CallScreenLayer.Menu)).isEqualTo(CallPillText.None)
    }

    @Test
    fun `#24207 the layers that keep the captions are the rest, the menu and the menu over the journal`() {
        val layers = listOf(
            CallScreenLayer.Idle to true,
            CallScreenLayer.Menu to true,
            CallScreenLayer.MenuOverJournal to true,
            CallScreenLayer.Panel(CallScreenPanel.React) to false,
            CallScreenLayer.Panel(CallScreenPanel.Record) to false,
            CallScreenLayer.Panel(CallScreenPanel.People) to false,
            journal to false,
            CallScreenLayer.Mode(CallScreenMode.Effects) to false,
            CallScreenLayer.Mode(CallScreenMode.Montage) to false,
        )
        layers.forEach { (layer, keeps) -> assertThat(layer.keepsCaptionsInThePill).isEqualTo(keeps) }
    }

    /** #24207 — bar hidden and nobody has spoken yet: the waiting sentence does not stay alone on screen. */
    @Test
    fun `#24207 a stowed pill with no caption yet leaves nothing, a revealed one says it is waiting`() {
        fun quiet(revealed: Boolean) = CallPillText.resolve(
            isCaptionsEnabled = true, layer = CallScreenLayer.Idle, isChromeRevealed = revealed, hasCaptionLines = false,
        )
        assertThat(quiet(revealed = false)).isEqualTo(CallPillText.None)
        assertThat(quiet(revealed = true)).isEqualTo(CallPillText.Captions)
    }

    /** #24207 — « Journal » loses two fifths of its visible height and keeps its 48 dp target. */
    @Test
    fun `#24207 the Journal disc is at most three fifths of its 48 dp target and stays readable`() {
        assertThat(CallJournalButtonMetrics.TARGET_DP).isEqualTo(48f)
        assertThat(CallJournalButtonMetrics.VISUAL_HEIGHT_DP).isAtMost(CallJournalButtonMetrics.TARGET_DP * 3f / 5f)
        assertThat(CallJournalButtonMetrics.VISUAL_HEIGHT_DP).isAtLeast(24f)
    }

    @Test
    fun `an option open in the pill replaces the captions`() {
        assertThat(text(layer = CallScreenLayer.Panel(CallScreenPanel.React))).isEqualTo(CallPillText.None)
        assertThat(text(layer = CallScreenLayer.Panel(CallScreenPanel.Record))).isEqualTo(CallPillText.None)
    }

    @Test
    fun `the open journal takes the place of the captions`() {
        assertThat(text(layer = journal)).isEqualTo(CallPillText.Journal)
    }

    @Test
    fun `the journal is there with my captions off too (#17342)`() {
        assertThat(text(captions = false, layer = journal)).isEqualTo(CallPillText.Journal)
    }

    @Test
    fun `a stowed journal comes back when the menu closes`() {
        val stowed = journal.togglingMenu()
        assertThat(text(layer = stowed)).isEqualTo(CallPillText.Captions)
        assertThat(text(captions = false, layer = stowed)).isEqualTo(CallPillText.None)
        assertThat(text(layer = stowed.togglingMenu())).isEqualTo(CallPillText.Journal)
    }

    @Test
    fun `a stowed pill keeps the captions in a glass without its base row`() {
        assertThat(text(revealed = false)).isEqualTo(CallPillText.CaptionsAlone)
    }

    @Test
    fun `a stowed pill with the menu or the journal open still leaves the captions`() {
        assertThat(text(layer = CallScreenLayer.Menu, revealed = false)).isEqualTo(CallPillText.CaptionsAlone)
        assertThat(text(layer = journal, revealed = false)).isEqualTo(CallPillText.CaptionsAlone)
    }

    @Test
    fun `a stowed pill with my captions off has nothing to leave`() {
        assertThat(text(captions = false, revealed = false)).isEqualTo(CallPillText.None)
        assertThat(text(captions = false, layer = journal, revealed = false)).isEqualTo(CallPillText.None)
    }

    @Test
    fun `a mode has its own band so the pill carries no text`() {
        assertThat(text(layer = CallScreenLayer.Mode(CallScreenMode.Effects))).isEqualTo(CallPillText.None)
        assertThat(text(layer = CallScreenLayer.Mode(CallScreenMode.Montage), revealed = false)).isEqualTo(CallPillText.None)
    }

    @Test
    fun `only the captions alone leave the base row out`() {
        assertThat(CallPillText.CaptionsAlone.hasBaseRow).isFalse()
        assertThat(listOf(CallPillText.None, CallPillText.Captions, CallPillText.Journal).all { it.hasBaseRow }).isTrue()
    }

    @Test
    fun `the captions are in the glass at rest and alone when the pill is stowed, never with the journal (G1_3, law 17)`() {
        assertThat(CallPillText.Captions.showsCaptionsBand).isTrue()
        assertThat(CallPillText.CaptionsAlone.showsCaptionsBand).isTrue()
        assertThat(listOf(CallPillText.None, CallPillText.Journal).none { it.showsCaptionsBand }).isTrue()
    }

    @Test
    fun `only the captions alone keep the glass on screen when the chrome is stowed, one glass that tightens`() {
        assertThat(CallPillText.CaptionsAlone.staysWhenChromeStowed).isTrue()
        assertThat(listOf(CallPillText.None, CallPillText.Captions, CallPillText.Journal).none { it.staysWhenChromeStowed }).isTrue()
    }

    @Test
    fun `a pill that carries text and the stowed glass share one cap, the resting pill keeps its own`() {
        assertThat(CallPillWidth.maxWidthDp(CallPillText.Captions)).isEqualTo(560f)
        assertThat(CallPillWidth.maxWidthDp(CallPillText.Journal)).isEqualTo(560f)
        assertThat(CallPillWidth.maxWidthDp(CallPillText.CaptionsAlone)).isEqualTo(560f)
        assertThat(CallPillWidth.maxWidthDp(CallPillText.None)).isEqualTo(440f)
        assertThat(CallRailsLayout.PILL_MAX_WIDTH_DP).isEqualTo(CallPillWidth.RESTING_DP)
    }

    @Test
    fun `#17935 an unfolded pill, the group rows or an option it holds, takes the one cap of a wide window, duo as group`() {
        assertThat(CallPillWidth.maxWidthDp(CallPillText.None, isUnfolded = true)).isEqualTo(560f)
        assertThat(CallPillWidth.maxWidthDp(CallPillText.None, isUnfolded = false)).isEqualTo(440f)
        CallPillText.entries.filter { it != CallPillText.None }.forEach { content ->
            assertThat(CallPillWidth.maxWidthDp(content, isUnfolded = true)).isEqualTo(560f)
            assertThat(CallPillWidth.maxWidthDp(content, isUnfolded = false)).isEqualTo(560f)
        }
    }

    @Test
    fun `#17935 the cap of a grown pill is the one of the text, never a group cap of its own`() {
        assertThat(CallPillWidth.maxWidthDp(CallPillText.None, isUnfolded = true)).isEqualTo(CallPillWidth.TEXT_DP)
        assertThat(CallPillWidth.maxWidthDp(CallPillText.None, isUnfolded = true))
            .isEqualTo(CallPillWidth.maxWidthDp(CallPillText.Captions))
    }

    @Test
    fun `#17935 a group pill unfolds on its rows, a duo pill only for an option, so a duo's open menu keeps 440`() {
        fun cap(disposition: CallControlsDisposition, layer: CallScreenLayer) =
            CallPillWidth.maxWidthDp(CallPillText.None, isUnfolded = disposition.unfoldsPill(layer))
        val record = CallScreenLayer.Panel(CallScreenPanel.Record)
        val people = CallScreenLayer.Panel(CallScreenPanel.People)
        assertThat(cap(CallControlsDisposition.Rows, CallScreenLayer.Menu)).isEqualTo(560f)
        assertThat(cap(CallControlsDisposition.Rows, people)).isEqualTo(560f)
        assertThat(cap(CallControlsDisposition.Rows, record)).isEqualTo(560f)
        assertThat(cap(CallControlsDisposition.Rails, record)).isEqualTo(560f)
        assertThat(cap(CallControlsDisposition.Rails, CallScreenLayer.Menu)).isEqualTo(440f)
        assertThat(cap(CallControlsDisposition.Rows, CallScreenLayer.Idle)).isEqualTo(440f)
    }

    @Test
    fun `the journal height is a share of the window, never below a readable minimum`() {
        assertThat(CallJournalSizing.heightDp(windowHeightDp = 844f)).isWithin(0.001f).of(844f * 0.45f)
        assertThat(CallJournalSizing.heightDp(windowHeightDp = 320f)).isEqualTo(CallJournalSizing.MINIMUM_DP)
        assertThat(CallJournalSizing.heightDp(windowHeightDp = 0f)).isEqualTo(CallJournalSizing.MINIMUM_DP)
    }

    @Test
    fun `the journal height never exceeds the maximum on a tall screen`() {
        assertThat(CallJournalSizing.heightDp(windowHeightDp = 1366f)).isEqualTo(CallJournalSizing.MAXIMUM_DP)
    }
}

class CallCaptionsFooterTest {
    private fun line(
        origin: String? = null,
        served: String? = null,
        awaitingUntilMs: Long? = null,
        isLocal: Boolean = false,
    ) = CallLiveCaptionLine(
        key = "k", speakerId = "u", speakerName = "Awa", isLocal = isLocal, text = "Salut",
        languageTag = if (origin != null && served != null) "$origin → $served" else origin,
        isFinal = true, capturedAtMs = 0, isShowingOriginal = served == null, canRevealOriginal = served != null,
        awaitingUntilMs = awaitingUntilMs, originLanguage = origin, servedLanguage = served,
    )

    @Test
    fun `a translated line tells how to see the original`() {
        assertThat(CallCaptionsFooter.resolve(listOf(line("EN", "FR")))).isEqualTo(CallCaptionsFooter.TouchForOriginal("EN → FR"))
    }

    @Test
    fun `one pair of languages is named once, whatever the originals around it say`() {
        val lines = listOf(line("EN", "FR"), line("EN", "FR"), line())
        assertThat(CallCaptionsFooter.resolve(lines)).isEqualTo(CallCaptionsFooter.TouchForOriginal("EN → FR"))
    }

    @Test
    fun `a translation awaited speaks before any pair`() {
        val lines = listOf(line("ES", "FR"), line("EN", awaitingUntilMs = 9_000))
        assertThat(CallCaptionsFooter.resolve(lines)).isEqualTo(CallCaptionsFooter.Translating("EN"))
    }

    @Test
    fun `several pairs of languages are counted once, not named`() {
        val lines = listOf(line("ES", "FR"), line("EN", "FR"), line("EN", "FR"))
        assertThat(CallCaptionsFooter.resolve(lines)).isEqualTo(CallCaptionsFooter.TranslatedLanguages(count = 3))
    }

    @Test
    fun `an origin label alone says nothing in the foot`() {
        assertThat(CallCaptionsFooter.resolve(listOf(line("EN"), line("EN")))).isEqualTo(CallCaptionsFooter.None)
    }

    @Test
    fun `no line says nothing`() {
        assertThat(CallCaptionsFooter.resolve(emptyList())).isEqualTo(CallCaptionsFooter.None)
    }

    /**
     * #17964 · P13.9 — the foot of the journal open in the pill, next to the « Journal » that closes it: the foot of the
     * captions, without a wait — the journal draws none. Vectors shared with iOS `CallCaptionsFooter.journal(lines:)`.
     */
    @Test
    fun `the foot of the journal says the pair and never a waiting translation`() {
        assertThat(CallCaptionsFooter.journal(listOf(line("EN", "FR")))).isEqualTo(CallCaptionsFooter.TouchForOriginal("EN → FR"))
        assertThat(CallCaptionsFooter.journal(listOf(line("EN", awaitingUntilMs = 9_000)))).isEqualTo(CallCaptionsFooter.None)
        assertThat(CallCaptionsFooter.journal(emptyList())).isEqualTo(CallCaptionsFooter.None)
    }

    /** U2.9 — in group full screen the pill is stowed with the controls: only the captions glass, without its base row, stays. */
    @Test
    fun `the full screen keeps the pill only when it carries the captions alone`() {
        assertThat(CallPillText.CaptionsAlone.isOnStage(isStageFullScreen = true)).isTrue()
        assertThat(CallPillText.None.isOnStage(isStageFullScreen = true)).isFalse()
        assertThat(CallPillText.Captions.isOnStage(isStageFullScreen = true)).isFalse()
        assertThat(CallPillText.Journal.isOnStage(isStageFullScreen = true)).isFalse()
    }

    @Test
    fun `a stage that is not full screen always keeps the pill`() {
        CallPillText.entries.forEach { assertThat(it.isOnStage(isStageFullScreen = false)).isTrue() }
    }

    @Test
    fun `in full screen with the captions on the pill resolves to the captions alone, and without them to nothing`() {
        assertThat(CallPillText.resolve(isCaptionsEnabled = true, layer = CallScreenLayer.Idle, isChromeRevealed = false).isOnStage(isStageFullScreen = true)).isTrue()
        assertThat(CallPillText.resolve(isCaptionsEnabled = false, layer = CallScreenLayer.Idle, isChromeRevealed = false).isOnStage(isStageFullScreen = true)).isFalse()
    }
}
