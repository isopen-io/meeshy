package me.meeshy.app.conversations

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.AppForegroundSignal
import me.meeshy.sdk.lock.ConversationKernelGate
import me.meeshy.sdk.lock.ConversationUnlockSessionStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.KernelConversations
import me.meeshy.sdk.lock.KernelDoor
import me.meeshy.sdk.lock.KernelOpening
import me.meeshy.sdk.lock.KernelReadiness
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationPreferences
import me.meeshy.sdk.model.ConversationFilter
import me.meeshy.sdk.model.conversationlist.ConversationShelf
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ConversationListShelvesTest {

    private class FakeGate(offered: Boolean, var readiness: KernelReadiness) : ConversationKernelGate {
        override val isOffered = MutableStateFlow(offered)
        var revalidations = 0
        override suspend fun revalidate() {
            revalidations += 1
        }
        override suspend fun readiness(): KernelReadiness = readiness
    }

    private class Bench(scope: TestScope, offersKernel: Boolean, readiness: KernelReadiness) {
        val conversations = listOf(
            ApiConversation(id = "open", title = "Ouvert", type = "group"),
            ApiConversation(id = "secret", title = "Secret", type = "group", unreadCount = 3),
            ApiConversation(
                id = "old",
                title = "Ancien",
                type = "group",
                userPreferences = listOf(ApiConversationPreferences(isArchived = true)),
            ),
        )
        var now = 0L
        val locks = InMemoryConversationLockStore(kernelServed = MutableStateFlow(true))
        val gate = FakeGate(offersKernel, readiness)
        val door = KernelDoor()
        val foreground = AppForegroundSignal()
        val state = MutableStateFlow(ConversationListUiState().withVisible(conversations))
        val notices = mutableListOf<ConversationShelfNotice>()
        val codesAsked = mutableListOf<String>()
        var searchCleared = 0
        val shelves = ConversationListShelves(
            scope = scope.backgroundScope,
            state = state,
            conversations = { conversations },
            lockStore = locks,
            kernel = KernelConversations(locks, ConversationUnlockSessionStore()),
            deps = ConversationShelfDeps(
                gate = gate,
                door = door,
                foreground = foreground,
                codeCheck = StandardTestDispatcher(scope.testScheduler),
                nowMillis = { now },
            ),
            clearSearch = { searchCleared += 1 },
            onLocksRead = {},
            askKernelCode = { codesAsked += it },
        )

        init {
            shelves.notices.onEach { notices += it }.launchIn(scope.backgroundScope)
            shelves.start()
            scope.runCurrent()
        }

        fun listed() = state.value.conversations.map { it.id }
        fun shown() = shelves.reveal.value.shown
        fun pull(): Boolean {
            now += 1_000
            return shelves.notePull()
        }
    }

    private fun TestScope.bench(offersKernel: Boolean = false, readiness: KernelReadiness = KernelReadiness.READY) =
        Bench(this, offersKernel, readiness)

    private fun TestScope.type(bench: Bench, text: String) {
        bench.shelves.onQueryChanged(text)
        advanceTimeBy(ConversationListShelves.CODE_PAUSE_MILLIS + 1)
        runCurrent()
    }

    @Test
    fun `a chat leaves the list the moment it is protected, and comes back once unlocked`() = runTest {
        val bench = bench()
        assertThat(bench.listed()).containsExactly("open", "secret")

        bench.locks.setLock("secret", "1234")
        runCurrent()
        assertThat(bench.listed()).containsExactly("open")

        bench.locks.removeLock("secret")
        runCurrent()
        assertThat(bench.listed()).containsExactly("open", "secret")
    }

    @Test
    fun `lost codes are told on the list, by the message this screen already uses`() = runTest {
        val bench = bench()

        bench.shelves.noteLocksLost()
        runCurrent()

        assertThat(bench.notices).containsExactly(ConversationShelfNotice.LocksLost)
    }

    @Test
    fun `each pull shows one more entry, only the first one refreshes`() = runTest {
        val bench = bench(offersKernel = true)

        assertThat(bench.pull()).isTrue()
        assertThat(bench.shown()).containsExactly(ConversationShelf.ARCHIVES)
        assertThat(bench.pull()).isFalse()
        assertThat(bench.pull()).isFalse()
        assertThat(bench.shown()).containsExactlyElementsIn(ConversationShelf.entries).inOrder()
        runCurrent()
        assertThat(bench.gate.revalidations).isEqualTo(1)
    }

    @Test
    fun `without a Kernel its entry never shows, unless this device already keeps a chat in it`() = runTest {
        val bench = bench(offersKernel = false)
        repeat(4) { bench.pull() }
        assertThat(bench.shown()).doesNotContain(ConversationShelf.KERNEL)

        bench.locks.setLock("secret", "1234")
        bench.locks.moveToKernel("secret")
        runCurrent()
        bench.shelves.putAway()
        repeat(3) { bench.pull() }
        assertThat(bench.shown()).contains(ConversationShelf.KERNEL)
    }

    @Test
    fun `reading further down breaks the sequence`() = runTest {
        val bench = bench()
        bench.pull()

        bench.shelves.noteScroll(depthDp = 500f)

        assertThat(bench.pull()).isTrue()
    }

    @Test
    fun `Protected chats lists them alone, a second touch closes it`() = runTest {
        val bench = bench()
        bench.locks.setLock("secret", "1234")
        runCurrent()
        assertThat(bench.state.value.protectedUnread).isEqualTo(3)

        bench.shelves.onTap(ConversationShelf.PROTECTED)
        assertThat(bench.listed()).containsExactly("secret")

        bench.shelves.onTap(ConversationShelf.PROTECTED)
        assertThat(bench.listed()).containsExactly("open")
    }

    @Test
    fun `Archives never lists a protected chat`() = runTest {
        val bench = bench()
        bench.locks.setLock("old", "1234")
        runCurrent()

        bench.shelves.onTap(ConversationShelf.ARCHIVES)

        assertThat(bench.state.value.selectedFilters).containsExactly(ConversationFilter.ARCHIVED)
        assertThat(bench.listed()).isEmpty()
        assertThat(bench.state.value.archivedCount).isEqualTo(0)
        assertThat(bench.state.value.emptiedShelf).isEqualTo(ConversationShelf.ARCHIVES)
    }

    @Test
    fun `with a code, pulling skips the protected chats and only the code shows them`() = runTest {
        val bench = bench(offersKernel = true)
        bench.locks.setLock("secret", "1234")
        bench.locks.setProtectedCode("sesame")
        runCurrent()
        repeat(4) { bench.pull() }
        assertThat(bench.shown()).doesNotContain(ConversationShelf.PROTECTED)

        type(bench, "sesame")

        assertThat(bench.shown()).contains(ConversationShelf.PROTECTED)
        assertThat(bench.searchCleared).isEqualTo(1)
        assertThat(bench.notices).containsExactly(ConversationShelfNotice.CodeTyped)
    }

    @Test
    fun `a longer word does not type the code on its way, nor does any other word`() = runTest {
        val bench = bench()
        bench.locks.setProtectedCode("sesame")
        runCurrent()

        bench.shelves.onQueryChanged("sesame")
        advanceTimeBy(100)
        type(bench, "sesames")

        assertThat(bench.shown()).isEmpty()
        assertThat(bench.searchCleared).isEqualTo(0)
    }

    @Test
    fun `closed with a code, the protected chats ask for it again`() = runTest {
        val bench = bench()
        bench.locks.setLock("secret", "1234")
        bench.locks.setProtectedCode("sesame")
        runCurrent()
        type(bench, "sesame")
        bench.shelves.onTap(ConversationShelf.PROTECTED)

        bench.shelves.onTap(ConversationShelf.PROTECTED)

        assertThat(bench.shown()).doesNotContain(ConversationShelf.PROTECTED)
    }

    @Test
    fun `a code set from another screen takes back what the pulls had shown`() = runTest {
        val bench = bench()
        repeat(2) { bench.pull() }
        assertThat(bench.shown()).contains(ConversationShelf.PROTECTED)

        bench.locks.setProtectedCode("sesame")
        runCurrent()

        assertThat(bench.shown()).containsExactly(ConversationShelf.ARCHIVES)
    }

    @Test
    fun `leaving the app puts everything away`() = runTest {
        val bench = bench()
        bench.locks.setLock("secret", "1234")
        runCurrent()
        repeat(2) { bench.pull() }
        bench.shelves.onTap(ConversationShelf.PROTECTED)

        bench.foreground.notifyLeft()
        runCurrent()

        assertThat(bench.shown()).isEmpty()
        assertThat(bench.listed()).containsExactly("open")
    }

    @Test
    fun `Kernel is offered in Protected chats only`() = runTest {
        val bench = bench(offersKernel = true)
        bench.locks.setLock("secret", "1234")
        runCurrent()
        assertThat(bench.state.value.canMoveToKernel).isFalse()

        bench.shelves.onTap(ConversationShelf.PROTECTED)

        assertThat(bench.state.value.canMoveToKernel).isTrue()
    }

    @Test
    fun `the Kernel gesture asks the code of the chat first, and moves nothing by itself`() = runTest {
        val bench = bench(offersKernel = true)
        bench.locks.setLock("secret", "1234")
        runCurrent()
        bench.shelves.onTap(ConversationShelf.PROTECTED)

        bench.shelves.requestKernel("secret")
        runCurrent()

        assertThat(bench.codesAsked).containsExactly("secret")
        assertThat(bench.locks.shelter.protectedIds).containsExactly("secret")
        assertThat(bench.notices).isEmpty()
    }

    @Test
    fun `a late answer names no chat once the protected ones are put away`() = runTest {
        val bench = bench(offersKernel = true)
        bench.locks.setLock("secret", "1234")
        runCurrent()
        bench.shelves.onTap(ConversationShelf.PROTECTED)

        bench.shelves.requestKernel("secret")
        bench.shelves.putAway()
        runCurrent()

        assertThat(bench.codesAsked).isEmpty()
    }

    @Test
    fun `a chat gone from the list by the time its code is accepted says it was not put away`() = runTest {
        val bench = bench(offersKernel = true)

        bench.shelves.moveToKernel("gone")
        runCurrent()

        assertThat(bench.notices).containsExactly(ConversationShelfNotice.KernelRefused)
    }

    @Test
    fun `a chat put in the Kernel leaves the protected ones and says where it went`() = runTest {
        val bench = bench(offersKernel = true)
        bench.locks.setLock("secret", "1234")
        runCurrent()
        bench.shelves.onTap(ConversationShelf.PROTECTED)

        bench.shelves.moveToKernel("secret")
        runCurrent()

        assertThat(bench.listed()).isEmpty()
        assertThat(bench.locks.shelter.isInKernel("secret")).isTrue()
        assertThat(bench.notices).containsExactly(ConversationShelfNotice.MovedToKernel("Secret"))
    }

    @Test
    fun `without a Kernel the person is taken to its creation, and a silent server puts nothing away`() = runTest {
        val bench = bench(offersKernel = true, readiness = KernelReadiness.NEEDS_KERNEL)
        bench.locks.setLock("secret", "1234")
        runCurrent()

        bench.shelves.requestKernel("secret")
        runCurrent()
        assertThat(bench.door.requested.value).isEqualTo(KernelOpening.Chats)

        bench.gate.readiness = KernelReadiness.UNKNOWN
        bench.shelves.requestKernel("secret")
        runCurrent()
        assertThat(bench.notices).containsExactly(ConversationShelfNotice.NeedsKernel, ConversationShelfNotice.KernelRefused).inOrder()
        assertThat(bench.codesAsked).isEmpty()
        assertThat(bench.locks.shelter.protectedIds).containsExactly("secret")
    }

    @Test
    fun `a chat that is not protected never goes to the Kernel`() = runTest {
        val bench = bench(offersKernel = true)

        bench.shelves.requestKernel("open")
        runCurrent()

        assertThat(bench.codesAsked).isEmpty()
        assertThat(bench.notices).isEmpty()
        assertThat(bench.locks.shelter.kernelIds).isEmpty()
    }

    @Test
    fun `the Kernel entry opens the Kernel on its chats`() = runTest {
        val bench = bench(offersKernel = true)

        bench.shelves.onTap(ConversationShelf.KERNEL)

        assertThat(bench.door.requested.value).isEqualTo(KernelOpening.Chats)
        assertThat(bench.door.awaited.value).isEqualTo(KernelOpening.Chats)
        assertThat(bench.state.value.scope.showsProtected).isFalse()
    }

    @Test
    fun `protecting a chat says where it is, by pulling or by its code`() = runTest {
        val bench = bench()
        bench.locks.setLock("secret", "1234")
        bench.shelves.noteProtected("secret")
        bench.locks.setProtectedCode("sesame")
        bench.shelves.noteProtected("secret")
        runCurrent()

        assertThat(bench.notices).containsExactly(
            ConversationShelfNotice.Protected("Secret", byCode = false),
            ConversationShelfNotice.Protected("Secret", byCode = true),
        ).inOrder()
    }
}
