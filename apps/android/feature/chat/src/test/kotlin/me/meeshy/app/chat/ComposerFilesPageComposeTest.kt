package me.meeshy.app.chat

import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivityResultRegistryOwner
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.ActivityResultRegistryOwner
import androidx.activity.result.contract.ActivityResultContract
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasStateDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityOptionsCompat
import com.google.common.truth.Truth.assertThat
import java.io.File
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.core.kernel.scenes.SceneLibraryAbsent
import me.meeshy.core.kernel.scenes.SceneMedia
import me.meeshy.core.kernel.scenes.SceneMediaCache
import me.meeshy.core.kernel.scenes.ScenePage
import me.meeshy.core.kernel.scenes.SceneSource
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.ComposerFileCopy
import me.meeshy.sdk.composer.ComposerFilesSource
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.composer.KeptSharedMedia
import me.meeshy.sdk.composer.SharedMediaAnswer
import me.meeshy.sdk.model.KernelLinkMark
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.ui.R as UiR
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.composer.LocalComposerFiles
import me.meeshy.ui.component.composer.LocalComposerScenes
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowToast

/** L'onglet Meeshy du panneau d'ajout (#23090, écran P3) : les fichiers déjà passés par Meeshy, rejoints d'un toucher, panneau ouvert. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
class ComposerFilesPageComposeTest {

    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val launched = mutableListOf<Any?>()
    private val joined = mutableListOf<String>()
    private var zone by mutableStateOf(listOf<String?>("ailleurs"))
    private var files = listOf(
        file("contrat", "Contrat.pdf", "lea", days = 1),
        file("note", "Note.docx", "moi", "application/msword", days = 40),
    )
    private val locks = MutableStateFlow(emptySet<String>())
    private var knowsLocks = true
    private val asks = mutableListOf<SharedMediaAsk>()
    private var kept: KeptSharedMedia? = null
    private var served: suspend () -> SharedMediaAnswer = { SharedMediaAnswer.Served(listOf(photo)) }
    private val photo get() = file("plage", "Plage.jpg", "lea", "image/jpeg", days = 1).copy(conversationTitle = "Vacances")
    private var answer: suspend () -> ComposerFileCopy = { ComposerFileCopy.Ready(File.createTempFile("copie", null)) }

    private fun file(id: String, name: String, sender: String, mime: String = "application/pdf", days: Long) = ShareableFile(
        id, "c1", sender, "Léa", name, mime, "/f/$id", 1L, ConversationMediaKind.ofMime(mime),
        LocalDate.now().minusDays(days).atTime(12, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli(),
    )

    private val source = object : ComposerFilesSource {
        override val me = "moi"
        override val lockedConversations = locks
        override suspend fun recent() = files.filterNot { it.conversationId in locks.value }.takeIf { knowsLocks }
        override suspend fun kept(ask: SharedMediaAsk) = kept
        override suspend fun search(ask: SharedMediaAsk): SharedMediaAnswer { asks += ask; return served() }
        override suspend fun copy(file: ShareableFile) = answer()
    }

    private val registry = object : ActivityResultRegistryOwner {
        override val activityResultRegistry = object : ActivityResultRegistry() {
            override fun <I, O> onLaunch(requestCode: Int, contract: ActivityResultContract<I, O>, input: I, options: ActivityOptionsCompat?) {
                launched += input
            }
        }
    }

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )
    private val isTab = SemanticsMatcher.expectValue(SemanticsProperties.Role, Role.Tab)

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)
    private fun waitFor(condition: () -> Boolean) = compose.waitUntil(5_000) { compose.waitForIdle(); condition() }
    private fun shown(text: String) = compose.onAllNodes(hasText(text)).fetchSemanticsNodes().isNotEmpty()
    private fun isChip(id: Int) = hasContentDescription(string(id)) and hasClickAction() and isTab.not()
    private fun chip(id: Int) = compose.onNode(isChip(id))
    private fun hasChip(id: Int) = compose.onAllNodes(isChip(id)).fetchSemanticsNodes().isNotEmpty()
    private fun row(name: String) = compose.onNode(hasContentDescription("$name, ", substring = true) and hasClickAction())
    private fun rows(name: String) = compose.onAllNodes(hasContentDescription("$name, ", substring = true)).fetchSemanticsNodes().size
    private fun handle() = compose.onNodeWithContentDescription(string(R.string.composer_panel_handle_label))
    private fun field() = compose.onNodeWithContentDescription(string(R.string.composer_files_search))

    private fun drag(byDp: Int) {
        handle().performTouchInput {
            down(center)
            repeat(10) { moveBy(Offset(0f, byDp.dp.toPx() / 10), delayMillis = 16) }
            up()
        }
        compose.waitForIdle()
    }

    private var scenes: (() -> SceneSource)? = null
    private var keptLinks = emptyList<KernelLinkMark>()
    private val keeping = object : KernelKeeping {
        override val isAvailable: StateFlow<Boolean> = MutableStateFlow(true)
        override val isPreparing: StateFlow<Boolean> = MutableStateFlow(false)
        override val servesKept: StateFlow<Boolean> = MutableStateFlow(true)
        override fun keep(requests: List<KernelKeepRequest>) = Unit
        override fun keep(mark: KernelLinkMark) { keptLinks = keptLinks + mark }
    }

    private fun scene(id: String, index: Int, copy: Boolean? = null) = SceneMedia(
        id = id, mimeType = "image/jpeg", fileUrl = "https://gate.test/f/$id.jpg", originalName = "$id.jpg",
        origin = SceneMedia.Origin("p1", "STORY", "2026-12-02T12:00:00.000Z", index, 2, copy, "Balade"),
    )

    private fun openStories(copy: Boolean? = null) {
        val page = ScenePage(listOf(scene("un", 0), scene("deux", 1, copy)), null)
        scenes = { SceneSource({ _, _, _ -> page }, SceneMediaCache(), owner = { "moi" }) }
        openMeeshy()
        chip(R.string.composer_files_filter_stories).performScrollTo().performClick()
        waitFor { tiles() == 2 }
    }

    private fun tiles() = compose.onAllNodes(hasContentDescription("Balade · ", substring = true)).fetchSemanticsNodes().size
    private fun tile(position: Int) =
        compose.onNode(hasContentDescription(string(R.string.composer_scenes_position, position, 2), substring = true))

    private fun openMeeshy(served: ComposerFilesSource? = source) {
        compose.setContent {
            MeeshyTheme(darkTheme = false) {
                CompositionLocalProvider(LocalReduceMotion provides true, LocalActivityResultRegistryOwner provides registry, LocalComposerFiles provides served, LocalComposerScenes provides scenes, LocalKernelKeep provides keeping) {
                    Box(Modifier.fillMaxSize().imePadding(), contentAlignment = Alignment.BottomCenter) {
                        ChatComposer(
                            draft = "", draftRevision = 0, canSend = false, isEditing = false,
                            affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                            clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                            onDraftChange = {}, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                            onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                            panelLink = ComposerPanelHostLink(),
                            joinedPieces = ComposerJoinedPieces(
                                keys = zone,
                                join = { _, name, mime, key -> joined += "$name $mime"; zone = zone + key },
                                remove = { key -> zone = zone - key },
                            ),
                        )
                    }
                }
            }
        }
        compose.onNodeWithContentDescription(string(R.string.chat_attach_open), substring = true).performClick()
        compose.waitForIdle()
        compose.onNode(hasContentDescription(string(UiR.string.composer_drawer_tab_meeshy)) and isTab).performClick()
        compose.waitForIdle()
    }

    @Test
    fun `chaque ligne dit le nom, le sens et quand`() {
        openMeeshy()
        waitFor { rows("Contrat.pdf") == 1 }
        val yesterday = string(R.string.composer_files_yesterday)
        compose.onNode(hasContentDescription("Contrat.pdf, ${string(R.string.composer_files_received_from, "Léa")} · $yesterday")).assertIsDisplayed()
        compose.onNode(hasContentDescription("Note.docx, ${string(R.string.composer_files_sent)} · ", substring = true)).assertIsDisplayed()
        compose.onNodeWithText("DOCX", useUnmergedTree = true).assertExists()
        chip(R.string.composer_files_filter_recents).assertIsSelected()
    }

    @Test
    fun `un toucher joint le fichier et le numérote, un second le retire, panneau ouvert`() {
        openMeeshy()
        waitFor { rows("Contrat.pdf") == 1 }
        row("Contrat.pdf").performClick()
        waitFor { joined.isNotEmpty() }
        assertThat(joined).containsExactly("Contrat.pdf application/pdf")
        compose.onNode(hasStateDescription(string(R.string.composer_panel_joined_rank, 2))).assertIsDisplayed()
        row("Contrat.pdf").performClick()
        compose.waitForIdle()
        assertThat(zone).containsExactly("ailleurs")
        compose.onNode(hasStateDescription(string(R.string.composer_panel_joined_rank, 2))).assertDoesNotExist()
        assertThat(joined).hasSize(1)
        handle().assertIsDisplayed()
    }

    @Test
    fun `une story de l'espace Meeshy se montre sous sa publication et se joint d'un toucher`() {
        openStories()
        tile(1).performClick()
        waitFor { joined.isNotEmpty() }
        assertThat(joined).containsExactly("un.jpg image/jpeg")
        compose.onNode(hasStateDescription(string(R.string.composer_panel_joined_rank, 2))).assertExists()
    }

    @Test
    fun `un serveur sans mes publications retire leurs puces, sans proposer de réessayer`() {
        scenes = { SceneSource({ _, _, _ -> throw SceneLibraryAbsent }, SceneMediaCache(), owner = { "moi" }) }
        openMeeshy()
        chip(R.string.composer_files_filter_stories).performScrollTo().performClick()
        waitFor { !hasChip(R.string.composer_files_filter_stories) }
        assertThat(hasChip(R.string.composer_files_filter_scenes)).isFalse()
        chip(R.string.composer_files_filter_recents).assertIsSelected()
        assertThat(shown(string(R.string.media_hub_retry))).isFalse()
    }

    @Test
    fun `un appui long garde le lien de la publication, jamais son média`() {
        openStories()
        tile(2).performTouchInput { longClick() }
        compose.onNodeWithText(string(UiR.string.viewer_keep_in_kernel)).performClick()
        waitFor { keptLinks.isNotEmpty() }
        assertThat(keptLinks.map { it.id to it.type }).containsExactly("p1" to "STORY")
        assertThat(joined).isEmpty()
    }

    @Test
    fun `un appui long sur un fichier offre de l'ajouter au Kernel`() {
        openMeeshy()
        waitFor { rows("Contrat.pdf") == 1 }
        row("Contrat.pdf").performTouchInput { longClick() }
        compose.onNodeWithText(string(R.string.chat_action_keep_in_kernel)).assertExists()
        assertThat(joined).isEmpty()
    }

    @Test
    fun `la copie de la story d'un autre se garde aussi par son lien`() {
        openStories(copy = true)
        tile(1).performTouchInput { longClick() }
        compose.onNodeWithText(string(UiR.string.viewer_keep_in_kernel)).performClick()
        waitFor { keptLinks.isNotEmpty() }
        assertThat(keptLinks.map { it.id }).containsExactly("p1")
    }

    @Test
    fun `la préparation se dit sur la ligne, et refermer le panneau ne perd pas le fichier`() {
        val gate = CompletableDeferred<ComposerFileCopy>()
        answer = { gate.await() }
        openMeeshy()
        waitFor { rows("Contrat.pdf") == 1 }
        row("Contrat.pdf").performClick()
        compose.waitForIdle()
        compose.onNode(hasStateDescription(string(R.string.composer_files_preparing))).assertExists()
        compose.runOnUiThread { compose.activity.onBackPressedDispatcher.onBackPressed() }
        compose.waitForIdle()
        handle().assertDoesNotExist()
        gate.complete(ComposerFileCopy.Ready(File.createTempFile("copie", null)))
        waitFor { joined.isNotEmpty() }
    }

    @Test
    fun `une panne se dit et laisse la ligne, une pièce disparue la retire`() {
        answer = { ComposerFileCopy.Unreachable }
        openMeeshy()
        waitFor { rows("Contrat.pdf") == 1 }
        row("Contrat.pdf").performClick()
        waitFor { ShadowToast.shownToastCount() == 1 }
        assertThat(ShadowToast.getTextOfLatestToast()).isEqualTo(string(R.string.chat_tray_import_failed, "Contrat.pdf"))
        assertThat(rows("Contrat.pdf")).isEqualTo(1)
        answer = { ComposerFileCopy.Gone }
        row("Contrat.pdf").performClick()
        waitFor { rows("Contrat.pdf") == 0 }
        assertThat(ShadowToast.shownToastCount()).isEqualTo(2)
        assertThat(joined).isEmpty()
    }

    @Test
    fun `une puce de type filtre, Parcourir ouvre les fichiers du téléphone sans changer la puce`() {
        openMeeshy()
        waitFor { rows("Note.docx") == 1 }
        chip(R.string.composer_files_filter_pdf).performScrollTo().performClick()
        compose.waitForIdle()
        assertThat(rows("Note.docx")).isEqualTo(0)
        chip(R.string.composer_files_browse).performScrollTo().performClick()
        compose.waitForIdle()
        assertThat(launched).containsExactly("*/*")
        chip(R.string.composer_files_filter_pdf).assertIsSelected()
        chip(R.string.composer_files_filter_archives).performScrollTo().performClick()
        waitFor { shown(string(R.string.composer_files_empty_type)) }
    }

    @Test
    fun `agrandi, on cherche, et chercher partout mène à Récents avec le même texte`() {
        openMeeshy()
        waitFor { rows("Contrat.pdf") == 1 }
        chip(R.string.composer_files_filter_pdf).performScrollTo().performClick()
        field().assertDoesNotExist()
        drag(-120)
        field().performTextInput("note")
        waitFor { shown(string(R.string.composer_panel_search_empty_in_filter, string(R.string.composer_files_filter_pdf))) }
        compose.onNodeWithText(string(R.string.composer_panel_search_everywhere)).performScrollTo().performClick()
        waitFor { rows("Note.docx") == 1 }
        chip(R.string.composer_files_filter_recents).assertIsSelected()
        field().performTextInput("zzz")
        waitFor { shown(string(R.string.composer_panel_search_no_results)) }
    }

    @Test
    fun `sans aucun fichier, la page le dit et propose de parcourir, sans champ de recherche`() {
        files = emptyList()
        openMeeshy()
        waitFor { shown(string(R.string.composer_files_empty)) }
        drag(-120)
        field().assertDoesNotExist()
        compose.onNode(hasText(string(R.string.composer_files_browse)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        assertThat(launched).containsExactly("*/*")
    }

    @Test
    fun `verrouiller la conversation retire ses fichiers sous les yeux`() {
        openMeeshy()
        waitFor { rows("Contrat.pdf") == 1 }
        locks.value = setOf("c1")
        waitFor { rows("Contrat.pdf") == 0 && rows("Note.docx") == 0 }
    }

    @Test
    fun `verrous lus plus tard, les fichiers paraissent sans rouvrir le panneau`() {
        knowsLocks = false
        openMeeshy()
        assertThat(shown(string(R.string.composer_files_empty))).isFalse()
        assertThat(rows("Contrat.pdf")).isEqualTo(0)
        knowsLocks = true
        waitFor { rows("Contrat.pdf") == 1 }
    }

    private fun openChip(id: Int) {
        openMeeshy()
        chip(id).performScrollTo().performClick()
        compose.waitForIdle()
    }

    @Test
    fun `Médias liste les pièces de mes conversations, dit où, et un toucher les joint`() {
        openChip(R.string.composer_files_filter_media)
        waitFor { rows("Plage.jpg") == 1 }
        compose.onNode(hasContentDescription("Vacances", substring = true)).assertIsDisplayed()
        row("Plage.jpg").performClick()
        waitFor { joined == listOf("Plage.jpg image/jpeg") }
    }

    @Test
    fun `Conversations attend un nom, puis cherche partout`() {
        openChip(R.string.composer_files_filter_conversations)
        waitFor { shown(string(R.string.composer_files_conversations_hint)) }
        assertThat(asks).isEmpty()
        drag(-120)
        field().performTextInput("plage")
        waitFor { rows("Plage.jpg") == 1 }
        assertThat(asks.last().text).isEqualTo("plage")
    }

    @Test
    fun `hors ligne, ce qui est gardé reste et le dit, sans rien conclure`() {
        kept = KeptSharedMedia(listOf(photo), isFresh = false)
        served = { SharedMediaAnswer.Offline }
        openChip(R.string.composer_files_filter_media)
        waitFor { shown(string(R.string.media_hub_offline)) }
        assertThat(rows("Plage.jpg")).isEqualTo(1)
    }

    @Test
    fun `hors ligne sans rien de gardé, la page le dit, et réessayer redemande`() {
        served = { SharedMediaAnswer.Offline }
        openChip(R.string.composer_files_filter_media)
        waitFor { shown(string(R.string.composer_files_offline)) }
        assertThat(shown(string(R.string.composer_files_empty_family))).isFalse()
        served = { SharedMediaAnswer.Served(listOf(photo)) }
        compose.onNode(hasText(string(R.string.media_hub_retry)) and hasClickAction()).performScrollTo().performClick()
        waitFor { rows("Plage.jpg") == 1 }
    }

    @Test
    fun `une panne se dit autrement que hors ligne`() {
        served = { SharedMediaAnswer.Failed }
        openChip(R.string.composer_files_filter_audios)
        waitFor { shown(string(R.string.composer_files_error)) }
    }

    @Test
    fun `répondu et vide, la famille le dit`() {
        served = { SharedMediaAnswer.Served(emptyList()) }
        openChip(R.string.composer_files_filter_documents)
        waitFor { shown(string(R.string.composer_files_empty_family)) }
    }

    @Test
    fun `sans source, l'onglet garde sa porte`() {
        openMeeshy(served = null)
        compose.onNodeWithText(string(UiR.string.composer_drawer_door_files)).assertExists()
    }
}
