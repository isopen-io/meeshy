package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * #19701 — l'appel réduit a UNE forme flottante, la vignette, et deux pas : la capsule puis la vignette. La vignette se
 * monte APRÈS la navigation et les bannières (donc au-dessus de ce qui se voit) et ne porte aucun bouton d'appel (#19696),
 * ni texte (#24128).
 */
class CallVignetteWiringTest {
    private fun source(path: String): String = File(path).readText()
    private val app = source("src/main/kotlin/me/meeshy/app/navigation/MeeshyApp.kt")
    private val vignette = source("../feature/calls/src/main/kotlin/me/meeshy/app/calls/CallVignette.kt")
    private val place = source("../feature/calls/src/main/kotlin/me/meeshy/app/calls/CallVignettePlace.kt")
    private val pinch = source("../feature/calls/src/main/kotlin/me/meeshy/app/calls/CallVignettePinch.kt")

    /**
     * #26108 — la vignette et ses porteurs d'état : un interdit qui ne lirait que `CallVignette.kt` laisserait passer ce
     * qu'on déplacerait dans un porteur. Les interdits lisent toute la famille `CallVignette*.kt`.
     */
    private val vignetteFamily = File("../feature/calls/src/main/kotlin/me/meeshy/app/calls")
        .listFiles { file -> file.name.startsWith("CallVignette") && file.name.endsWith(".kt") }
        .orEmpty()
        .sortedBy { it.name }
        .joinToString("\n") { it.readText() }

    @Test
    fun `the forbidden reads cover the vignette and every state holder it composes (#26108)`() {
        listOf("fun CallVignetteLayer(", "class CallVignetteArbiter(", "class CallVignettePlace(", "class CallVignettePinch",
            "class CallVignetteBandPush(", "class CallVignetteEdge(").forEach {
            assertWithMessage("la famille lue porte : $it").that(vignetteFamily).contains(it)
        }
    }

    @Test
    fun `one reduced form at a time, decided by the pure presence law (#24160)`() {
        val reduced = source("src/main/kotlin/me/meeshy/app/navigation/ReducedCall.kt")
        assertThat(reduced).contains("CallReducedPresence.resolve(")
        assertThat(reduced).contains("CallReducedForm.reducedMode(isVideo)")
        assertThat(app).contains("val showsCallPill = reducedCall.presence == CallReducedPresence.Pill")
        assertThat(source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallFarewell.kt"))
            .contains("val vignetteShown = reducedCall.presence == CallReducedPresence.Vignette")
        assertThat(source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallFarewell.kt"))
            .contains("if (vignetteShown || farewell.shown) {")
    }

    @Test
    fun `the vignette pushed to the top becomes the pill, the pulled pill the vignette (#24160)`() {
        val host = source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallPillHost.kt")
        assertThat(host).contains("onDock = { reducedCall.choose(CallReducedShape.Pill) },")
        assertThat(host).contains("CallPillPull(")
        assertThat(host).contains("CallReducedForm.UNDOCKED_VERTICAL_FRACTION")
    }

    @Test
    fun `the edge pill holds across the reduced call and returns to the vignette on reopen (#24349)`() {
        val reduced = source("src/main/kotlin/me/meeshy/app/navigation/ReducedCall.kt")
        assertThat(reduced).contains("onEdge = it.onEdge")
        assertThat(reduced).contains("CallVignettePlacement(trailing, fraction, onEdge)")
        assertWithMessage("la fin la dit encore sur la pilule").that(reduced)
            .contains("if (!isReduced && !ended) onEdge = false")
    }

    @Test
    fun `the system picture in picture covers the app outside the video call screen (#24156)`() {
        val pipAt = app.indexOf("CallSystemPipHost(callViewModel, onCallScreen)")
        assertThat(pipAt).isGreaterThan(-1)
        // La fenêtre flottante ne montre que l'appel : aucun calque de l'app ne se pose par-dessus sa carte.
        listOf("OnboardingHost(", "VisitorContentHost(", "OverlayHost()", "LoggingOutVeil(").forEach { layer ->
            assertWithMessage("après $layer").that(pipAt).isGreaterThan(app.indexOf(layer))
        }
    }

    @Test
    fun `the vignette is mounted above the navigation and the in-app banners`() {
        val vignetteAt = app.indexOf("CallReducedVignetteHost(reducedCall")
        assertWithMessage("après la navigation").that(vignetteAt).isGreaterThan(app.indexOf("NavHost("))
        assertWithMessage("après la bannière in-app").that(vignetteAt).isGreaterThan(app.indexOf("NotificationBannerHost("))
    }

    @Test
    fun `the vignette carries no call control and no text, only images and icons (#24128)`() {
        listOf("onToggleMute", "onToggleSpeaker", "onHangUp", "IconButton").forEach {
            assertWithMessage("aucun bouton : $it").that(vignetteFamily).doesNotContain(it)
        }
        assertWithMessage("ni nom ni durée écrits").that(vignetteFamily).doesNotContain("pillStatusLine(")
        assertWithMessage("ni nom ni durée écrits").that(vignetteFamily).doesNotContain("CallReducedCaption.caption(")
        assertThat(vignette).contains("CallReducedFrame.resolve(")
        assertThat(place).contains("CallVignetteGlide.landing(")
    }

    @Test
    fun `the vignette reads no link state, so a reduced call never contradicts the full screen (#24308, #25891)`() {
        val host = source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallPillHost.kt")
        val vignetteHost = host.substring(host.indexOf("internal fun MinimizedCallVignette("))
        val frame = source("../core/model/src/main/kotlin/me/meeshy/sdk/model/call/CallReducedFrame.kt")
        listOf("signalingDegraded", "networkLost", "connectionQuality").forEach {
            assertWithMessage("l'hôte de la vignette ne lit pas : $it").that(vignetteHost).doesNotContain(it)
            assertWithMessage("la vignette ne reçoit pas : $it").that(vignetteFamily).doesNotContain(it)
        }
        listOf("isReconnecting", "isSignalingDegraded", "isPeerReconnecting", "isNetworkLost").forEach {
            assertWithMessage("la vignette ne décide rien du lien : $it").that(frame).doesNotContain(it)
        }
    }

    @Test
    fun `the vignette host hands over my camera and the stop of my share, the pill's own (#24128)`() {
        val host = source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallPillHost.kt")
        assertThat(host).contains("selfVideo = localTrack?.let")
        assertThat(host).contains("isSharingScreen = share.phase == CallScreenSharePhase.Sharing")
        assertThat(host).contains("onStopScreenShare = screenShare::stop")
        assertThat(vignette).contains("R.string.call_reduced_stop_share")
        assertThat(vignette).contains("R.string.call_reduced_sharing_a11y")
    }

    @Test
    fun `the vignette is resizable by pinch and by a TalkBack action (#24472)`() {
        val gestures = source("../feature/calls/src/main/kotlin/me/meeshy/app/calls/CallVignetteGestures.kt")
        val sizeUi = source("../feature/calls/src/main/kotlin/me/meeshy/app/calls/CallVignetteSizeUi.kt")
        assertThat(gestures).contains("calculateZoom()")
        assertThat(pinch).contains("CallVignetteSize.nextTier(")
        assertThat(vignette).contains("customActions = sizeActions")
        assertThat(sizeUi).contains("CustomAccessibilityAction(")
        assertThat(vignetteFamily).doesNotContain("VIGNETTE_WIDTH")
    }

    @Test
    fun `the pinch is never restarted by the size it changes (#24472)`() {
        assertWithMessage("le détecteur ne se relance pas à chaque taille interpolée").that(vignette).contains(".pointerInput(Unit)")
        assertThat(vignetteFamily).doesNotContain("pointerInput(bounds")
    }

    @Test
    fun `the chosen size holds for the whole call, across a reopen (#24472)`() {
        val host = source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallPillHost.kt")
        assertThat(app).contains("callVignetteTier by rememberSaveable { mutableStateOf(CallVignetteTier.SMALL) }")
        assertThat(app).contains("callVignetteTier) { callVignetteTier = it }")
        assertThat(host).contains("sizeTier = sizeTier")
        assertThat(host).contains("onSizeTierChange = onTierChange")
        assertWithMessage("la taille ne vit pas dans la vignette, qui quitte la composition à la réouverture")
            .that(vignetteFamily).doesNotContain("var tierIndex")
    }

    @Test
    fun `the vignette that ends keeps its place, says the end, then resorbs (#24395)`() {
        val farewell = source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallFarewell.kt")
        val host = source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallPillHost.kt")
        assertThat(farewell).contains("CallReducedEnding.keepsFarewell(wasShowing, vignetteShown, ended, endProposes)")
        assertThat(farewell).contains("delay(CallReducedEnding.HOLD_MILLIS)")
        assertThat(farewell).contains("CallReducedEnding.exitMillis(reduceMotion)")
        assertWithMessage("la remise à zéro de l'appel réduit lit la tenue de ENDED que la loi d'adieu respecte, pas une copie")
            .that(farewell).contains("CALL_ENDED_MINIMISED_SETTLE_MS: Long = CallStatusLabelLaw.ENDED_AUTO_DISMISS_MILLIS")
        assertThat(host).contains("farewell = farewell?.let { CallVignetteFarewell(callState.endReason, callState.durationLabel, it.leaving) }")
        assertThat(vignette).contains("CallReducedEnding.motive(it.reason)")
        assertThat(vignette).contains("callVignetteResorbs(")
    }

    @Test
    fun `a minimised end that proposes reopens the end screen once, otherwise settles (25692)`() {
        val farewell = source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallFarewell.kt")
        assertThat(farewell).contains("if (!reopened && endProposes()) {")
        assertThat(farewell).contains("endProposes = { callViewModel.endProposes() },")
        assertThat(farewell).contains("onReopen = { navController.navigate(CallRoute.reopen(callViewModel.activeConfig)) { launchSingleTop = true } },")
        assertThat(farewell).contains("val endProposes = callStatus == CallStatus.ENDED && callViewModel.endProposes()")
        assertThat(app).contains("SettleEndedMinimisedCall(callStatus, onCallScreen, callViewModel, navController)")
    }

    @Test
    fun `the vignette host claims the banner relay of this call, and draws the peer on a texture (24402)`() {
        val host = source("src/main/kotlin/me/meeshy/app/navigation/MinimizedCallPillHost.kt")
        assertThat(host).contains(
            "arrival = CallBannerAnswerMorph.accepts(CallBannerAnswerHandoff.arrival, callViewModel.activeConfig.callId)",
        )
        assertThat(host).contains("CallVignettePeerVideo(live, callViewModel.eglBaseContext, modifier)")
    }
}
