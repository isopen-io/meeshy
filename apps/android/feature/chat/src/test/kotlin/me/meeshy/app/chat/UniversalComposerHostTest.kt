package me.meeshy.app.chat

import org.robolectric.Shadows.shadowOf
import me.meeshy.sdk.recording.AudioRecordingResult
import me.meeshy.sdk.recording.AudioRecordingProviding
import me.meeshy.sdk.model.waveform.VoiceRecordingSession
import androidx.compose.ui.test.performTouchInput
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onRoot
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.ui.R as UiR
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.composer.ComposerConfiguration
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.ui.component.composer.ComposerStickerPick
import me.meeshy.ui.component.composer.ComposerStickerPage
import me.meeshy.ui.component.composer.LocalComposerStickerPage
import me.meeshy.ui.component.composer.UniversalComposerSpec
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Le composeur universel sous ses deux réglages (#14265) : ce qui apparaît, ce qui n'apparaît pas, ce qui part. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class UniversalComposerHostTest {

    @get:Rule
    val compose = createComposeRule()

    private fun string(id: Int): String = RuntimeEnvironment.getApplication().getString(id)

    private fun spec(
        configuration: ComposerConfiguration,
        draft: String = "",
        attaches: Boolean = true,
        onSend: () -> Unit = {},
    ) = UniversalComposerSpec(
        configuration = configuration,
        draft = draft,
        placeholder = "Commenter...",
        canSend = draft.isNotBlank(),
        onDraftChange = {},
        onSend = onSend,
        onAttachUris = if (attaches) ({ _ -> }) else null,
        onAttachFile = if (attaches) ({ _, _, _ -> }) else null,
    )

    private fun show(spec: UniversalComposerSpec) {
        compose.setContent { MeeshyTheme(darkTheme = false) { UniversalComposerHost(spec, Modifier) } }
    }

    private fun showWithStickers(spec: UniversalComposerSpec, sheet: ComposerStickerPage) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalComposerStickerPage provides sheet) { UniversalComposerHost(spec, Modifier) }
            }
        }
    }

    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun tab(id: Int) = compose.onNode(hasContentDescription(string(id)) and isTab)

    /** Les stickers ont UNE place, à tout palier : l'onglet Stickers du panneau de (+) (#24429, #24434, #24440). */
    private fun openStickerTile() {
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        tab(UiR.string.composer_drawer_tab_stickers).performClick()
        compose.waitForIdle()
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_sticker)).assertDoesNotExist()
    }

    @Test fun `#14320 #14334 en commentaire, l'onglet montre les stickers sans bouton, et le sticker choisi rejoint les pièces en image`() {
        val attached = mutableListOf<String?>()
        val base = spec(ComposerConfiguration.COMMENT)
        var opened = 0
        val png = java.io.File.createTempFile("sticker", ".png")
        val pick = ComposerStickerPick(png, "image/png", MessageSticker(emoji = "🔥"), 512, 512)
        showWithStickers(base.copy(onAttachFile = { file, _, mime -> attached += mime; file.delete() })) { current, onPick ->
            opened += 1
            androidx.compose.runtime.LaunchedEffect(current) { if (current) onPick(pick) }
        }
        compose.onNodeWithContentDescription(string(R.string.composer_attach_sticker)).assertDoesNotExist()
        openStickerTile()
        compose.waitUntil(timeoutMillis = 5_000) { attached.isNotEmpty() }
        assertThat(opened).isAtLeast(1)
        assertThat(attached).containsExactly("image/png")
    }

    @Test fun `#24429 un texte long ne retire pas la feuille de stickers, sa tuile l'ouvre toujours`() {
        var opened = 0
        val base = spec(ComposerConfiguration.COMMENT, draft = "Un commentaire bien plus long que douze caractères")
        showWithStickers(base) { _, _ -> opened += 1 }
        openStickerTile()
        compose.waitUntil(timeoutMillis = 5_000) { opened > 0 }
        assertThat(opened).isAtLeast(1)
    }

    @Test fun `#22970 un hôte qui envoie les stickers reçoit le sticker choisi avec sa recette, rien ne rejoint les pièces`() {
        val attached = mutableListOf<String?>()
        val sent = mutableListOf<ComposerStickerPick>()
        val png = java.io.File.createTempFile("sticker", ".png")
        val pick = ComposerStickerPick(png, "image/png", MessageSticker(templateId = "mee.mee-coucou", emoji = "👋"), 512, 512)
        val base = spec(ComposerConfiguration.COMMENT).copy(onAttachFile = { file, _, mime -> attached += mime; file.delete() }, onSendSticker = { sent += it })
        showWithStickers(base) { current, onPick -> androidx.compose.runtime.LaunchedEffect(current) { if (current) onPick(pick) } }
        openStickerTile()
        compose.waitUntil(timeoutMillis = 5_000) { sent.isNotEmpty() }
        assertThat(sent.single().sticker).isEqualTo(MessageSticker(templateId = "mee.mee-coucou", emoji = "👋"))
        assertThat(attached).isEmpty()
        png.delete()
    }

    @Test fun `#24432 au-dela de la limite, le sticker qui part avec le commentaire ne part pas, et son image ne reste pas sur le disque`() {
        val sent = mutableListOf<ComposerStickerPick>()
        var chosen = 0
        val png = java.io.File.createTempFile("sticker", ".png")
        val pick = ComposerStickerPick(png, "image/png", MessageSticker(emoji = "🔥"), 512, 512)
        val base = spec(ComposerConfiguration.COMMENT, draft = "a".repeat(2_012)).copy(onSendSticker = { sent += it }, stickerCarriesDraft = true)
        showWithStickers(base) { current, onPick ->
            androidx.compose.runtime.LaunchedEffect(current) { if (current) { chosen += 1; onPick(pick) } }
        }
        openStickerTile()
        compose.waitForIdle()
        assertThat(chosen).isEqualTo(1)
        assertThat(sent).isEmpty()
        assertThat(png.exists()).isFalse()
    }

    @Test fun `#14320 sans feuille de stickers fournie, aucun onglet Stickers dans le panneau`() {
        show(spec(ComposerConfiguration.COMMENT))
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        tab(UiR.string.composer_drawer_tab_meeshy).assertIsDisplayed()
        tab(UiR.string.composer_drawer_tab_stickers).assertDoesNotExist()
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_sticker)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_attach_sticker)).assertDoesNotExist()
    }

    @Test fun `#14320 un hôte qui ne reçoit pas de pièce n'offre pas le sticker`() {
        showWithStickers(spec(ComposerConfiguration.COMMENT, attaches = false)) { _, _ -> }
        tab(UiR.string.composer_drawer_tab_stickers).assertDoesNotExist()
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_sticker)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_attach_sticker)).assertDoesNotExist()
    }

    @Test fun `en commentaire, le champ dit Commenter, la caméra et le vocal sont là, la photothèque dans l'appui long de la caméra`() {
        show(spec(ComposerConfiguration.COMMENT))
        compose.onNodeWithText("Commenter...").assertIsDisplayed()
        compose.onNodeWithContentDescription(string(UiR.string.composer_attach_photo)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_attach_camera)).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_record_voice)).assertIsDisplayed()
    }

    @Test fun `#14385 en commentaire qui applique les effets, la baguette offre le flou et les effets en continu, ni éphémère ni vue unique`() {
        val toggled = mutableListOf<Long>()
        show(spec(ComposerConfiguration.COMMENT).served().copy(onToggleEffect = { toggled += it }))
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).assertIsDisplayed().performClick()
        compose.onNodeWithText(string(R.string.composer_wand_ephemeral)).assertDoesNotExist()
        compose.onNodeWithText(string(R.string.chat_effect_view_once)).assertDoesNotExist()
        compose.onNodeWithText(string(R.string.composer_wand_appearance)).assertDoesNotExist()
        compose.onNodeWithText(string(R.string.composer_wand_continuous)).assertIsDisplayed()
        compose.onNodeWithText(string(R.string.chat_effect_blurred)).assertIsDisplayed().performClick()
        assertThat(toggled).containsExactly(MessageEffectFlags.BLURRED)
    }

    @Test fun `#14387 le lieu en attente se pose en pastille au-dessus de la saisie et se retire`() {
        var removed = 0
        val place = me.meeshy.sdk.model.SharedPlace(latitude = 48.85, longitude = 2.35, name = "Café de Flore")
        show(spec(ComposerConfiguration.COMMENT).served().copy(onPickPlace = {}, pendingPlace = place, onRemovePlace = { removed += 1 }))
        compose.onNodeWithText("Café de Flore").assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.chat_search_clear)).performClick()
        assertThat(removed).isEqualTo(1)
    }

    @Test fun `en commentaire qui n'applique pas d'effet, aucune baguette`() {
        show(spec(ComposerConfiguration.COMMENT).served())
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).assertDoesNotExist()
    }

    @Test fun `un hôte qui ne sait pas joindre n'offre ni photothèque, ni caméra, ni vocal`() {
        show(spec(ComposerConfiguration.COMMENT, attaches = false))
        compose.onNode(hasSetTextAction()).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(UiR.string.composer_attach_photo)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_attach_camera)).assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.chat_record_voice)).assertDoesNotExist()
    }

    @Test fun `en conversation, la baguette offre les trois protections et les deux sous-menus`() {
        show(spec(ComposerConfiguration.CONVERSATION).copy(onToggleEffect = {}))
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        listOf(
            R.string.composer_wand_ephemeral,
            R.string.chat_effect_blurred,
            R.string.chat_effect_view_once,
            R.string.composer_wand_appearance,
            R.string.composer_wand_continuous,
        ).forEach { compose.onNodeWithText(string(it)).performScrollTo().assertIsDisplayed() }
    }

    private fun UniversalComposerSpec.served(picked: MutableList<String> = mutableListOf(), quick: MutableList<String> = mutableListOf()) =
        copy(onPickLanguage = { picked += it }, onQuickEmoji = { quick += it }, foldable = true, languageCode = "es")

    private fun customActionLabels(description: String): List<String> =
        compose.onNodeWithContentDescription(description).fetchSemanticsNode().config
            .getOrElse(SemanticsActions.CustomActions) { emptyList() }
            .map { it.label }

    @Test fun `#14384 #25394 en commentaire servi, la langue paraît dans le champ au focus, la caméra reste hors de lui, et (+) sait réduire`() {
        var served by mutableStateOf(spec(ComposerConfiguration.COMMENT).served())
        compose.setContent { MeeshyTheme(darkTheme = false) { UniversalComposerHost(served, Modifier) } }
        compose.onNodeWithContentDescription(string(R.string.composer_attach_camera)).assertIsDisplayed()
        served = spec(ComposerConfiguration.COMMENT, draft = "Oui").served()
        compose.waitForIdle()
        compose.onNodeWithContentDescription(string(me.meeshy.ui.R.string.composer_language)).assertDoesNotExist()
        compose.onNode(hasSetTextAction()).requestFocus()
        compose.waitForIdle()
        compose.onNodeWithContentDescription(string(me.meeshy.ui.R.string.composer_language)).assertIsDisplayed()
        compose.onNode(hasContentDescription(string(R.string.composer_attach_camera)) and hasAnyAncestor(hasTestTag(COMPOSER_FIELD_TAG)))
            .assertDoesNotExist()
        assertThat(customActionLabels(string(R.string.chat_attach_open))).contains(string(R.string.composer_reduce))
    }

    @Test fun `#14384 sans choix de langue servi ni repli, ni pastille au focus ni réduction`() {
        show(spec(ComposerConfiguration.COMMENT))
        compose.onNode(hasSetTextAction()).requestFocus()
        compose.waitForIdle()
        compose.onNodeWithContentDescription(string(me.meeshy.ui.R.string.composer_language)).assertDoesNotExist()
        assertThat(customActionLabels(string(R.string.chat_attach_open))).doesNotContain(string(R.string.composer_reduce))
    }

    @Test fun `#14384 un emoji de la rangée s'insère dans le commentaire, il ne part pas seul`() {
        val quick = mutableListOf<String>()
        val drafts = mutableListOf<String>()
        show(spec(ComposerConfiguration.COMMENT).served(quick = quick).copy(onDraftChange = { drafts += it }))
        compose.onNodeWithText("❤️").assertDoesNotExist()
        compose.onNodeWithContentDescription(string(R.string.composer_emoji_door)).performClick()
        compose.onNodeWithText("❤️").performClick()
        assertThat(drafts.last()).isEqualTo("❤️")
        assertThat(quick).isEmpty()
    }

    @Test fun `#14384 au repos, (+) tient l'angle gauche et la photo ferme le champ`() {
        show(spec(ComposerConfiguration.COMMENT).served())
        val root = compose.onRoot().getBoundsInRoot()
        val plus = compose.onNodeWithContentDescription(string(R.string.chat_attach_open)).getBoundsInRoot()
        val camera = compose.onNodeWithContentDescription(string(R.string.composer_attach_camera)).getBoundsInRoot()
        assertThat(plus.left.value).isLessThan(root.left.value + 64f)
        assertThat(camera.left.value).isGreaterThan(plus.right.value)
    }

    @Test fun `#14661 ouvrir le plateau des pièces le dit à l'hôte, le refermer aussi — la story se fige dessous`() {
        val reports = mutableListOf<Boolean>()
        show(spec(ComposerConfiguration.COMMENT).served().copy(onPickPlace = {}, onPanelOpenChange = { reports += it }))
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open)).performClick()
        compose.waitForIdle()
        assertThat(reports.lastOrNull()).isTrue()
        compose.onNodeWithContentDescription(string(R.string.composer_show_keyboard)).performClick()
        compose.waitForIdle()
        assertThat(reports.last()).isFalse()
    }

    @Test fun `#14661 le panneau des effets ouvert retient aussi l'hôte`() {
        val reports = mutableListOf<Boolean>()
        show(spec(ComposerConfiguration.COMMENT).served().copy(onToggleEffect = {}, onPanelOpenChange = { reports += it }))
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        compose.waitForIdle()
        assertThat(reports.lastOrNull()).isTrue()
    }

    @Test fun `un commentaire écrit part par l'envoi`() {
        var sent = 0
        show(spec(ComposerConfiguration.COMMENT, draft = "Bravo", onSend = { sent += 1 }))
        compose.onNodeWithContentDescription(string(R.string.chat_send)).performClick()
        assertThat(sent).isEqualTo(1)
    }

    /**
     * #24430 (décisions 1 et 2, iOS #22708) — les commentaires montrent LEUR liste de personnes au-dessus de la barre :
     * un « @nom » en cours y vide la bande, comme sur iOS, quel que soit l'hôte. Jamais deux bandes empilées.
     */
    @Test fun `#24430 en commentaire, un mot qui appelle un emoji pose la rangée de la bande`() {
        show(spec(ComposerConfiguration.COMMENT, draft = "Joyeux anniversaire"))
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertIsDisplayed()
    }

    @Test fun `#24430 en commentaire, une mention en cours laisse la liste de l'hôte seule, sans rangée d'emojis`() {
        show(
            spec(ComposerConfiguration.COMMENT, draft = "Joyeux anniversaire @al").copy(
                topSlot = { Text("Alice", modifier = Modifier.testTag(HOST_MENTIONS_TAG)) },
            ),
        )
        compose.onNodeWithTag(HOST_MENTIONS_TAG).assertIsDisplayed()
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertDoesNotExist()
    }

    private companion object {
        const val HOST_MENTIONS_TAG = "host-mention-suggestions"
    }

    @Test fun `#21810 la prise du micro rejoint le commentaire comme un vocal, jamais comme un fichier`() {
        shadowOf(RuntimeEnvironment.getApplication()).grantPermissions(android.Manifest.permission.RECORD_AUDIO)
        val voices = mutableListOf<java.io.File>()
        val files = mutableListOf<java.io.File>()
        val base = spec(ComposerConfiguration.COMMENT).copy(onAttachFile = { file, _, _ -> files += file }, onAttachVoice = { file -> voices += file })
        val take = OneTake()
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalComposerVoiceRecorder provides { take }) { UniversalComposerHost(base, Modifier) }
            }
        }

        compose.onNodeWithContentDescription(string(R.string.chat_record_voice)).performTouchInput { down(center) }
        compose.waitUntil(timeoutMillis = 5_000) { take.session.isRecording }
        compose.onRoot().performTouchInput { up() }
        compose.waitUntil(timeoutMillis = 5_000) { voices.isNotEmpty() || files.isNotEmpty() }

        assertThat(voices).hasSize(1)
        assertThat(files).isEmpty()
        voices.forEach { it.delete() }
    }

    /** Une prise d'une seconde, qui rend un vrai fichier. */
    private class OneTake : AudioRecordingProviding {
        override var session: VoiceRecordingSession = VoiceRecordingSession.idle()
        override var onInterrupted: ((AudioRecordingResult?) -> Unit)? = null
        override fun start(onStarted: (Boolean) -> Unit) {
            session = session.start().tick(1.0)
            onStarted(true)
        }
        override fun tick(deltaSeconds: Double) = Unit
        override fun finish(onResult: (AudioRecordingResult?) -> Unit) {
            session = session.stop().session
            val file = java.io.File.createTempFile("take", ".m4a").apply { writeBytes(byteArrayOf(1, 2, 3)) }
            onResult(AudioRecordingResult(file, 1.0, emptyList(), "audio/mp4"))
        }
        override fun cancel() { session = session.cancel() }
        override fun abandon(onResult: (AudioRecordingResult?) -> Unit) = onResult(null)
    }
}
