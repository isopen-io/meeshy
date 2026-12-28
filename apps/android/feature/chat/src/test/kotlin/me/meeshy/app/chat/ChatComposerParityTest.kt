package me.meeshy.app.chat

import android.Manifest
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertWidthIsAtLeast
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.ui.R as UiR
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.feedback.HapticKind
import me.meeshy.sdk.feedback.HapticSink
import me.meeshy.sdk.feedback.HapticSurfacing
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.composer.ComposerConfiguration
import me.meeshy.sdk.model.composer.ComposerOneLineLayout
import me.meeshy.sdk.model.composer.ComposerPanelHeightLaw
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import me.meeshy.sdk.recording.AudioRecordingProviding
import me.meeshy.sdk.recording.AudioRecordingResult
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.ui.component.composer.ComposerStickerPick
import me.meeshy.ui.component.composer.ComposerStickerPage
import me.meeshy.ui.component.composer.LANGUAGE_PILL_END_MARGIN
import me.meeshy.ui.component.composer.LocalComposerStickerPage
import me.meeshy.ui.component.composer.rememberComposerLanguagePillWidthDp
import me.meeshy.ui.haptics.LocalMeeshyHapticSink
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The composer's doors on its one line (iOS planche of 2026-12-17), and what each gesture asks of the host. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatComposerParityTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    @Composable
    private fun Composer(
        affordances: ComposerAffordances = everything,
        slowMode: SlowModeState = SlowModeState.UNTHROTTLED,
        draft: String = "",
        onSend: () -> Unit = {},
        foldable: Boolean = false,
        startsMinimized: Boolean = false,
        onMinimizedChange: (Boolean) -> Unit = {},
        isEditing: Boolean = false,
        replyBanner: ComposerReplyBanner? = null,
        effects: MessageEffects = MessageEffects(),
        onToggleEffect: (Long) -> Unit = {},
        onSelectEphemeralChoice: (EphemeralChoice?) -> Unit = {},
        onDraftChange: (String) -> Unit = {},
        offersMentions: Boolean = false,
        onPanelOpenChange: (Boolean) -> Unit = {},
        configuration: ComposerConfiguration = ComposerConfiguration.CONVERSATION,
        haptics: HapticSink? = null,
        voiceAutoStart: Boolean = false,
        stickerPage: ComposerStickerPage? = null,
        onSendSticker: ((ComposerStickerPick) -> Unit)? = null,
    ) {
        MeeshyTheme(darkTheme = false) {
            CompositionLocalProvider(LocalMeeshyHapticSink provides haptics, LocalComposerStickerPage provides stickerPage) { ChatComposer(
                draft = draft, draftRevision = 0, canSend = draft.isNotBlank(), isEditing = isEditing,
                affordances = affordances, slowMode = slowMode, replyBanner = replyBanner,
                clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                onDraftChange = onDraftChange, onPickLanguage = {}, onSend = onSend, onCancelEdit = {},
                onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                foldable = foldable, startsMinimized = startsMinimized, onMinimizedChange = onMinimizedChange,
                editingOriginalText = if (isEditing) "Ancien texte" else null,
                effects = effects, onToggleEffect = onToggleEffect, onSelectEphemeralChoice = onSelectEphemeralChoice,
                offersMentions = offersMentions,
                onPanelOpenChange = onPanelOpenChange,
                configuration = configuration,
                voiceAutoStart = voiceAutoStart,
                onSendSticker = onSendSticker,
            ) }
        }
    }

    /** Une prise déjà assez longue pour partir dès qu'elle commence : la pastille d'envoi est armée. */
    private class SendableTake : AudioRecordingProviding {
        override var session: VoiceRecordingSession = VoiceRecordingSession.idle()
        override var onInterrupted: ((AudioRecordingResult?) -> Unit)? = null
        var finished = 0

        override fun start(onStarted: (Boolean) -> Unit) {
            session = session.start().tick(VoiceRecordingSession.MINIMUM_SENDABLE_SECONDS + 1.0)
            onStarted(true)
        }

        override fun tick(deltaSeconds: Double) {
            session = session.tick(deltaSeconds)
        }

        override fun finish(onResult: (AudioRecordingResult?) -> Unit) {
            finished += 1
            session = session.stop().session
            onResult(null)
        }

        override fun cancel() {
            session = session.cancel()
        }

        override fun abandon(onResult: (AudioRecordingResult?) -> Unit) = onResult(null)
    }

    /** Ce que la barre a fait vibrer : le témoin d'une vibration d'erreur. */
    private class HapticLog : HapticSink {
        val received = mutableListOf<Int>()
        override fun perform(feedbackConstant: Int) { received += feedbackConstant }
        val vibratedError: Boolean get() = HapticSurfacing.constantFor(HapticKind.ERROR, Build.VERSION.SDK_INT) in received
    }

    private fun customActionLabels(description: String): List<String> =
        compose.onNodeWithContentDescription(description).fetchSemanticsNode().config
            .getOrElse(SemanticsActions.CustomActions) { emptyList() }
            .map { it.label }

    private fun runCustomAction(description: String, label: String) {
        val action = compose.onNodeWithContentDescription(description).fetchSemanticsNode().config[SemanticsActions.CustomActions]
            .first { it.label == label }
        compose.runOnUiThread { action.action() }
        compose.waitForIdle()
    }

    @Test
    fun `a read-only guest sees the lock notice and no input`() {
        compose.setContent { Composer(affordances = everything.copy(canSendText = false)) }
        compose.onNodeWithText(string(R.string.chat_composer_read_only)).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_send)).assertDoesNotExist()
    }

    @Test
    fun `slow mode shows the countdown above the field`() {
        compose.setContent {
            Composer(slowMode = SlowModeState(isActive = true, canSend = false, remainingSeconds = 7), draft = "x")
        }
        compose.onNodeWithText(string(R.string.chat_slow_mode_wait, 7)).assertIsDisplayed()
    }

    @Test
    fun `the field, the attach door and the effects door are present`() {
        compose.setContent { Composer() }
        compose.onNode(hasSetTextAction()).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open)).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).assertIsDisplayed()
    }

    @Test
    fun `the send door sends a non-blank draft`() {
        var sent = 0
        compose.setContent { Composer(draft = "Bonjour", onSend = { sent += 1 }) }
        compose.onNodeWithContentDescription(string(R.string.chat_send)).performClick()
        assertThat(sent).isEqualTo(1)
    }

    @Test
    fun `minimize from the plus folds the bar into a bubble that unfolds it back`() {
        compose.setContent { Composer(foldable = true) }
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).assertDoesNotExist()
        runCustomAction(string(R.string.chat_attach_open), string(R.string.composer_reduce))
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).assertIsDisplayed()
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).performClick()
        compose.waitForIdle()
        compose.onNode(hasSetTextAction()).assertIsDisplayed()
    }

    @Test
    fun `no chevron sits on the line, and the plus only minimizes a foldable bar`() {
        compose.setContent { Composer(foldable = false) }
        assertThat(customActionLabels(string(R.string.chat_attach_open))).doesNotContain(string(R.string.composer_reduce))
        assertThat(customActionLabels(string(R.string.chat_attach_open))).contains(string(R.string.composer_attach_camera))
    }

    @Test
    fun `the send button minimizes too once there is something to send`() {
        compose.setContent { Composer(foldable = true, draft = "Bonjour") }
        assertThat(customActionLabels(string(R.string.chat_send))).contains(string(R.string.composer_reduce))
    }

    @Test
    fun `a bar left folded in this conversation opens folded`() {
        compose.setContent { Composer(foldable = true, startsMinimized = true) }
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).assertIsDisplayed()
        compose.onNode(hasSetTextAction()).assertDoesNotExist()
    }

    @Test
    fun `folding then unfolding reports each state to remember it`() {
        val reported = mutableListOf<Boolean>()
        compose.setContent { Composer(foldable = true, onMinimizedChange = { reported += it }) }
        runCustomAction(string(R.string.chat_attach_open), string(R.string.composer_reduce))
        compose.onNodeWithContentDescription(string(R.string.composer_unfold)).performClick()
        compose.waitForIdle()
        assertThat(reported.last()).isFalse()
        assertThat(reported).contains(true)
    }

    @Test
    fun `the wand opens its menu and blur checks in place`() {
        val toggled = mutableListOf<Long>()
        compose.setContent { Composer(onToggleEffect = { toggled += it }) }
        compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).assertIsDisplayed()
        compose.onNodeWithText(string(R.string.chat_effect_blurred)).performClick()
        assertThat(toggled).containsExactly(MessageEffectFlags.BLURRED)
        compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).assertIsDisplayed()
    }

    @Test
    fun `checking ephemeral arms fifteen seconds and shows its duration bar`() {
        val chosen = mutableListOf<EphemeralChoice?>()
        compose.setContent { Composer(onSelectEphemeralChoice = { chosen += it }) }
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        compose.onNodeWithText(string(R.string.composer_wand_ephemeral)).performClick()
        assertThat(chosen).containsExactly(EphemeralChoice.Duration(EphemeralDuration.FIFTEEN_SECONDS))
    }

    @Test
    fun `an armed ephemeral keeps its duration bar above the open menu`() {
        val armed = MessageEffects(flags = MessageEffectFlags.EPHEMERAL)
        compose.setContent { Composer(effects = armed) }
        compose.onNodeWithTag(EPHEMERAL_RAIL_TAG).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        compose.onNodeWithTag(EPHEMERAL_RAIL_TAG).assertIsDisplayed()
    }

    @Test
    fun `while editing the check saves the changes and the wand steps aside`() {
        var saved = 0
        compose.setContent { Composer(isEditing = true, draft = "Nouveau texte", onSend = { saved += 1 }) }
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_save_edit)).performClick()
        assertThat(saved).isEqualTo(1)
    }

    @Test
    fun `the mention door writes the at sign into the draft`() {
        val drafts = mutableListOf<String>()
        compose.setContent { Composer(offersMentions = true, onDraftChange = { drafts += it }) }
        compose.onNodeWithContentDescription(string(R.string.composer_mention_door)).performClick()
        assertThat(drafts.last()).isEqualTo("@")
    }

    @Test
    fun `a host that does not serve mentions shows no mention door`() {
        compose.setContent { Composer(offersMentions = false) }
        compose.onNodeWithContentDescription(string(R.string.composer_mention_door)).assertDoesNotExist()
    }

    @Test
    fun `the emoji door opens the rail, whose emoji lands in the draft`() {
        val drafts = mutableListOf<String>()
        compose.setContent { Composer(onDraftChange = { drafts += it }) }
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_emoji_door)).performClick()
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertIsDisplayed()
        compose.onNodeWithText("👍").performClick()
        assertThat(drafts.last()).isEqualTo("👍")
    }

    @Test
    fun `selecting inside the draft is not typing, the host hears only what changes the text`() {
        val drafts = mutableListOf<String>()
        compose.setContent { Composer(draft = "Bonjour à tous", onDraftChange = { drafts += it }) }
        compose.onNode(hasSetTextAction()).performSemanticsAction(SemanticsActions.SetSelection) { it(0, 7, true) }
        compose.waitForIdle()
        assertThat(drafts).isEmpty()
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun `the camera door keeps a 44 dp target like iOS`() {
        compose.setContent { Composer() }
        listOf(R.string.composer_attach_camera).forEach { door ->
            compose.onNodeWithContentDescription(string(door))
                .assertWidthIsAtLeast(44.dp)
                .assertHeightIsAtLeast(44.dp)
        }
    }

    @Test
    @Config(qualifiers = "w411dp-h891dp")
    fun `#24429 while editing nothing joins the message, so neither (+) nor the camera door is offered`() {
        compose.setContent { Composer(isEditing = true, draft = "Salut") }
        compose.onNode(hasSetTextAction()).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_attach_camera)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_save_edit)).assertIsDisplayed()
    }

    @Test
    fun `#24429 starting an edit closes an open attachment drawer and tells the host`() {
        var editing by mutableStateOf(false)
        val reports = mutableListOf<Boolean>()
        compose.setContent { Composer(isEditing = editing, draft = "Salut", onPanelOpenChange = { reports += it }) }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        assertThat(reports.last()).isTrue()
        editing = true
        compose.waitForIdle()
        assertThat(reports.last()).isFalse()
        compose.onNodeWithContentDescription(string(R.string.composer_show_keyboard), substring = true).assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp")
    fun `#24429 on a 360 dp phone the text keeps room to type and every door keeps its target, at rest and focused, then the language joins the text`() {
        var draft by mutableStateOf("")
        compose.setContent { Composer(offersMentions = true, draft = draft, onDraftChange = { draft = it }) }
        assertLineFits(LINE_DOORS)
        compose.onNodeWithContentDescription(string(R.string.composer_attach_camera)).assertIsDisplayed()
        compose.onNode(hasSetTextAction()).requestFocus()
        compose.waitForIdle()
        assertLineFits(LINE_DOORS)
        // Un texte pose la langue et Envoyer : la ligne étroite cède ses portes redondantes, jamais la place d'écrire (#26317).
        compose.onNode(hasSetTextAction()).performTextInput("Oui")
        compose.waitForIdle()
        assertLineFits(emptyList())
        compose.onNodeWithContentDescription(string(me.meeshy.ui.R.string.composer_language)).assertIsDisplayed()
    }

    /** Chaque porte attendue est d'abord PRÉSENTE : un témoin qui mesure zéro nœud ne garde rien. */
    private fun assertLineFits(doors: List<Int>) {
        compose.onNode(hasSetTextAction()).assertWidthIsAtLeast(ComposerOneLineLayout.MIN_TEXT_DP.dp)
        doors.forEach { door ->
            val nodes = compose.onAllNodesWithContentDescription(string(door))
            assertThat(nodes.fetchSemanticsNodes()).isNotEmpty()
            nodes.fetchSemanticsNodes().indices.forEach { index ->
                nodes[index].assertIsDisplayed().assertWidthIsAtLeast(44.dp).assertHeightIsAtLeast(44.dp)
            }
        }
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp")
    fun `#24429 G5 #25394 on a 360 dp phone the camera stays beside the field at rest, and the Camera chip of the Gallery opens the camera`() {
        compose.setContent { Composer(offersMentions = true) }
        compose.onNodeWithContentDescription(string(R.string.composer_attach_camera)).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        // La porte caméra posée à côté du champ porte le même nom que la puce : on vise la puce du panneau.
        compose.onNode(hasContentDescription(string(UiR.string.composer_attach_camera_tile)) and !hasAnyAncestor(hasTestTag(COMPOSER_BESIDE_TAG)))
            .assertIsDisplayed().performClick()
        compose.waitForIdle()
        // Le viseur s'ouvre en fenêtre, puis demande la permission Caméra dans un LaunchedEffect : sa feuille d'explication
        // est une SECONDE fenêtre, présente ou non au moment de l'assertion (#24952). « Exactement une » rendait le
        // témoin vert une fois sur deux ; ce qu'il garde est qu'au moins une fenêtre de caméra s'ouvre.
        assertThat(compose.onAllNodes(isDialog()).fetchSemanticsNodes()).isNotEmpty()
    }

    @Test
    fun `#24556 a short text keeps the mic in the field`() {
        compose.setContent { Composer(draft = "Salut") }
        compose.onNodeWithContentDescription(string(R.string.chat_record_voice)).assertIsDisplayed()
    }

    @Test
    fun `#24556 past twelve characters the mic leaves the field`() {
        compose.setContent { Composer(draft = "Salut, ça va bien ?") }
        compose.onNodeWithContentDescription(string(R.string.chat_record_voice)).assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp")
    fun `#24429 on a 360 dp phone typing the first letter keeps the mic in the field and the wand above the plus`() {
        compose.setContent {
            var text by remember { mutableStateOf("") }
            Composer(offersMentions = true, draft = text, onDraftChange = { text = it })
        }
        compose.onNode(hasSetTextAction()).requestFocus()
        compose.waitForIdle()
        assertWandAbovePlus()
        compose.onNode(hasSetTextAction()).performTextInput("S")
        compose.waitForIdle()
        compose.onNodeWithContentDescription(string(R.string.chat_record_voice)).assertIsDisplayed()
        assertWandAbovePlus()
    }

    private fun assertWandAbovePlus() {
        val wand = compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).getBoundsInRoot()
        val plus = compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).getBoundsInRoot()
        assertThat(wand.bottom.value).isAtMost(plus.top.value)
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp")
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun `#24429 at a large font size the line reserves the measured language pill, and the text keeps room to type`() {
        var measured = 0f
        compose.setContent {
            val base = LocalDensity.current
            CompositionLocalProvider(LocalDensity provides Density(base.density, fontScale = 2f)) {
                MeeshyTheme(darkTheme = false) { measured = rememberComposerLanguagePillWidthDp("fr") }
                Composer(offersMentions = true, draft = "Oui")
            }
        }
        compose.onNode(hasSetTextAction()).requestFocus()
        compose.waitForIdle()
        val pill = compose.onNodeWithContentDescription(string(me.meeshy.ui.R.string.composer_language)).fetchSemanticsNode()
        val laidOutDp = with(compose.density) { pill.size.width.toDp() }
        assertThat(laidOutDp.value + LANGUAGE_PILL_END_MARGIN.value).isWithin(1f).of(measured)
        compose.onNode(hasSetTextAction()).assertWidthIsAtLeast(ComposerOneLineLayout.MIN_TEXT_DP.dp)
    }

    @Test
    fun `#24429 an armed wand says how many effects leave with the message, and its badge is not read as a bare number`() {
        compose.setContent { Composer(effects = MessageEffects(flags = MessageEffectFlags.BLURRED)) }
        val said = RuntimeEnvironment.getApplication().resources.getQuantityString(R.plurals.composer_effects_active, 1, 1)
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open))
            .assert(SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, said))
        compose.onAllNodesWithText("1").assertCountEquals(0)
    }

    @Test
    @Config(qualifiers = "w360dp-h360dp")
    fun `#24429 on a short screen the wand menu stays under its ceiling and scrolls, the field stays on screen`() {
        compose.setContent { Composer(effects = MessageEffects(flags = MessageEffectFlags.BLURRED)) }
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        assertThat(compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).getBoundsInRoot().height).isAtMost(ComposerPanelHeightLaw.BAND_MIN_DP.dp)
        compose.onNodeWithText(string(R.string.chat_effects_panel_clear_all)).performScrollTo().assertIsDisplayed()
        compose.onNode(hasSetTextAction()).assertIsDisplayed()
    }

    @Test
    fun `the edit banner sits above the reply banner like iOS`() {
        compose.setContent {
            Composer(isEditing = true, replyBanner = ComposerReplyBanner(ReplyBannerAuthor.Me, "Citation", ReplyBannerKind.Text))
        }
        val edit = compose.onNodeWithContentDescription(string(R.string.chat_cancel_edit)).getBoundsInRoot()
        val reply = compose.onNodeWithContentDescription(string(R.string.chat_cancel_reply)).getBoundsInRoot()
        assertThat(edit.top.value).isLessThan(reply.top.value)
    }

    private companion object {
        /** Les portes que la ligne garde sur un téléphone de 360 dp, au repos comme en focus. */
        val LINE_DOORS = listOf(
            R.string.chat_record_voice,
            R.string.chat_effects_open,
            R.string.composer_emoji_door,
            R.string.composer_mention_door,
        )
    }

    private fun fieldLength(): Int =
        compose.onNode(hasSetTextAction()).fetchSemanticsNode().config[SemanticsProperties.EditableText].text.length

    @Test
    fun `#24432 typing past the limit keeps every character and turns the counter negative`() {
        val drafts = mutableListOf<String>()
        compose.setContent {
            var text by remember { mutableStateOf("a".repeat(1_990)) }
            Composer(draft = text, configuration = ComposerConfiguration.COMMENT, onDraftChange = { text = it; drafts += it })
        }
        compose.onNode(hasSetTextAction()).requestFocus()
        compose.waitForIdle()
        compose.onNode(hasSetTextAction()).performTextInput("b".repeat(22))
        compose.waitForIdle()
        assertThat(fieldLength()).isEqualTo(2_012)
        assertThat(drafts.last()).hasLength(2_012)
        compose.onNodeWithText("\u221212").assertExists()
    }

    @Test
    fun `#24432 the counter reads the field as it is typed, not the host's echo`() {
        compose.setContent { Composer(draft = "", configuration = ComposerConfiguration.COMMENT) }
        compose.onNode(hasSetTextAction()).requestFocus()
        compose.waitForIdle()
        compose.onNode(hasSetTextAction()).performTextInput("a".repeat(2_012))
        compose.waitForIdle()
        compose.onNodeWithText("\u221212").assertExists()
    }

    @Test
    fun `#24432 a comment past the limit keeps its text, and Send is visible but off`() {
        var sent = 0
        compose.setContent { Composer(draft = "a".repeat(2_012), configuration = ComposerConfiguration.COMMENT, onSend = { sent += 1 }) }
        assertThat(fieldLength()).isEqualTo(2_012)
        compose.onNodeWithText("\u221212").assertExists()
        compose.onNodeWithContentDescription(string(R.string.chat_send)).assertIsDisplayed().assertIsNotEnabled()
        compose.onNodeWithContentDescription(string(R.string.chat_send)).performClick()
        assertThat(sent).isEqualTo(0)
    }

    @Test
    fun `#24432 an edit past the limit keeps its check visible but off`() {
        var saved = 0
        compose.setContent { Composer(isEditing = true, draft = "a".repeat(2_012), onSend = { saved += 1 }) }
        compose.onNodeWithContentDescription(string(R.string.composer_save_edit)).assertIsDisplayed().assertIsNotEnabled()
        compose.onNodeWithContentDescription(string(R.string.composer_save_edit)).performClick()
        assertThat(saved).isEqualTo(0)
    }

    @Test
    fun `#24432 the counter appears fifty characters from the limit and counts what is left`() {
        compose.setContent {
            Composer(draft = "a".repeat(1_953), configuration = ComposerConfiguration.COMMENT)
        }
        compose.onNodeWithText("47").assertExists()
    }

    @Test
    fun `#24432 in a conversation the counter counts what is left of a message`() {
        compose.setContent { Composer(draft = "a".repeat(1_953)) }
        compose.onNodeWithText("47").assertExists()
    }

    @Test
    fun `#24432 in a conversation past the limit the counter goes negative and Send goes out`() {
        compose.setContent { Composer(draft = "a".repeat(2_012)) }
        compose.onNodeWithText("\u221212").assertExists()
        compose.onNodeWithContentDescription(string(R.string.chat_send)).assertIsNotEnabled()
    }

    @Test
    fun `#24432 past the limit the keyboard send key vibrates and sends nothing`() {
        var sent = 0
        val haptics = HapticLog()
        compose.setContent { Composer(draft = "a".repeat(2_012), onSend = { sent += 1 }, haptics = haptics) }
        compose.onNode(hasSetTextAction()).performImeAction()
        compose.waitForIdle()
        assertThat(sent).isEqualTo(0)
        assertThat(haptics.vibratedError).isTrue()
    }

    /** iOS `handleSend` teste la limite AVANT tout autre refus : le mode lent n'éteint pas la vibration d'erreur. */
    @Test
    fun `#24432 past the limit during a slow-mode countdown the keyboard send key still vibrates`() {
        var sent = 0
        val haptics = HapticLog()
        compose.setContent {
            Composer(
                draft = "a".repeat(2_012),
                slowMode = SlowModeState(isActive = true, canSend = false, remainingSeconds = 7),
                onSend = { sent += 1 },
                haptics = haptics,
            )
        }
        compose.onNode(hasSetTextAction()).performImeAction()
        compose.waitForIdle()
        assertThat(sent).isEqualTo(0)
        assertThat(haptics.vibratedError).isTrue()
    }

    @Test
    fun `#24432 under the limit the keyboard send key still sends`() {
        var sent = 0
        val haptics = HapticLog()
        compose.setContent { Composer(draft = "a".repeat(1_953), onSend = { sent += 1 }, haptics = haptics) }
        compose.onNode(hasSetTextAction()).performImeAction()
        compose.waitForIdle()
        assertThat(sent).isEqualTo(1)
        assertThat(haptics.vibratedError).isFalse()
    }

    @Test
    fun `#24432 past the limit the voice send keeps the take running and sends nothing`() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(Manifest.permission.RECORD_AUDIO)
        var sent = 0
        val haptics = HapticLog()
        val take = SendableTake()
        compose.setContent {
            CompositionLocalProvider(LocalComposerVoiceRecorder provides { take }) {
                Composer(
                    draft = "a".repeat(2_012),
                    configuration = ComposerConfiguration.COMMENT,
                    onSend = { sent += 1 },
                    haptics = haptics,
                    voiceAutoStart = true,
                )
            }
        }
        compose.waitUntil(timeoutMillis = 5_000) { take.session.isRecording }
        // La plaque n'existe plus (#24433, I10) : en prise, Retour emporte la prise avec le texte (I8), par la même porte.
        compose.onNode(hasSetTextAction()).performImeAction()
        compose.waitForIdle()
        assertThat(take.finished).isEqualTo(0)
        assertThat(take.session.isRecording).isTrue()
        assertThat(sent).isEqualTo(0)
        assertThat(haptics.vibratedError).isTrue()
    }

    /**
     * Le sticker d'une conversation part SEUL (`ChatComposerController.sendSticker` : `content = ""`, iOS
     * `sendStickerImage`) et laisse le brouillon au champ : aucune limite de longueur ne le concerne.
     */
    @Test
    fun `#24432 in a conversation past the limit the sticker, which leaves without the text, still opens and goes`() {
        val sent = mutableListOf<ComposerStickerPick>()
        var opened = 0
        val haptics = HapticLog()
        val png = java.io.File.createTempFile("sticker", ".png")
        val pick = ComposerStickerPick(png, "image/png", MessageSticker(emoji = "🔥"), 512, 512)
        compose.setContent {
            Composer(
                draft = "a".repeat(2_012),
                haptics = haptics,
                onSendSticker = { sent += it },
                stickerPage = { current, onPick ->
                    opened += 1
                    androidx.compose.runtime.LaunchedEffect(current) { if (current) onPick(pick) }
                },
            )
        }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        compose.onNode(
            hasContentDescription(string(UiR.string.composer_drawer_tab_stickers)) and
                SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab),
        ).performClick()
        compose.waitForIdle()
        compose.waitUntil(timeoutMillis = 5_000) { sent.isNotEmpty() }
        assertThat(opened).isAtLeast(1)
        assertThat(sent).hasSize(1)
        assertThat(haptics.vibratedError).isFalse()
        png.delete()
    }

    @Test
    fun `#24432 TalkBack says how many characters are left, not a bare number`() {
        compose.setContent { Composer(draft = "a".repeat(1_953)) }
        compose.onNodeWithContentDescription(string(R.string.composer_counter_remaining_spoken, 47)).assertExists()
    }

    @Test
    fun `#24432 past the limit TalkBack says how many characters are too many and that sending is off`() {
        compose.setContent { Composer(draft = "a".repeat(2_012)) }
        compose.onNodeWithContentDescription(string(R.string.composer_counter_exceeded_spoken, 12)).assertExists()
    }

    @Test
    fun `#24432 fifty-one characters from the limit the counter stays hidden`() {
        compose.setContent { Composer(draft = "a".repeat(1_949), configuration = ComposerConfiguration.COMMENT) }
        compose.onNodeWithTag(COMPOSER_CHARACTER_COUNTER_TAG).assertDoesNotExist()
    }

    @Test
    fun `#24432 fifty characters from the limit the counter shows`() {
        compose.setContent { Composer(draft = "a".repeat(1_950), configuration = ComposerConfiguration.COMMENT) }
        compose.onNodeWithTag(COMPOSER_CHARACTER_COUNTER_TAG).assertExists()
        compose.onNodeWithText("50").assertExists()
    }

    // #25712 — la barre est transparente au repos comme au focus ; la plaque porte ce qui s'ouvre avec la ligne.

    private fun assertPlate(shown: Boolean) {
        compose.waitForIdle()
        compose.onAllNodesWithTag(COMPOSER_PLATE_TAG).assertCountEquals(if (shown) 1 else 0)
    }

    @Test
    fun `at rest, focused and with typed text, the bar has no glass plate`() {
        compose.setContent { Composer(draft = "zzz") }
        assertPlate(shown = false)
        compose.onNodeWithTag(COMPOSER_FIELD_TAG).performClick()
        assertPlate(shown = false)
    }

    @Test
    fun `a reply brings the plate, and cancelling it takes both away`() {
        var banner by mutableStateOf<ComposerReplyBanner?>(null)
        compose.setContent { Composer(replyBanner = banner) }
        assertPlate(shown = false)
        banner = ComposerReplyBanner(ReplyBannerAuthor.Me, "Citation", ReplyBannerKind.Text)
        assertPlate(shown = true)
        banner = null
        assertPlate(shown = false)
        compose.onAllNodesWithContentDescription(string(R.string.chat_cancel_reply)).assertCountEquals(0)
    }

    @Test
    fun `a word that calls the emoji rail brings the plate with it`() {
        compose.setContent { Composer(draft = "Bonjour") }
        assertPlate(shown = true)
    }

    @Test
    fun `the effects menu brings the plate`() {
        compose.setContent { Composer() }
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        assertPlate(shown = true)
    }
}
