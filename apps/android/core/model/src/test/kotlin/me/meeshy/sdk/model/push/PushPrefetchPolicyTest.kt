package me.meeshy.sdk.model.push

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.socket.ServerCapabilities
import org.junit.Test

class PushPrefetchPolicyTest {
    private fun payload(type: String?, conversationId: String? = "c1", messageId: String? = "m1", postId: String? = null) =
        PushPayload(type = type, conversationId = conversationId, messageId = messageId, postId = postId)

    @Test
    fun `message reply and mention arrivals are prefetched and acknowledged`() {
        listOf("new_message", "message_reply", "user_mentioned").forEach { type ->
            val plan = PushPrefetchPolicy.plan(payload(type))
            assertThat(plan.message).isEqualTo(PushMessageRef("c1", "m1"))
            assertThat(plan.deliveryReceipt).isEqualTo(PushMessageRef("c1", "m1"))
        }
    }

    @Test
    fun `a reaction never writes a message`() {
        val plan = PushPrefetchPolicy.plan(payload("message_reaction"))
        assertThat(plan.isEmpty).isTrue()
    }

    @Test
    fun `joining a conversation acknowledges delivery without fetching a message`() {
        val plan = PushPrefetchPolicy.plan(payload("added_to_conversation"))
        assertThat(plan.message).isNull()
        assertThat(plan.deliveryReceipt).isNotNull()
    }

    @Test
    fun `a social push prefetches its post only`() {
        val plan = PushPrefetchPolicy.plan(payload("post_comment", conversationId = null, messageId = null, postId = "p1"))
        assertThat(plan).isEqualTo(PushPrefetchPlan(postId = "p1"))
    }

    @Test
    fun `a locked conversation fetches no message but still acknowledges delivery`() {
        listOf("new_message", "message_reply", "user_mentioned").forEach { type ->
            val plan = PushPrefetchPolicy.plan(payload(type), conversationLocked = true)
            assertThat(plan.message).isNull()
            assertThat(plan.deliveryReceipt).isEqualTo(PushMessageRef("c1", "m1"))
        }
    }

    private val arrivals =
        listOf("new_message", "message_reply", "reply", "message_forwarded", "user_mentioned", "voicemail")

    @Test
    fun `a message the live socket already delivered is neither fetched nor acknowledged`() {
        arrivals.forEach { type ->
            val plan = PushPrefetchPolicy.plan(
                payload(type),
                messageHeld = true,
                liveCapabilities = setOf(ServerCapabilities.AUTO_DELIVERY),
            )
            assertThat(plan.isEmpty).isTrue()
        }
    }

    @Test
    fun `a held message is still fetched and acknowledged without a socket or against an earlier gateway`() {
        listOf(emptySet(), setOf("jeton-inconnu")).forEach { capabilities ->
            arrivals.forEach { type ->
                val plan = PushPrefetchPolicy.plan(payload(type), messageHeld = true, liveCapabilities = capabilities)
                assertThat(plan.message).isEqualTo(PushMessageRef("c1", "m1"))
                assertThat(plan.deliveryReceipt).isEqualTo(PushMessageRef("c1", "m1"))
            }
        }
    }

    @Test
    fun `a message the live socket has not brought is fetched and acknowledged`() {
        val plan = PushPrefetchPolicy.plan(
            payload("new_message"),
            messageHeld = false,
            liveCapabilities = setOf(ServerCapabilities.AUTO_DELIVERY),
        )
        assertThat(plan.message).isEqualTo(PushMessageRef("c1", "m1"))
        assertThat(plan.deliveryReceipt).isEqualTo(PushMessageRef("c1", "m1"))
    }

    @Test
    fun `a social push still prefetches its post when the message it names is held`() {
        val plan = PushPrefetchPolicy.plan(
            payload("post_comment", postId = "p1"),
            messageHeld = true,
            liveCapabilities = setOf(ServerCapabilities.AUTO_DELIVERY),
        )
        assertThat(plan).isEqualTo(PushPrefetchPlan(postId = "p1"))
    }

    @Test
    fun `missing identifiers or type yield an empty plan`() {
        assertThat(PushPrefetchPolicy.plan(payload("new_message", messageId = null)).isEmpty).isTrue()
        assertThat(PushPrefetchPolicy.plan(payload("new_message", conversationId = " ")).isEmpty).isTrue()
        assertThat(PushPrefetchPolicy.plan(payload(null)).isEmpty).isTrue()
        assertThat(PushPrefetchPolicy.plan(payload("post_like", postId = null)).isEmpty).isTrue()
    }
}
