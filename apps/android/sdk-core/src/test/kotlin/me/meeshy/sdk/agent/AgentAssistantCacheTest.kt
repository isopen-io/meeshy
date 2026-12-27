package me.meeshy.sdk.agent

import com.google.common.truth.Truth.assertThat
import java.io.IOException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.model.agent.AgentAssistantState
import me.meeshy.sdk.model.agent.AgentQuota
import me.meeshy.sdk.model.agent.AgentReplyLength
import me.meeshy.sdk.model.agent.AgentSettings
import me.meeshy.sdk.model.agent.AgentTone
import me.meeshy.sdk.preferences.InMemoryPreferenceSnapshotStore
import me.meeshy.sdk.preferences.PreferenceSnapshotStore
import org.junit.Test

/** Le dernier état connu, rangé PAR COMPTE : il porte des centres d'intérêt que le compte suivant n'a pas à lire. */
class AgentAssistantCacheTest {

    private val known = AgentAssistantState(
        available = false, provider = null, granted = true, policyVersion = "v1", conversationId = null,
        quota = AgentQuota(limit = 30, remaining = 4),
        settings = AgentSettings(AgentTone.CALM, AgentReplyLength.LONG, "es", listOf("cuisine"), listOf("politique")),
    )
    private val clock = object : CacheClock {
        override fun nowMillis(): Long = 1_000L
    }
    private val store = InMemoryPreferenceSnapshotStore()
    private val cache = AgentAssistantCache(store, clock)

    @Test
    fun `the state kept for an account is read back by that account only`() = runTest {
        cache.write("u1", known)

        assertThat(cache.read("u1")).isEqualTo(known)
        assertThat(cache.read("u2")).isNull()
        assertThat(cache.read(null)).isNull()
    }

    @Test
    fun `nothing is kept without an account`() = runTest {
        cache.write(null, known)

        assertThat(cache.read(null)).isNull()
    }

    @Test
    fun `closing the session forgets it`() = runTest {
        cache.write("u1", known)

        store.clearAll()

        assertThat(cache.read("u1")).isNull()
    }

    @Test
    fun `a state the device cannot read or write is no state, never a crash`() = runTest {
        val broken = object : PreferenceSnapshotStore {
            override fun observe(key: String): Flow<String?> = flow { throw IOException("disque") }
            override fun lastSyncedAt(key: String): Flow<Long?> = flow { throw IOException("disque") }
            override suspend fun save(key: String, payload: String, syncedAtMillis: Long) = throw IOException("disque plein")
            override suspend fun clearAll() = Unit
        }

        AgentAssistantCache(broken, clock).write("u1", known)
        assertThat(AgentAssistantCache(broken, clock).read("u1")).isNull()

        store.save("agent-assistant:u1", "{illisible", 0L)
        assertThat(cache.read("u1")).isNull()
    }
}
