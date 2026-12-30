package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.cache.CacheResult
import me.meeshy.sdk.cache.valueOrNull
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.model.ApiConversation
import org.junit.Test

/** Transférer un message ne propose pas un chat rangé dans le Kernel (#26785). */
class NameableConversationsControllerTest {

    private val locks = InMemoryConversationLockStore(MutableStateFlow(true)).apply {
        setMasterPin("123456")
        setLock("kept", "1111")
        check(moveToKernel("kept"))
    }
    private val followed = MutableStateFlow<CacheResult<List<ApiConversation>>>(
        CacheResult.Fresh(listOf(ApiConversation(id = "kept"), ApiConversation(id = "free")), ageMillis = 0),
    )

    @Test
    fun `the chats a message can be forwarded to leave out those the Kernel keeps`() = runTest {
        val controllers = ChatControllers(setOf(NameableConversationsController(locks)))

        assertThat(controllers.nameable(followed).first().valueOrNull?.map { it.id }).containsExactly("free")
    }

    @Test
    fun `a conversation screen without this controller follows the list as it is`() {
        assertThat(ChatControllers(emptySet()).nameable(followed)).isSameInstanceAs(followed)
    }
}
