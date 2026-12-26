package me.meeshy.app.chat

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createComposeRule
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import me.meeshy.app.chat.fileviewer.FileViewerRequest
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.kernel.LocalKernelKeep
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #24616 — la fiche d'un document ouvert depuis « Médias, liens et documents » offre « Ajouter au Kernel » comme elle
 * offre « Enregistrer », même quand le fil n'a pas chargé son message : le porteur remis par le hub est jugé sur lui-même.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatDocumentKernelKeepTest {

    @get:Rule
    val compose = createComposeRule()

    private class Keeping : KernelKeeping {
        val kept = mutableListOf<KernelKeepRequest>()
        override val isAvailable = MutableStateFlow(true)
        override val isPreparing = MutableStateFlow(false)
        override fun keep(requests: List<KernelKeepRequest>) { kept += requests }
    }

    private val address = "https://gate.meeshy.me/api/v1/attachments/file/2025/03/contrat.pdf"
    private val contract = ApiMessageAttachment(id = "a2", mimeType = "application/pdf", fileUrl = "2025/03/contrat.pdf", originalName = "contrat.pdf")

    private fun carrier(piece: ApiMessageAttachment = contract, change: (ApiMessage) -> ApiMessage = { it }) =
        change(ApiMessage(id = "m-ancien", conversationId = "c1", attachments = listOf(piece)))

    private fun bubble(id: String, isDeleted: Boolean = false) = BubbleContent(
        messageId = id, text = "", isOutgoing = false, isTranslated = false, originalText = null, senderName = null,
        showSenderName = false, isEdited = false, isDeleted = isDeleted, createdAtIso = null,
    )

    private val gone = MutableStateFlow(emptySet<String>())

    private fun verb(hub: HubDocument?, messages: List<BubbleContent> = emptyList(), endToEnd: Boolean = false) =
        messages.openedDocumentKernelKeepRequest("a2", hub, conversationIsEndToEnd = endToEnd, nowMillis = 0L, gone)

    @Test
    fun `the document of a message the thread has not loaded is kept, at the address the hub resolved`() {
        val keeping = Keeping()
        var left = 0
        var keep: (() -> Unit)? = null
        compose.setContent {
            CompositionLocalProvider(LocalKernelKeep provides keeping) {
                keep = rememberDocumentKernelKeep(
                    opened = FileViewerRequest("contrat.pdf", "application/pdf", "content://local/contrat.pdf", attachmentId = "a2"),
                    state = ChatUiState(conversationId = "c1"),
                    hub = HubDocument(carrier(), address),
                ) { left++ }
            }
        }
        compose.waitForIdle()

        checkNotNull(keep).invoke()

        assertThat(left).isEqualTo(1)
        val request = keeping.kept.single()
        assertThat(request.url).isEqualTo(address)
        assertThat(request.name).isEqualTo("contrat.pdf")
        assertThat(request.source).isEqualTo(KernelKeepSource.CONVERSATION)
    }

    @Test
    fun `a carrier that disappears, blurs or is ciphered offers nothing, from the hub either`() {
        val withheld = listOf(
            carrier(contract.copy(isViewOnce = true)),
            carrier { it.copy(isViewOnce = true) },
            carrier { it.copy(isBlurred = true) },
            carrier { it.copy(ephemeralDuration = 30, expiresAt = "2099-01-01T00:00:00.000Z") },
            carrier { it.copy(isEncrypted = true, encryptionMode = "e2ee") },
        )
        withheld.forEach { assertThat(verb(HubDocument(it, address))).isNull() }
        assertThat(verb(HubDocument(carrier(), address), endToEnd = true)).isNull()
        assertThat(verb(HubDocument(carrier(), url = null))).isNull()
        assertThat(verb(hub = null)).isNull()
        assertThat(verb(HubDocument(carrier(), address))).isNotNull()
    }

    @Test
    fun `a carrier removed while its document is read offers nothing more, and what was leaving is not kept`() = runTest {
        val leaving = checkNotNull(verb(HubDocument(carrier(), address)))
        assertThat(leaving.isStillPermitted?.invoke()).isTrue()

        gone.value = setOf("m-ancien")

        assertThat(verb(HubDocument(carrier(), address))).isNull()
        assertThat(leaving.isStillPermitted?.invoke()).isFalse()
    }

    @Test
    fun `the open document loses its verb the moment its carrier is removed`() {
        val keeping = Keeping()
        var keep: (() -> Unit)? = null
        compose.setContent {
            CompositionLocalProvider(LocalKernelKeep provides keeping) {
                keep = rememberDocumentKernelKeep(
                    opened = FileViewerRequest("contrat.pdf", "application/pdf", "content://local/contrat.pdf", attachmentId = "a2"),
                    state = ChatUiState(conversationId = "c1"),
                    hub = HubDocument(carrier(), address),
                    gone = gone,
                ) {}
            }
        }
        compose.waitForIdle()
        assertThat(keep).isNotNull()

        gone.value = setOf("m-ancien")
        compose.waitForIdle()

        assertThat(keep).isNull()
    }

    @Test
    fun `once the thread holds the message, the thread answers, and a deleted message takes the verb away`() {
        val hub = HubDocument(carrier(), address)

        assertThat(verb(hub, listOf(bubble("m-recent")))).isNotNull()
        assertThat(verb(hub, listOf(bubble("m-ancien", isDeleted = true)))).isNull()
    }
}
