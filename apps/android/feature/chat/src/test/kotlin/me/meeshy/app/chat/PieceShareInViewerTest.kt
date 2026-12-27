package me.meeshy.app.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.PendingAttachmentsState
import me.meeshy.sdk.model.media.MediaPresentation
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * « Envoyer » puis « Partager » depuis une photo ou une vidéo en plein écran (#25206) : l'avancement et l'échec se disent dans
 * le plein écran, qui recouvre le bandeau du fil.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PieceShareInViewerTest {

    @get:Rule
    val compose = createComposeRule()

    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val noNetwork = context.getString(R.string.chat_file_download_failed_network)
    private val dismiss = context.getString(R.string.chat_file_download_dismiss)
    private var state by mutableStateOf(ChatUiState(showSkeleton = false))
    private val media = ChatMediaHost(dismissImageViewer = {})

    private fun host() = ChatHostContext(
        state = state,
        composerText = MutableStateFlow(ComposerTextState()),
        pending = PendingAttachmentsState(),
        accentColor = MeeshyPalette.Indigo500,
        actions = chatHostActions { change -> state = change(state) },
        navigation = ChatNavigationActions(
            onBack = {},
            onStartCall = { _, _ -> },
            onRejoinCall = { _, _ -> },
            onCreateShareLink = {},
            hasLocalLiveCall = false,
        ),
        sheets = ChatSheetVisibility(),
        bubbleFrames = mutableMapOf(),
        landing = ChatLandingState(),
    )

    private fun shared(pieceId: String, progress: FileAttachmentDownloadState) = FileAttachmentDownloadUiState(
        messageId = "m1",
        attachmentId = pieceId,
        fileName = "plage.jpg",
        state = progress,
        openWhenDone = false,
        withoutRow = true,
    )

    private fun inViewer(text: String) = compose.onAllNodes(hasText(text) and hasAnyAncestor(isDialog()))

    private fun change(block: () -> Unit) {
        compose.runOnUiThread(block)
        compose.waitForIdle()
    }

    @Test
    fun `the photo in full screen says that its share advances, then that it failed, and lets it go`() {
        state = state.copy(imageViewer = ConversationGallery.ofPiece("file:///sdcard/plage.jpg", messageId = "m1", attachmentId = "p1"))
        compose.setContent { MeeshyTheme(darkTheme = false) { Column { ChatSheetsHost(host()) } } }

        change { state = state.copy(fileDownload = shared("p1", FileAttachmentDownloadState.InProgress(progressPercent = null))) }
        inViewer(context.getString(R.string.chat_file_download_progress_indeterminate, "plage.jpg")).assertCountEquals(1)

        change { state = state.copy(fileDownload = shared("p1", FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.NetworkError))) }
        inViewer(noNetwork).assertCountEquals(1)

        compose.onNode(hasContentDescription(dismiss) and hasAnyAncestor(isDialog())).performClick()
        compose.waitForIdle()
        assertThat(state.fileDownload).isNull()
        assertThat(state.imageViewer).isNotNull()
    }

    @Test
    fun `the video in full screen says that its share failed, never the one of another piece`() {
        compose.setContent { MeeshyTheme(darkTheme = false) { ChatListHost(host(), media = media) } }
        change { media.open(MediaPresentation.Video("file:///sdcard/clip.mp4", secure = false, mayLeave = true, messageId = "m1", attachmentId = "v1")) }

        change { state = state.copy(fileDownload = shared("d9", FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.NetworkError))) }
        inViewer(noNetwork).assertCountEquals(0)

        change { state = state.copy(fileDownload = shared("v1", FileAttachmentDownloadState.Failed(FileAttachmentDownloadFailure.NetworkError))) }
        inViewer(noNetwork).assertCountEquals(1)
    }
}
