package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.preferences.InMemoryPreferenceSnapshotStore
import org.junit.Test

/** L'offre de tout traduire ne revient pas dans une conversation où elle a paru (#26427). */
class ConversationTranslationOfferMemoryTest {

    private val store = InMemoryPreferenceSnapshotStore()
    private val memory = ConversationTranslationOfferMemory(store, object : CacheClock { override fun nowMillis() = 0L })

    @Test
    fun `a conversation is remembered for its account alone`() = runTest {
        memory.remember("c1", "a")

        assertThat(memory.wasShown("c1", "a")).isTrue()
        assertThat(memory.wasShown("c2", "a")).isFalse()
        assertThat(memory.wasShown("c1", "b")).isFalse()
    }

    @Test
    fun `the memory is bounded and forgets the oldest first`() = runTest {
        repeat(ConversationTranslationOfferMemory.CAPACITY + 1) { memory.remember("c$it", "a") }

        assertThat(memory.wasShown("c0", "a")).isFalse()
        assertThat(memory.wasShown("c1", "a")).isTrue()
    }

    @Test
    fun `signing out wipes it`() = runTest {
        memory.remember("c1", "a")
        store.clearAll()

        assertThat(memory.wasShown("c1", "a")).isFalse()
    }
}
