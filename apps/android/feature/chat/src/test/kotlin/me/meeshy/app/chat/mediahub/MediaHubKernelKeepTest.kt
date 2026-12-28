package me.meeshy.app.chat.mediahub

import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.sdk.mediahub.ConversationMediaHubIndex
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.session.SessionRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * Relecture 2 de la PR #24615 (#24445) : le plein écran d'une photo ou d'une vidéo ouvert depuis « Médias, liens et
 * documents » porte « Ajouter au Kernel » sous la loi des pleins écrans du fil (`fullscreenKernelKeepRequest`) ET sous
 * le portillon de sortie de la ligne — la même garde qu'Enregistrer et Partager. Le hub n'a pas de fil monté : la
 * visionneuse n'y offre ni réaction, ni réponse, ni transfert (iOS `MediaHubGalleryCover`).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class MediaHubKernelKeepTest {

    private val dispatcher = StandardTestDispatcher()

    @Before fun setUp() = Dispatchers.setMain(dispatcher)

    @After fun tearDown() = Dispatchers.resetMain()

    private fun carrier(
        id: String = "m1",
        piece: ApiMessageAttachment = ApiMessageAttachment(
            id = "a1", mimeType = "image/jpeg", fileUrl = "/api/v1/attachments/file/2026/12/beach.jpg",
            originalName = "beach.jpg", width = 1200, height = 800,
        ),
        expiresAt: String? = null,
        ephemeralDuration: Int? = null,
        encryptionMode: String? = null,
    ) = ApiMessage(
        id = id,
        conversationId = "c1",
        createdAt = "2026-12-18T10:00:00.000Z",
        expiresAt = expiresAt,
        ephemeralDuration = ephemeralDuration,
        encryptionMode = encryptionMode,
        attachments = listOf(piece),
    )

    private fun TestScope.hub(vararg carriers: ApiMessage): ConversationMediaHubViewModel {
        val index = ConversationMediaHubIndex(null).apply {
            runBlocking { merge("c1", ConversationMediaKind.VISUAL, carriers.toList(), complete = true, ticket = null) }
        }
        val session = mockk<SessionRepository>()
        every { session.currentUser } returns MutableStateFlow(null)
        return ConversationMediaHubViewModel(mockk(), index, session, MeeshyConfig()).also {
            it.start("c1")
            advanceUntilIdle()
        }
    }

    @Test
    fun `a clear photo of the hub is kept by the address the viewer loads, with what its carrier knows`() = runTest(dispatcher) {
        val vm = hub(carrier())
        val item = vm.state.value.items.single()

        val request = vm.kernelKeepRequest(item, item.attachment?.url, isEndToEnd = false)

        assertThat(request?.url).isEqualTo("https://gate.meeshy.me/api/v1/attachments/file/2026/12/beach.jpg")
        assertThat(request?.source).isEqualTo(KernelKeepSource.CONVERSATION)
        assertThat(request?.name).isEqualTo("beach.jpg")
        assertThat(request?.mimeType).isEqualTo("image/jpeg")
        assertThat(request?.width).isEqualTo(1200)
    }

    @Test
    fun `an ephemeral carrier does not leave the hub, so nothing is kept`() = runTest(dispatcher) {
        val vm = hub(carrier(expiresAt = "2099-01-01T00:00:00.000Z", ephemeralDuration = 30))
        val item = vm.state.value.items.single()

        assertThat(vm.kernelKeepRequest(item, item.attachment?.url, isEndToEnd = false)).isNull()
    }

    @Test
    fun `a view-once piece is never kept from the hub`() = runTest(dispatcher) {
        val once = ApiMessageAttachment(id = "a1", mimeType = "image/jpeg", fileUrl = "/api/v1/attachments/file/o.jpg", isViewOnce = true)
        val vm = hub(carrier(piece = once))
        val sameRowInClear = hub(carrier(piece = once.copy(isViewOnce = null))).state.value.items.single()

        assertThat(vm.state.value.items).isEmpty()
        assertThat(vm.kernelKeepRequest(sameRowInClear, sameRowInClear.attachment?.url, isEndToEnd = false)).isNull()
    }

    @Test
    fun `an end-to-end conversation has no address in clear, so the verb does not exist`() = runTest(dispatcher) {
        val vm = hub(carrier())
        val item = vm.state.value.items.single()

        assertThat(vm.kernelKeepRequest(item, item.attachment?.url, isEndToEnd = true)).isNull()
    }

    @Test
    fun `a video of the hub is kept by the url its player reads`() = runTest(dispatcher) {
        val clip = ApiMessageAttachment(id = "v1", mimeType = "video/mp4", fileUrl = "/api/v1/attachments/file/2026/12/clip.mp4", duration = 12)
        val vm = hub(carrier(piece = clip))
        val item = vm.state.value.items.single()
        val played = (vm.launchFor(item, isEndToEnd = false) as MediaHubLaunch.Video).url

        val request = vm.kernelKeepRequest(item, played, isEndToEnd = false)

        assertThat(request?.url).isEqualTo(played)
        assertThat(request?.mimeType).isEqualTo("video/mp4")
        assertThat(request?.durationMs).isEqualTo(12L)
    }

    @Test
    fun `the hub viewers only watch, and keep the page they show`() = runTest(dispatcher) {
        val vm = hub(carrier(id = "m2", piece = ApiMessageAttachment(id = "a2", mimeType = "image/png", fileUrl = "/api/v1/attachments/file/b.png")), carrier())
        val photos = vm.state.value.items

        val actions = mediaHubViewerActions(photos, { it.attachment?.url }, vm, isEndToEnd = false)

        assertThat(actions.offer(0).isEmpty).isTrue()
        assertThat(actions.quickReactions()).isEmpty()
        assertThat(actions.kernelKeepRequest(1)?.url).isEqualTo(photos[1].attachment?.url)
        assertThat(actions.kernelKeepRequest(0)?.url).isEqualTo(photos[0].attachment?.url)
        assertThat(actions.kernelKeepRequest(2)).isNull()
    }

    @Test
    fun `a page whose message is removed while it is watched keeps nothing more`() = runTest(dispatcher) {
        val vm = hub(carrier())
        val photos = vm.state.value.items
        val gone = MutableStateFlow(emptySet<String>())
        val actions = mediaHubViewerActions(photos, { it.attachment?.url }, vm, isEndToEnd = false, gone)
        val leaving = checkNotNull(actions.kernelKeepRequest(0))
        assertThat(leaving.isStillPermitted?.invoke()).isTrue()

        gone.value = setOf(photos[0].messageId)

        assertThat(actions.kernelKeepRequest(0)).isNull()
        assertThat(leaving.isStillPermitted?.invoke()).isFalse()
    }
}
