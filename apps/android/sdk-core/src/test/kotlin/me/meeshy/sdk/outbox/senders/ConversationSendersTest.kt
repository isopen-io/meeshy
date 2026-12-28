package me.meeshy.sdk.outbox.senders

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.model.ReceiptWriteRequest
import me.meeshy.sdk.model.ReceiptWriteResult
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.net.api.ConversationChatRestApi
import me.meeshy.sdk.net.api.ConversationPreferencesUpdate
import me.meeshy.sdk.outbox.ConversationPrefsPayload
import me.meeshy.sdk.outbox.OutboxKind
import me.meeshy.sdk.outbox.SendResult
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

class ConversationSendersTest {

    private val conversationApi = mockk<ConversationApi>()

    private val receipts = mockk<ConversationChatRestApi>()

    private fun unknownRoute() = HttpException(Response.error<Any>(404, """{"message":"Route POST:/x not found","error":"Not Found","statusCode":404}""".toResponseBody()))

    private fun declared(messageLanguages: Boolean = true) = ReceiptWriteRequest(
        type = ReceiptWriteRequest.READ,
        messageIds = listOf("a", "b"),
        language = "fr".takeIf { messageLanguages },
        messageLanguages = mapOf("b" to "en").takeIf { messageLanguages },
        caughtUpToMessageId = "b",
    )

    @Test
    fun `read receipt marks the row conversation as read through the receipts collection, once`() = runTest {
        val handler = ReadReceiptHandler(conversationApi, receipts, senderJson)
        val row = outboxRow(OutboxKind.READ_RECEIPT, targetId = "c1")
        val read = ReceiptWriteRequest(ReceiptWriteRequest.READ)

        coEvery { receipts.writeReceipt("c1", read) } returns accepted(ReceiptWriteResult())
        assertThat(handler.send(row)).isEqualTo(SendResult.Success)

        coEvery { receipts.writeReceipt("c1", read) } returns refused()
        assertThat(handler.send(row)).isEqualTo(SendResult.TransientFailure)

        coEvery { receipts.writeReceipt("c1", read) } throws IOException("offline")
        assertThat(handler.send(row)).isEqualTo(SendResult.TransportFailure)
        coVerify(exactly = 0) { conversationApi.markRead(any()) }
    }

    @Test
    fun `a gateway without the receipts collection is served by the historical address, with the same declaration`() = runTest {
        val handler = ReadReceiptHandler(conversationApi, receipts, senderJson)
        val payload = """{"messageIds":["a","b"],"language":"fr","messageLanguages":{"b":"en"},"caughtUpToMessageId":"b"}"""
        val expected = me.meeshy.sdk.net.api.MarkReadBody(listOf("a", "b"), "fr", mapOf("b" to "en"), "b")
        coEvery { receipts.writeReceipt("c1", any()) } answers { throw unknownRoute() }
        coEvery { conversationApi.markRead("c1") } returns accepted(Unit)
        coEvery { conversationApi.markReadDeclaring("c1", expected) } returns accepted(Unit)

        assertThat(handler.send(outboxRow(OutboxKind.READ_RECEIPT, targetId = "c1"))).isEqualTo(SendResult.Success)
        assertThat(handler.send(outboxRow(OutboxKind.READ_RECEIPT, targetId = "c1", payload = payload))).isEqualTo(SendResult.Success)

        coVerify(exactly = 1) { conversationApi.markRead("c1") }
        coVerify(exactly = 1) { conversationApi.markReadDeclaring("c1", expected) }
    }

    @Test
    fun `a read receipt that declares what was read sends the languages with it`() = runTest {
        val handler = ReadReceiptHandler(conversationApi, receipts, senderJson)
        val payload = """{"messageIds":["a","b"],"language":"fr","messageLanguages":{"b":"en"},"caughtUpToMessageId":"b"}"""
        val row = outboxRow(OutboxKind.READ_RECEIPT, targetId = "c1", payload = payload)
        coEvery { receipts.writeReceipt("c1", declared()) } returns accepted(ReceiptWriteResult())

        assertThat(handler.send(row)).isEqualTo(SendResult.Success)
        coVerify(exactly = 1) { receipts.writeReceipt("c1", declared()) }
    }

    // #26121 — une ligne restée en file avec ses langues ne les dit pas d'une conversation chiffrée de bout en bout.
    @Test
    fun `a read receipt of an end to end conversation leaves without its languages`() = runTest {
        val regime = InMemoryEndToEndRegimeLedger().apply { learn("c1") }
        val handler = ReadReceiptHandler(conversationApi, receipts, senderJson, regime)
        val payload = """{"messageIds":["a","b"],"language":"fr","messageLanguages":{"b":"en"},"caughtUpToMessageId":"b"}"""
        coEvery { receipts.writeReceipt("c1", declared(messageLanguages = false)) } returns accepted(ReceiptWriteResult())

        assertThat(handler.send(outboxRow(OutboxKind.READ_RECEIPT, targetId = "c1", payload = payload))).isEqualTo(SendResult.Success)
    }

    @Test
    fun `mark unread flags the row conversation as unread`() = runTest {
        val handler = MarkUnreadHandler(conversationApi)
        val row = outboxRow(OutboxKind.MARK_UNREAD, targetId = "c1")

        coEvery { conversationApi.markUnread("c1") } returns accepted(Unit)
        assertThat(handler.send(row)).isEqualTo(SendResult.Success)

        coEvery { conversationApi.markUnread("c1") } returns refused()
        assertThat(handler.send(row)).isEqualTo(SendResult.TransientFailure)
    }

    @Test
    fun `conversation prefs sends the whole snapshot field by field`() = runTest {
        val handler = UpdateConversationPrefsHandler(conversationApi, senderJson, io.mockk.mockk(relaxed = true), io.mockk.mockk(relaxed = true), me.meeshy.sdk.outbox.UserStateRollbackEvents())
        val snapshot = ConversationPrefsPayload(
            isPinned = true,
            isMuted = false,
            isArchived = false,
            mentionsOnly = true,
            categoryId = "cat-1",
            customName = "Famille",
            reaction = "❤️",
            tags = listOf("a", "b"),
        )
        val expected = ConversationPreferencesUpdate(
            isPinned = true,
            isMuted = false,
            isArchived = false,
            mentionsOnly = true,
            categoryId = kotlinx.serialization.json.JsonPrimitive("cat-1"),
            customName = "Famille",
            reaction = "❤️",
            tags = listOf("a", "b"),
        )
        coEvery { conversationApi.updatePreferences("c1", expected) } returns accepted(Unit)

        val result = handler.send(
            outboxRow(OutboxKind.UPDATE_CONVERSATION_PREFS, targetId = "c1", payload = encodedPayload(snapshot)),
        )

        assertThat(result).isEqualTo(SendResult.Success)
        coVerify(exactly = 1) { conversationApi.updatePreferences("c1", expected) }
    }

    @Test
    fun `conversation prefs leaves the untouched optional fields unset`() = runTest {
        val handler = UpdateConversationPrefsHandler(conversationApi, senderJson, io.mockk.mockk(relaxed = true), io.mockk.mockk(relaxed = true), me.meeshy.sdk.outbox.UserStateRollbackEvents())
        val snapshot = ConversationPrefsPayload(
            isPinned = false,
            isMuted = true,
            isArchived = false,
            mentionsOnly = false,
        )
        val expected = ConversationPreferencesUpdate(
            isPinned = false,
            isMuted = true,
            isArchived = false,
            mentionsOnly = false,
        )
        coEvery { conversationApi.updatePreferences("c1", expected) } returns refused()

        val result = handler.send(
            outboxRow(OutboxKind.UPDATE_CONVERSATION_PREFS, targetId = "c1", payload = encodedPayload(snapshot)),
        )

        assertThat(result).isEqualTo(SendResult.TransientFailure)
    }

    @Test
    fun `conversation prefs that remove the category send an explicit null on the wire`() = runTest {
        val handler = UpdateConversationPrefsHandler(conversationApi, senderJson, io.mockk.mockk(relaxed = true), io.mockk.mockk(relaxed = true), me.meeshy.sdk.outbox.UserStateRollbackEvents())
        val snapshot = ConversationPrefsPayload(
            isPinned = false,
            isMuted = false,
            isArchived = false,
            mentionsOnly = false,
            clearCategory = true,
        )
        val sent = io.mockk.slot<ConversationPreferencesUpdate>()
        coEvery { conversationApi.updatePreferences("c1", capture(sent)) } returns accepted(Unit)

        handler.send(outboxRow(OutboxKind.UPDATE_CONVERSATION_PREFS, targetId = "c1", payload = encodedPayload(snapshot)))

        val wire = me.meeshy.sdk.net.MeeshyApi.json.encodeToString(ConversationPreferencesUpdate.serializer(), sent.captured)
        assertThat(wire).contains("\"categoryId\":null")
    }

    @Test
    fun `conversation prefs that keep the category untouched omit it on the wire`() = runTest {
        val handler = UpdateConversationPrefsHandler(conversationApi, senderJson, io.mockk.mockk(relaxed = true), io.mockk.mockk(relaxed = true), me.meeshy.sdk.outbox.UserStateRollbackEvents())
        val snapshot = ConversationPrefsPayload(isPinned = true, isMuted = false, isArchived = false, mentionsOnly = false)
        val sent = io.mockk.slot<ConversationPreferencesUpdate>()
        coEvery { conversationApi.updatePreferences("c1", capture(sent)) } returns accepted(Unit)

        handler.send(outboxRow(OutboxKind.UPDATE_CONVERSATION_PREFS, targetId = "c1", payload = encodedPayload(snapshot)))

        val wire = me.meeshy.sdk.net.MeeshyApi.json.encodeToString(ConversationPreferencesUpdate.serializer(), sent.captured)
        assertThat(wire).doesNotContain("categoryId")
    }

    @Test
    fun `conversation prefs with an undecodable payload fails permanently`() = runTest {
        val handler = UpdateConversationPrefsHandler(conversationApi, senderJson, io.mockk.mockk(relaxed = true), io.mockk.mockk(relaxed = true), me.meeshy.sdk.outbox.UserStateRollbackEvents())

        val result = handler.send(outboxRow(OutboxKind.UPDATE_CONVERSATION_PREFS, payload = "{}"))

        assertThat(result).isInstanceOf(SendResult.PermanentFailure::class.java)
    }
}
