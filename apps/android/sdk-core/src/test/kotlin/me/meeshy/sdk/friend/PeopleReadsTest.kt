package me.meeshy.sdk.friend

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.socket.SocketEventNames
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.BlockApi
import me.meeshy.sdk.net.api.FriendApi
import me.meeshy.sdk.socket.SocketEventRegistrar
import me.meeshy.sdk.socket.SocketEventRouter
import me.meeshy.sdk.socket.SocketManager
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.IOException

/** Mes amis, mes demandes et mes blocages se lisent une fois pour tous les écrans, et se relisent dès qu'ils ont pu bouger. */
@RunWith(RobolectricTestRunner::class)
@OptIn(ExperimentalCoroutinesApi::class)
class PeopleReadsTest {

    private var now = 0L
    private var viewer: String? = "me"
    private val reads = PeopleReads(viewer = { viewer }, now = { now })
    private val friendApi = mockk<FriendApi>()
    private val blockApi = mockk<BlockApi>()
    private val friends = FriendRepository(friendApi, mockk(relaxed = true), reads)
    private val blocks = BlockRepository(blockApi, BlockCache(), mockk(relaxed = true), reads)

    private fun served() {
        coEvery { friendApi.friendRequests(any(), any(), any(), any(), any(), any()) } returns ApiResponse(success = true, data = emptyList())
        coEvery { blockApi.listBlocked(any(), any()) } returns ApiResponse(success = true, data = emptyList())
    }

    private fun friendReads(times: Int) =
        coVerify(exactly = times) { friendApi.friendRequests(any(), any(), any(), any(), any(), any()) }

    private fun blockReads(times: Int) = coVerify(exactly = times) { blockApi.listBlocked(any(), any()) }

    @Test
    fun `la liste d'amis puis l'onglet des demandes lisent deux pages, jamais davantage`() = runTest {
        served()

        friends.friendshipGraph("me")
        friends.pendingBothWays()
        friends.acceptedFriendRequests()

        friendReads(times = 2)
    }

    @Test
    fun `deux ecrans qui demandent les blocages ne les lisent qu'une fois, puis de nouveau apres trente secondes`() = runTest {
        served()

        blocks.listBlocked()
        blocks.listBlocked()
        blockReads(times = 1)

        now += PeopleReads.FRESH_FOR_MILLIS
        blocks.listBlocked()
        blockReads(times = 2)
    }

    @Test
    fun `tirer pour rafraichir et bloquer quelqu'un relisent aussitot`() = runTest {
        served()
        blocks.listBlocked()
        friends.pendingBothWays()

        blocks.forgetReads()
        blocks.listBlocked()
        blockReads(times = 2)

        blocks.setBlockedDurably("u2", blocked = true)
        blocks.listBlocked()
        friends.pendingBothWays()
        blockReads(times = 3)
        friendReads(times = 2)
    }

    @Test
    fun `un echec n'est jamais garde, ni ce qu'un autre compte a lu`() = runTest {
        coEvery { blockApi.listBlocked(any(), any()) } throws IOException("offline")
        assertThat(blocks.listBlocked()).isInstanceOf(NetworkResult.Failure::class.java)

        served()
        assertThat(blocks.listBlocked()).isInstanceOf(NetworkResult.Success::class.java)
        viewer = "autre"
        blocks.listBlocked()

        blockReads(times = 3)
    }

    @Test
    fun `chaque evenement qui deplace un lien ou un blocage, et chaque reconnexion, fait relire`() = runTest {
        served()
        val handlers = mutableMapOf<String, (Array<Any>) -> Unit>()
        val reconnected = MutableSharedFlow<Unit>()
        val sockets = mockk<SocketManager>(relaxed = true) { every { didReconnect } returns reconnected }
        val router = SocketEventRouter(
            SocketEventRegistrar { event, callback -> handlers[event] = callback },
            UnconfinedTestDispatcher(testScheduler),
        )
        PeopleReadsBinding(reads, router, sockets, UnconfinedTestDispatcher(testScheduler)).attach()

        val moves = listOf(
            SocketEventNames.FRIEND_REQUEST_CANCELLED to "{}",
            SocketEventNames.FRIEND_REQUEST_REJECTED to "{}",
            SocketEventNames.RELATION_LEVEL_RAISED to "{}",
            SocketEventNames.RELATION_LEVEL_LOWERED to "{}",
            SocketEventNames.NOTIFICATION_NEW to """{"type":"friend_request"}""",
        )
        friends.pendingBothWays()
        moves.forEach { (event, body) ->
            handlers.getValue(event)(arrayOf(JSONObject(body)))
            friends.pendingBothWays()
        }
        friendReads(times = 1 + moves.size)

        handlers.getValue(SocketEventNames.NOTIFICATION_NEW)(arrayOf(JSONObject("""{"type":"new_message"}""")))
        friends.pendingBothWays()
        friendReads(times = 1 + moves.size)

        blocks.listBlocked()
        handlers.getValue(SocketEventNames.USER_BLOCKED_BY_ME)(arrayOf(JSONObject("{}")))
        blocks.listBlocked()
        handlers.getValue(SocketEventNames.USER_UNBLOCKED_BY_ME)(arrayOf(JSONObject("{}")))
        blocks.listBlocked()
        reconnected.emit(Unit)
        blocks.listBlocked()
        blockReads(times = 4)
    }
}
