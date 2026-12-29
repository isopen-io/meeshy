package me.meeshy.app.chat.share

import android.net.Uri
import androidx.work.WorkManager
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import me.meeshy.app.chat.IncomingSharePiece
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.friend.BlockCache
import me.meeshy.sdk.friend.BlockedListRepository
import me.meeshy.sdk.friend.FriendListRepository
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.media.MediaUploadQueue
import me.meeshy.sdk.media.PendingMediaPreview
import me.meeshy.sdk.media.PendingMediaPreviewing
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.PostShareTarget
import me.meeshy.sdk.model.share.ShareSendBarState
import me.meeshy.sdk.model.share.ShareSubject
import me.meeshy.sdk.network.NetworkMonitor
import me.meeshy.sdk.outbox.OutOfThreadAdmission
import me.meeshy.sdk.outbox.OutOfThreadSendGate
import me.meeshy.sdk.post.PostShareLinkService
import me.meeshy.sdk.session.SessionRepository
import org.junit.After
import org.junit.Before
import org.junit.Test

/** #26812 — la feuille d'un partage entrant se montre avant la copie des pièces, et chaque copie la rejoint sans rien effacer. */
@OptIn(ExperimentalCoroutinesApi::class)
class ShareSheetArrivalTest {

    private val dispatcher = StandardTestDispatcher()

    @Before
    fun setUp() = Dispatchers.setMain(dispatcher)

    @After
    fun tearDown() = Dispatchers.resetMain()

    /** Ce qui sort de la feuille, dans l'ordre : `file:`, `bubble`, `sharp:`. */
    private val left = mutableListOf<String>()

    private val previews = object : PendingMediaPreviewing {
        override suspend fun keep(cmid: String, thumbnailPath: String?, effects: MessageEffects): String? = null
        override suspend fun render(cmid: String, item: MediaUploadItem, effects: MessageEffects): PendingMediaPreview? = null
        override suspend fun keepSharp(cmid: String, item: MediaUploadItem, effects: MessageEffects) {
            left += "sharp:${item.fileName}"
        }

        override suspend fun release(attachments: List<ApiMessageAttachment>) = Unit
    }

    private fun sheet(): ShareSheetViewModel {
        val conversations = mockk<ConversationRepository>(relaxed = true)
        val known = listOf(ApiConversation(id = "c1", type = "group", title = "Équipe"))
        every { conversations.conversationsStream(any(), any()) } returns flowOf(CacheResult.Fresh(known, ageMillis = 0))
        val messages = mockk<MessageRepository>(relaxed = true)
        coEvery {
            messages.sendOptimistic(conversationId = any(), content = any(), originalLanguage = any(), sender = any(), messageType = any(), attachmentUploadCmids = any(), attachments = any())
        } coAnswers { "bubble".also { left += it } }
        val session = mockk<SessionRepository>(relaxed = true)
        every { session.currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me"))
        every { session.hasResolvedStoredSession } returns MutableStateFlow(true)
        val queue = mockk<MediaUploadQueue>(relaxed = true)
        coEvery { queue.enqueue(any(), any(), any()) } coAnswers { firstArg<MediaUploadItem>().fileName.also { left += "file:$it" } }
        val friends = mockk<FriendListRepository>(relaxed = true)
        coEvery { friends.cachedSnapshot() } returns emptyList()
        val blocked = mockk<BlockedListRepository>(relaxed = true)
        coEvery { blocked.cachedSnapshot() } returns null
        val network = mockk<NetworkMonitor>(relaxed = true)
        every { network.isOnline } returns MutableStateFlow(true)
        val links = mockk<PostShareLinkService>()
        coEvery { links.resolve(any(), any()) } returns PostShareTarget("https://meeshy.me/post/x", tracked = false)
        return ShareSheetViewModel(
            conversations, messages, session, mockk<WorkManager>(relaxed = true), queue, friends, blocked, BlockCache(), network,
            OutOfThreadSendGate { OutOfThreadAdmission.SEND }, links, previews,
        )
    }

    private val files = mutableMapOf<String, MediaUploadItem>()

    private fun piece(rank: Int, name: String): IncomingSharePiece =
        IncomingSharePiece(rank, mockk<Uri>(), "image/jpeg", MutableStateFlow(null))
            .also { files[it.key] = MediaUploadItem(byteArrayOf(1), name, "image/jpeg") }

    private fun IncomingSharePiece.copied(): IncomingSharePiece = copy(file = files.getValue(key))

    private fun ShareSheetViewModel.pickEquipe() = toggle(model(state.value).sections.recents.single())

    private fun ShareSheetViewModel.shownKeys(): List<String> =
        (state.value.subject as ShareSubject.Incoming).media.mapNotNull { it.id }

    private fun TestScope.sentBy(vm: ShareSheetViewModel): List<String> {
        left.clear()
        vm.send()
        advanceUntilIdle()
        return left.toList()
    }

    @Test
    fun every_piece_is_shown_before_its_copy_and_a_recipient_can_already_be_chosen() = runTest(dispatcher) {
        val vm = sheet()

        vm.bindArriving("regarde", listOf(piece(0, "a.jpg"), piece(1, "b.jpg")))
        advanceUntilIdle()
        vm.pickEquipe()

        assertThat(vm.shownKeys()).containsExactly("incoming:0", "incoming:1").inOrder()
        assertThat(vm.state.value.preparing.keys).containsExactly("incoming:0", "incoming:1")
        assertThat(vm.model(vm.state.value).selectedIds).containsExactly("conv:c1")
    }

    @Test
    fun an_arriving_copy_never_clears_the_recipient_the_caption_nor_the_order() = runTest(dispatcher) {
        val vm = sheet()
        val (a, b, c) = listOf(piece(0, "a.jpg"), piece(1, "b.jpg"), piece(2, "c.jpg"))
        vm.bindArriving(null, listOf(a, b, c))
        advanceUntilIdle()
        vm.pickEquipe()
        vm.onCaptionChange("nos vacances")
        vm.moveIncoming("incoming:2", -1)

        vm.bindArriving(null, listOf(a, b, c.copied()))
        vm.bindArriving(null, listOf(a.copied(), b, c.copied()))
        advanceUntilIdle()

        assertThat(vm.model(vm.state.value).selectedIds).containsExactly("conv:c1")
        assertThat(vm.model(vm.state.value).caption).isEqualTo("nos vacances")
        assertThat(vm.shownKeys()).containsExactly("incoming:0", "incoming:2", "incoming:1").inOrder()
        assertThat(vm.state.value.preparing.keys).containsExactly("incoming:1")
    }

    @Test
    fun sending_waits_for_every_kept_piece_says_so_and_then_sends_them_all_in_order() = runTest(dispatcher) {
        val vm = sheet()
        val (a, b) = listOf(piece(0, "a.jpg"), piece(1, "b.jpg"))
        vm.bindArriving(null, listOf(a, b.copied()))
        advanceUntilIdle()
        vm.pickEquipe()

        assertThat(sentBy(vm)).isEmpty()
        assertThat(vm.state.value.sendBar?.banners).contains(ShareSendBarState.Banner.Preparing(ready = 1, total = 2))

        vm.bindArriving(null, listOf(a.copied(), b.copied()))
        advanceUntilIdle()

        assertThat(sentBy(vm).filter { it.startsWith("file:") }).containsExactly("file:a.jpg", "file:b.jpg").inOrder()
    }

    @Test
    fun a_piece_whose_copy_failed_leaves_with_its_notice_and_the_others_are_sent() = runTest(dispatcher) {
        val vm = sheet()
        val (a, b) = listOf(piece(0, "a.jpg"), piece(1, "b.jpg"))
        vm.bindArriving(null, listOf(a, b))
        advanceUntilIdle()
        vm.pickEquipe()

        vm.bindArriving(null, listOf(b.copied()), notices = listOf("Une pièce n'a pas pu être préparée"))
        advanceUntilIdle()

        assertThat(vm.shownKeys()).containsExactly("incoming:1")
        assertThat(vm.model(vm.state.value).notices).containsExactly("Une pièce n'a pas pu être préparée")
        assertThat(sentBy(vm).filter { it.startsWith("file:") }).containsExactly("file:b.jpg")
    }

    @Test
    fun removing_a_piece_still_being_copied_tells_the_host_and_never_brings_it_back() = runTest(dispatcher) {
        val vm = sheet()
        val (a, b) = listOf(piece(0, "a.jpg"), piece(1, "b.jpg"))
        val kept = mutableListOf<Set<String>>()
        val collecting = launch { vm.keptIncoming.collect { kept += it } }
        vm.bindArriving(null, listOf(a, b))
        advanceUntilIdle()
        vm.pickEquipe()

        vm.removeIncoming("incoming:0")
        advanceUntilIdle()
        vm.bindArriving(null, listOf(a.copied(), b.copied()))
        advanceUntilIdle()

        assertThat(kept).containsExactly(setOf("incoming:0", "incoming:1"), setOf("incoming:1")).inOrder()
        assertThat(vm.remainingSources()).containsExactly(b.source)
        assertThat(sentBy(vm).filter { it.startsWith("file:") }).containsExactly("file:b.jpg")
        collecting.cancel()
    }

    @Test
    fun the_sharp_copies_are_written_once_the_last_bubble_is_posed() = runTest(dispatcher) {
        val vm = sheet()
        vm.bindArriving(null, listOf(piece(0, "a.jpg").copied(), piece(1, "b.jpg").copied()))
        advanceUntilIdle()
        vm.pickEquipe()

        assertThat(sentBy(vm)).containsExactly("file:a.jpg", "bubble", "file:b.jpg", "bubble", "sharp:a.jpg", "sharp:b.jpg").inOrder()
    }
}
