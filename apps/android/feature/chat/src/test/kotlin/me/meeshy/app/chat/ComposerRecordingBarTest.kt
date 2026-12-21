package me.meeshy.app.chat

import android.Manifest
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import com.google.common.truth.Truth.assertThat
import java.io.File
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.feedback.HapticKind
import me.meeshy.sdk.feedback.HapticSink
import me.meeshy.sdk.feedback.HapticSurfacing
import me.meeshy.sdk.model.ComposerClosure
import me.meeshy.sdk.model.composer.ComposerConfiguration
import me.meeshy.sdk.model.composer.ComposerOneLineGeometry
import me.meeshy.sdk.model.composer.ComposerVoiceBandLaw
import me.meeshy.sdk.model.composer.RecordingGestureTrack
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import me.meeshy.sdk.recording.AudioRecordingProviding
import me.meeshy.sdk.recording.AudioRecordingResult
import me.meeshy.ui.component.recording.COMPOSER_HOLD_CAPSULE_TAG
import me.meeshy.ui.component.recording.COMPOSER_VOICE_BAND_TAG
import me.meeshy.ui.haptics.LocalMeeshyHapticSink
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import me.meeshy.ui.R as UiR

/**
 * **Pendant une prise vocale, la ligne reste vivante** (section I de `docs/product/barre-de-saisie-une-ligne/README.md`,
 * jumeau iOS #21961, #24624, #24717 ; Android #24433) : maintenir le micro enregistre sous UNE plaque qui couvre la
 * bande et la rangée, relâcher envoie, glisser jusqu'au bord droit annule, glisser vers le haut verrouille ; toucher le
 * micro enregistre mains libres ; (+) reste (+) ; le champ reste libre ; Envoyer et Retour emportent la prise avec le
 * texte. L'ancienne plaque n'existe plus (I10).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ComposerRecordingBarTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun string(id: Int): String = RuntimeEnvironment.getApplication().getString(id)

    @Before
    fun grantMicrophone() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.RECORD_AUDIO)
    }

    /**
     * Une prise pilotée : elle démarre à [startsAt] secondes et y RESTE — le métronome de l'hôte ne la fait pas avancer,
     * pour que le seuil de 0,5 s se lise sur la valeur du témoin, jamais sur l'horloge virtuelle — et compte ce qu'on lui
     * a demandé. Finie, elle rend un VRAI fichier, comme l'enregistreur du dépôt.
     */
    private class ScriptedTake(private val startsAt: Double) : AudioRecordingProviding {
        override var session: VoiceRecordingSession = VoiceRecordingSession.idle()
        override var onInterrupted: ((AudioRecordingResult?) -> Unit)? = null
        var finished = 0
        var cancelled = 0

        override fun start(onStarted: (Boolean) -> Unit) {
            session = session.start().tick(startsAt)
            onStarted(true)
        }

        override fun tick(deltaSeconds: Double) = Unit

        override fun finish(onResult: (AudioRecordingResult?) -> Unit) {
            finished += 1
            val duration = session.elapsedSeconds
            session = session.stop().session
            val file = File.createTempFile("take", ".m4a").apply { writeBytes(byteArrayOf(1, 2, 3)) }
            onResult(AudioRecordingResult(file, duration, emptyList(), "audio/mp4"))
        }

        override fun cancel() {
            cancelled += 1
            session = session.cancel()
        }

        override fun abandon(onResult: (AudioRecordingResult?) -> Unit) = onResult(null)
    }

    /**
     * Le plateau de la passerelle (`ComposerTrayController.stageFile`) : la prise y entre EN PRÉPARATION — sa copie se
     * fait hors du fil principal —, et le témoin la dit prête quand il le veut. Chaque envoi relève l'état du plateau à
     * cet instant.
     */
    private class TrayGateway {
        var pieces by mutableIntStateOf(0)
        var preparing by mutableStateOf(false)
        val sends = mutableListOf<Sent>()

        fun stage(file: File) {
            file.delete()
            pieces += 1
            preparing = true
        }

        fun ready() {
            preparing = false
        }

        fun send() {
            sends += Sent(pieces = pieces, preparing = preparing)
        }
    }

    private data class Sent(val pieces: Int, val preparing: Boolean)

    private class HapticLog : HapticSink {
        val received = mutableListOf<Int>()
        override fun perform(feedbackConstant: Int) { received += feedbackConstant }
        val vibratedError: Boolean get() = HapticSurfacing.constantFor(HapticKind.ERROR, Build.VERSION.SDK_INT) in received
        val medium: Int get() = HapticSurfacing.constantFor(HapticKind.MEDIUM, Build.VERSION.SDK_INT)
    }

    @Composable
    private fun Composer(
        take: ScriptedTake,
        draft: String = "",
        onSend: () -> Unit = {},
        voiceAutoStart: Boolean = false,
        haptics: HapticSink? = null,
        configuration: ComposerConfiguration = ComposerConfiguration.CONVERSATION,
        tray: TrayGateway? = null,
        direction: LayoutDirection = LayoutDirection.Ltr,
        isEndToEnd: Boolean = false,
        closure: ComposerClosure? = null,
        affordances: ComposerAffordances = everything,
        onInteraction: () -> Unit = {},
    ) {
        MeeshyTheme(darkTheme = false) {
            CompositionLocalProvider(
                LocalMeeshyHapticSink provides haptics,
                LocalComposerVoiceRecorder provides { take },
                LocalLayoutDirection provides direction,
            ) {
                ChatComposer(
                    draft = draft, draftRevision = 0, isEditing = false,
                    // La porte de la passerelle (`ChatBottomBarHost`) : le texte suffit, même quand une pièce se prépare.
                    canSend = draft.isNotBlank() || (tray != null && tray.pieces > 0 && !tray.preparing),
                    affordances = affordances, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                    clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                    onDraftChange = {}, onPickLanguage = {}, onSend = { tray?.send(); onSend() }, onCancelEdit = {},
                    onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { file, _, _ -> file.delete() },
                    configuration = configuration,
                    voiceAutoStart = voiceAutoStart,
                    onStageVoiceFile = tray?.let { gateway -> gateway::stage },
                    hasPendingAttachments = (tray?.pieces ?: 0) > 0,
                    pendingAttachmentCount = tray?.pieces ?: 0,
                    pendingPreparing = tray?.preparing ?: false,
                    isEndToEnd = isEndToEnd,
                    closure = closure,
                    hostCallbacks = ComposerHostCallbacks(onAnyInteraction = onInteraction),
                )
            }
        }
    }

    private val mic get() = compose.onNodeWithContentDescription(string(R.string.chat_record_voice))

    private fun holdMic(take: ScriptedTake) {
        mic.performTouchInput { down(center) }
        compose.waitUntil(timeoutMillis = 5_000) { take.session.isRecording }
        compose.waitForIdle()
    }

    private fun recordHandsFree(take: ScriptedTake) {
        compose.waitUntil(timeoutMillis = 5_000) { take.session.isRecording }
        compose.waitForIdle()
    }

    private fun dp(value: Float): Float = value * compose.density.density

    @Test
    fun `I1 holding the mic records under ONE glass plate that covers the wave band and the row`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take) }

        holdMic(take)

        val plate = compose.onNodeWithTag(COMPOSER_HOLD_CAPSULE_TAG).getBoundsInRoot()
        assertThat((plate.bottom - plate.top).value)
            .isAtLeast(ComposerVoiceBandLaw.HEIGHT_DP + ComposerOneLineGeometry.SIDE_DOOR_DP)
        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_in_progress)).assertExists()
        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_slide_to_cancel)).assertExists()
        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_stop)).assertDoesNotExist()
    }

    @Test
    fun `I1 once the finger lets go hands-free, the wave band and the row come back from under the plate`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take) }
        holdMic(take)

        compose.onRoot().performTouchInput { moveBy(Offset(0f, -dp(RecordingGestureTrack.LOCK_DISTANCE_DP + 10f))) }
        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        compose.onNodeWithTag(COMPOSER_VOICE_BAND_TAG).assertIsDisplayed()
        compose.onNode(hasSetTextAction()).assertIsDisplayed()
    }

    @Test
    fun `I1 releasing a long enough hold sends the take`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take) }
        holdMic(take)

        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        assertThat(take.finished).isEqualTo(1)
        assertThat(take.cancelled).isEqualTo(0)
    }

    /** iOS `sendRecording` : l'hôte est prévenu de l'interaction, et l'envoi vibre une fois, d'un coup moyen. */
    @Test
    fun `I1 releasing a long enough hold tells the host and vibrates once, medium`() {
        val take = ScriptedTake(startsAt = 1.0)
        val haptics = HapticLog()
        var interactions = 0
        compose.setContent { Composer(take, haptics = haptics, onInteraction = { interactions += 1 }) }
        holdMic(take)
        haptics.received.clear()
        val before = interactions

        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        assertThat(haptics.received).containsExactly(haptics.medium)
        assertThat(interactions).isGreaterThan(before)
    }

    @Test
    fun `I8 Send during the take tells the host and vibrates once, medium`() {
        val take = ScriptedTake(startsAt = 1.0)
        val haptics = HapticLog()
        var interactions = 0
        compose.setContent { Composer(take, draft = "Salut", voiceAutoStart = true, haptics = haptics, onInteraction = { interactions += 1 }) }
        recordHandsFree(take)
        haptics.received.clear()
        val before = interactions

        compose.onNodeWithContentDescription(string(R.string.chat_send)).performClick()
        compose.waitForIdle()

        assertThat(haptics.received).containsExactly(haptics.medium)
        assertThat(interactions).isGreaterThan(before)
    }

    @Test
    fun `I1 sliding to the right edge cancels the take, and the release sends nothing`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take) }
        holdMic(take)

        compose.onRoot().performTouchInput { moveBy(Offset(width.toFloat(), 0f)) }
        compose.waitForIdle()
        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        assertThat(take.cancelled).isEqualTo(1)
        assertThat(take.finished).isEqualTo(0)
        assertThat(take.session.isRecording).isFalse()
        compose.onNodeWithTag(COMPOSER_HOLD_CAPSULE_TAG).assertDoesNotExist()
    }

    @Test
    fun `I1 right to left, the cancel hint sits at the end edge and sliding there cancels, the release sending nothing`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, direction = LayoutDirection.Rtl) }
        holdMic(take)

        val plate = compose.onNodeWithTag(COMPOSER_HOLD_CAPSULE_TAG).getBoundsInRoot()
        val hint = compose.onNodeWithContentDescription(string(UiR.string.composer_recording_slide_to_cancel)).getBoundsInRoot()
        assertThat(hint.right.value).isLessThan((plate.left.value + plate.right.value) / 2f)

        compose.onRoot().performTouchInput { moveBy(Offset(-width.toFloat(), 0f)) }
        compose.waitForIdle()
        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        assertThat(take.cancelled).isEqualTo(1)
        assertThat(take.finished).isEqualTo(0)
    }

    @Test
    fun `I1 right to left, sliding toward the start edge does not cancel, and the release sends`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, direction = LayoutDirection.Rtl) }
        holdMic(take)

        compose.onRoot().performTouchInput { moveBy(Offset(width.toFloat(), 0f)) }
        compose.waitForIdle()
        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        assertThat(take.cancelled).isEqualTo(0)
        assertThat(take.finished).isEqualTo(1)
    }

    @Test
    fun `I1 sliding up locks the take hands-free, and the stop square takes the red dot's place`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take) }
        holdMic(take)

        compose.onRoot().performTouchInput { moveBy(Offset(0f, -dp(RecordingGestureTrack.LOCK_DISTANCE_DP + 10f))) }
        compose.waitForIdle()
        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        assertThat(take.session.isRecording).isTrue()
        assertThat(take.finished).isEqualTo(0)
        assertThat(take.cancelled).isEqualTo(0)
        compose.onNodeWithTag(COMPOSER_HOLD_CAPSULE_TAG).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_stop)).assertIsDisplayed()
    }

    @Test
    fun `I2 touching the mic records hands-free, and the mic leaves the field`() {
        val take = ScriptedTake(startsAt = 0.0)
        compose.setContent { Composer(take) }

        mic.performClick()
        recordHandsFree(take)

        assertThat(take.finished).isEqualTo(0)
        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_stop)).assertIsDisplayed()
        mic.assertDoesNotExist()
    }

    @OptIn(ExperimentalTestApi::class)
    @Test
    fun `I2 a hardware keyboard reaches the mic, and Enter records hands-free`() {
        val take = ScriptedTake(startsAt = 0.0)
        compose.setContent { Composer(take) }

        mic.requestFocus().performKeyInput { pressKey(Key.Enter) }
        recordHandsFree(take)

        assertThat(take.finished).isEqualTo(0)
        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_stop)).assertIsDisplayed()
    }

    @OptIn(ExperimentalTestApi::class)
    @Test
    fun `I2 the centre of a D-pad on the focused mic records hands-free`() {
        val take = ScriptedTake(startsAt = 0.0)
        compose.setContent { Composer(take) }

        mic.requestFocus().performKeyInput { pressKey(Key.DirectionCenter) }
        recordHandsFree(take)

        assertThat(take.session.isRecording).isTrue()
    }

    @Test
    fun `I7 the stop square stops and attaches the take`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, voiceAutoStart = true) }
        recordHandsFree(take)

        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_stop)).performClick()
        compose.waitForIdle()

        assertThat(take.finished).isEqualTo(1)
    }

    @Test
    fun `the plus stays the plus during the take, no cross replaces it`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, voiceAutoStart = true) }
        recordHandsFree(take)

        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).assertExists()
        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_cancel)).assertDoesNotExist()
        assertThat(take.cancelled).isEqualTo(0)
        assertThat(take.session.isRecording).isTrue()
    }

    @Test
    fun `I5 during the take the long press of the plus is named for the photo library it opens, never the camera`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, voiceAutoStart = true) }
        recordHandsFree(take)

        val labels = compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true)
            .fetchSemanticsNode().config
            .getOrElse(SemanticsActions.CustomActions) { emptyList() }
            .map { it.label }

        assertThat(labels).contains(string(R.string.composer_recording_add_image))
        assertThat(labels).doesNotContain(string(R.string.composer_attach_camera))
    }

    @Test
    fun `I5 during the take the panel of the plus offers no camera, the camera would take the mic`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, voiceAutoStart = true) }
        recordHandsFree(take)

        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()

        compose.onNode(
            hasContentDescription(string(UiR.string.composer_drawer_tab_gallery)) and
                SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab),
        ).assertExists()
        compose.onNodeWithContentDescription(string(UiR.string.composer_attach_camera_tile)).assertDoesNotExist()
        assertThat(take.session.isRecording).isTrue()
    }

    @Test
    fun `I4 the field stays free during the take, with the placeholder Write`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, voiceAutoStart = true) }
        recordHandsFree(take)

        compose.onNode(hasSetTextAction()).assertIsDisplayed()
        compose.onNodeWithText(string(R.string.composer_recording_placeholder), useUnmergedTree = true).assertExists()
    }

    @Test
    fun `I6 without text or piece, Send appears during the take and sends the take alone once it is ready`() {
        val take = ScriptedTake(startsAt = 1.0)
        val tray = TrayGateway()
        compose.setContent { Composer(take, voiceAutoStart = true, tray = tray) }
        recordHandsFree(take)

        compose.onNodeWithContentDescription(string(R.string.chat_send)).performClick()
        compose.waitForIdle()

        assertThat(take.finished).isEqualTo(1)
        assertCarriedOnceReady(tray)
    }

    /**
     * I8 : la prise part AVEC le texte, et seulement une fois en place. Le texte rend l'envoi possible pendant que la
     * prise se prépare encore : partir à cet instant, c'est un envoi que le contrôleur refuse en silence (une pièce se
     * prépare), et la prise reste au plateau.
     */
    private fun assertCarriedOnceReady(tray: TrayGateway) {
        assertThat(tray.pieces).isEqualTo(1)
        assertThat(tray.sends).isEmpty()

        tray.ready()
        compose.waitForIdle()

        assertThat(tray.sends).containsExactly(Sent(pieces = 1, preparing = false))
    }

    @Test
    fun `I6 I8 with text, Send appears during the take and carries the take with the text once it is ready`() {
        val take = ScriptedTake(startsAt = 1.0)
        val tray = TrayGateway()
        compose.setContent { Composer(take, draft = "Salut", voiceAutoStart = true, tray = tray) }
        recordHandsFree(take)

        compose.onNodeWithContentDescription(string(R.string.chat_send)).performClick()
        compose.waitForIdle()

        assertThat(take.finished).isEqualTo(1)
        assertCarriedOnceReady(tray)
    }

    @Test
    fun `I8 the keyboard send key during the take carries the take with the text once it is ready`() {
        val take = ScriptedTake(startsAt = 1.0)
        val tray = TrayGateway()
        compose.setContent { Composer(take, draft = "Salut", voiceAutoStart = true, tray = tray) }
        recordHandsFree(take)

        compose.onNode(hasSetTextAction()).performImeAction()
        compose.waitForIdle()

        assertThat(take.finished).isEqualTo(1)
        assertCarriedOnceReady(tray)
    }

    @Test
    fun `I1 I8 releasing the held mic with text sends the take with the text once it is ready`() {
        val take = ScriptedTake(startsAt = 1.0)
        val tray = TrayGateway()
        compose.setContent { Composer(take, draft = "Salut", tray = tray) }
        holdMic(take)

        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        assertThat(take.finished).isEqualTo(1)
        assertCarriedOnceReady(tray)
    }

    @Test
    fun `I1 releasing the held mic without text sends the take alone once it is ready`() {
        val take = ScriptedTake(startsAt = 1.0)
        val tray = TrayGateway()
        compose.setContent { Composer(take, tray = tray) }
        holdMic(take)

        compose.onRoot().performTouchInput { up() }
        compose.waitForIdle()

        assertCarriedOnceReady(tray)
    }

    @Test
    fun `I11 under the minimum the keyboard send key vibrates and the take keeps running`() {
        val take = ScriptedTake(startsAt = 0.0)
        val haptics = HapticLog()
        compose.setContent { Composer(take, draft = "Salut", voiceAutoStart = true, haptics = haptics) }
        recordHandsFree(take)

        compose.onNode(hasSetTextAction()).performImeAction()
        compose.waitForIdle()

        assertThat(take.finished).isEqualTo(0)
        assertThat(take.session.isRecording).isTrue()
        assertThat(haptics.vibratedError).isTrue()
    }

    /**
     * Le composeur se FERME pendant la prise (la conversation se termine, l'E2EE la ferme sur Android) : l'avis dit que
     * rien ne part, donc la ligne ne rouvre ni champ, ni @, ni baguette, ni photothèque, ni Envoyer ; seuls la bande
     * (compteur, ■) et × restent, pour finir ou jeter la prise.
     */
    private fun assertOnlyBandAndCrossAboveTheNotice(take: ScriptedTake, notice: Int) {
        compose.onNodeWithText(string(notice)).assertIsDisplayed()
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.chat_send)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.chat_record_voice)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_stop)).assertIsDisplayed()

        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_cancel)).performClick()
        compose.waitForIdle()

        assertThat(take.cancelled).isEqualTo(1)
    }

    @Test
    fun `a take running when the end-to-end closure arrives keeps only the band and the cross above the notice`() {
        val take = ScriptedTake(startsAt = 1.0)
        var endToEnd by mutableStateOf(false)
        compose.setContent { Composer(take, draft = "Salut", voiceAutoStart = true, isEndToEnd = endToEnd) }
        recordHandsFree(take)

        endToEnd = true
        compose.waitForIdle()

        assertOnlyBandAndCrossAboveTheNotice(take, R.string.chat_composer_end_to_end)
    }

    @Test
    fun `a take running when the conversation ends keeps only the band and the cross above the notice`() {
        val take = ScriptedTake(startsAt = 1.0)
        var closure by mutableStateOf<ComposerClosure?>(null)
        compose.setContent { Composer(take, draft = "Salut", voiceAutoStart = true, closure = closure) }
        recordHandsFree(take)

        closure = ComposerClosure.ENDED
        compose.waitForIdle()

        assertOnlyBandAndCrossAboveTheNotice(take, R.string.chat_composer_closed)
    }

    @Test
    fun `Leave a message does not start a take in a closed composer`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, voiceAutoStart = true, closure = ComposerClosure.ENDED) }
        compose.waitForIdle()

        assertThat(take.session.isRecording).isFalse()
        compose.onNodeWithText(string(R.string.chat_composer_closed)).assertIsDisplayed()
    }

    @Test
    fun `Leave a message does not start a take when the voice is not offered`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, voiceAutoStart = true, affordances = ComposerAffordances.TEXT_ONLY) }
        compose.waitForIdle()

        assertThat(take.session.isRecording).isFalse()
    }

    /** Ne pas offrir le vocal ne FERME pas la barre : un tête-à-tête chiffré en texte seul garde son champ, sans l'avis. */
    @Test
    fun `a composer that does not offer the voice keeps its field and says nothing is closed`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, affordances = ComposerAffordances.TEXT_ONLY) }
        compose.waitForIdle()

        compose.onNode(hasSetTextAction()).assertIsDisplayed()
        compose.onNodeWithText(string(R.string.chat_composer_closed)).assertDoesNotExist()
    }

    @Test
    fun `I10 the old plate and its three buttons are gone`() {
        val take = ScriptedTake(startsAt = 1.0)
        compose.setContent { Composer(take, voiceAutoStart = true) }
        recordHandsFree(take)

        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_send)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(UiR.string.composer_recording_stop_and_attach)).assertDoesNotExist()
    }
}
