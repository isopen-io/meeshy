package me.meeshy.app.chat.space

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.app.chat.ComposerFilesState
import me.meeshy.app.chat.ComposerPanelSearches
import me.meeshy.app.chat.rememberComposerFiles
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerFileCopy
import me.meeshy.sdk.composer.ComposerFilesSource
import me.meeshy.sdk.composer.KeptSharedMedia
import me.meeshy.sdk.composer.SharedMediaAnswer
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.composer.ComposerFilesFilter
import me.meeshy.sdk.model.composer.ShareableFile
import me.meeshy.sdk.model.composer.SharedMediaAsk
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.composer.LocalComposerFiles
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** L'écran plein de l'espace Meeshy (#24442, planche K4) : son en-tête suit la sélection, ses destinations n'existent que choisies. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshySpacePageComposeTest {

    @get:Rule
    val compose = createComposeRule()

    private val taking = MeeshySpaceTaking { }
    private val asked = mutableListOf<String>()
    private val words = mutableMapOf<Int, String>()
    private lateinit var files: ComposerFilesState
    private var closed = 0

    private object Conversations : ComposerFilesSource {
        override val me = "moi"
        override val lockedConversations: Flow<Set<String>> = MutableStateFlow(emptySet())
        override suspend fun recent(): List<ShareableFile> = emptyList()
        override suspend fun kept(ask: SharedMediaAsk): KeptSharedMedia? = null
        override suspend fun search(ask: SharedMediaAsk): SharedMediaAnswer = SharedMediaAnswer.Served(listOf(photo("plage")))
        override suspend fun copy(file: ShareableFile): ComposerFileCopy = ComposerFileCopy.Unreachable
    }

    private fun show() = compose.setContent {
        WORDS.forEach { words[it] = stringResource(it) }
        words[R.string.chat_selection_count] = stringResource(R.string.chat_selection_count, 1)
        MeeshyTheme {
            CompositionLocalProvider(LocalReduceMotion provides true, LocalComposerFiles provides Conversations) { Page() }
        }
    }

    @Composable
    private fun Page() {
        files = rememberComposerFiles(remember { ComposerPanelSearches() }, OFFERING)
        MeeshySpacePage(
            taking = taking,
            files = files,
            exits = taking.exits(offersKernel = true, keepsLinks = true, hasGallery = true),
            isPublishing = false,
            onClose = { closed++ },
            onToggle = { taking.take(MeeshySpacePiece(it, MediaUploadItem(byteArrayOf(1), it.name, it.mimeType), scene = null)) },
            onKeep = null,
            onExit = { asked += it.name },
        )
    }

    private fun says(text: Int) = compose.onNodeWithText(words.getValue(text))

    private fun chip(text: Int) = compose.onNodeWithContentDescription(words.getValue(text))

    @Test
    fun `l'écran s'ouvre sur son titre, sans destination, et se ferme par sa croix`() {
        show()
        says(R.string.meeshy_space_title).assertIsDisplayed()
        says(R.string.meeshy_space_choose).assertIsDisplayed()
        says(R.string.common_send).assertDoesNotExist()
        compose.onNodeWithContentDescription(words.getValue(R.string.share_close)).performClick()
        assertThat(closed).isEqualTo(1)
    }

    @Test
    fun `sans mes scènes, les médias de mes conversations sont montrés, et rien ne propose de parcourir le téléphone`() {
        show()
        assertThat(files.chosen).isEqualTo(ComposerFilesFilter.MEDIA)
        chip(R.string.composer_files_filter_media).assertIsSelected()
        chip(R.string.composer_files_filter_scenes).assertDoesNotExist()
        says(R.string.composer_files_browse).assertDoesNotExist()
        chip(R.string.composer_files_filter_audios).performClick()
        assertThat(files.chosen).isEqualTo(ComposerFilesFilter.AUDIOS)
        compose.waitForIdle()
        says(R.string.composer_files_browse).assertDoesNotExist()
    }

    @Test
    fun `Choisir invite à toucher, puis Annuler rend le titre`() {
        show()
        says(R.string.meeshy_space_choose).performClick()
        says(R.string.meeshy_space_touch_to_choose).assertIsDisplayed()
        says(R.string.common_cancel).performClick()
        says(R.string.meeshy_space_title).assertIsDisplayed()
    }

    @Test
    fun `une photo choisie se compte et offre ses quatre destinations`() {
        show()
        compose.runOnIdle { taking.take(MeeshySpacePiece(photo("plage"), MediaUploadItem(byteArrayOf(1), "plage.jpg", "image/jpeg"), scene = null)) }
        says(R.string.chat_selection_count).assertIsDisplayed()
        listOf(R.string.common_send, R.string.meeshy_space_publish, R.string.chat_action_keep_in_kernel, R.string.chat_action_save_media)
            .forEach { says(it).performScrollTo().performClick() }
        assertThat(asked).containsExactly("SEND", "PUBLISH", "KEEP", "SAVE").inOrder()
    }

    private companion object {
        val OFFERING = listOf(ComposerFilesFilter.SCENES, ComposerFilesFilter.MEDIA, ComposerFilesFilter.AUDIOS)
        val WORDS = listOf(
            R.string.meeshy_space_title, R.string.meeshy_space_choose, R.string.meeshy_space_touch_to_choose, R.string.meeshy_space_publish,
            R.string.common_cancel, R.string.common_send, R.string.share_close, R.string.chat_action_keep_in_kernel, R.string.chat_action_save_media,
            R.string.composer_files_filter_scenes, R.string.composer_files_filter_media, R.string.composer_files_filter_audios, R.string.composer_files_browse,
        )

        fun photo(id: String) = ShareableFile(id, "c1", "lea", "Léa", "$id.jpg", "image/jpeg", "/f/$id", 1L, ConversationMediaKind.VISUAL, 5L)
    }
}
