package me.meeshy.sdk.lock

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.security.InMemorySecureStore
import org.junit.Test

/** Ce que les écrans autres que la liste, les widgets et les raccourcis peuvent nommer (#26785). */
@OptIn(ExperimentalCoroutinesApi::class)
class NameableConversationsTest {

    private val served = MutableStateFlow(true)
    private val vault = InMemorySecureStore()
    private val locks = InMemoryConversationLockStore(served, vault).apply {
        setMasterPin("123456")
        setLock("coded", "1111")
        setLock("kept", "2222")
        check(moveToKernel("kept"))
    }
    private val all = listOf("free", "coded", "kept").map { ApiConversation(id = it) }

    private fun List<ApiConversation>.ids() = map { it.id }

    @Test
    fun `another screen names everything but what the Kernel keeps`() {
        assertThat(locks.nameable(all).ids()).containsExactly("free", "coded").inOrder()
    }

    @Test
    fun `out of the app no protected chat appears, kept or not`() {
        assertThat(locks.unprotected(all).ids()).containsExactly("free")
    }

    @Test
    fun `a lock that cannot be read counts as set out of the app`() {
        val unreadable = object : ConversationLockStore by locks {
            override fun isLocked(conversationId: String) = false
            override fun isLockedOrUnknown(conversationId: String) = conversationId == "free"
        }

        assertThat(unreadable.unprotected(all).ids()).containsExactly("coded", "kept").inOrder()
    }

    @Test
    fun `when this server no longer serves the Kernel its chats are named again, still protected`() {
        served.value = false

        assertThat(locks.nameable(all).ids()).containsExactly("free", "coded", "kept").inOrder()
        assertThat(locks.unprotected(all).ids()).containsExactly("free")
    }

    @Test
    fun `a chat put away while a list is open leaves it at once, and comes back`() = runTest(UnconfinedTestDispatcher()) {
        val seen = mutableListOf<List<String>>()
        val job = launch { MutableStateFlow(all).nameableUnder(locks).collect { seen += it.ids() } }

        locks.moveToKernel("coded")
        locks.removeFromKernel("coded")
        job.cancel()

        assertThat(seen.distinct()).containsExactly(listOf("free", "coded"), listOf("free")).inOrder()
        assertThat(seen.last()).containsExactly("free", "coded")
    }

    @Test
    fun `every reading of the cache is filtered, and stays the same kind of reading`() = runTest {
        val readings = listOf(
            CacheResult.Fresh(all, ageMillis = 1),
            CacheResult.Stale(all, ageMillis = 2),
            CacheResult.Syncing(all),
            CacheResult.Syncing(null),
            CacheResult.Empty,
            CacheResult.Failed(error = IllegalStateException(), value = all),
        )

        val shown = readings.map { MutableStateFlow<CacheResult<List<ApiConversation>>>(it).nameableUnder(locks).first() }

        assertThat(shown.map { it::class }).isEqualTo(readings.map { it::class })
        assertThat(shown.map { it.valueOrNull?.ids() }).containsExactly(
            listOf("free", "coded"), listOf("free", "coded"), listOf("free", "coded"), null, null, listOf("free", "coded"),
        ).inOrder()
    }
}
