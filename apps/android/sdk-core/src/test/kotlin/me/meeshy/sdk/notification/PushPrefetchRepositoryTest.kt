package me.meeshy.sdk.notification

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.conversation.ConversationRefreshSignal
import me.meeshy.sdk.conversation.MessageEntityFactory
import me.meeshy.sdk.conversation.MessageIngestPipeline
import me.meeshy.sdk.conversation.MinimalMessageIngest
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.InMemoryOpenAccount
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MinimalMessageSeed
import me.meeshy.sdk.model.push.PushPayload
import me.meeshy.sdk.model.socket.ServerCapabilities
import me.meeshy.sdk.net.InMemoryTokenStore
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.socket.SocketManager
import me.meeshy.sdk.sync.DeliveryReceiptSender
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PushPrefetchRepositoryTest {

    private class Setup(
        signedIn: Boolean = true,
        locks: ConversationLockStore = InMemoryConversationLockStore(),
        socketOpen: Boolean = false,
        announced: Set<String> = emptySet(),
    ) {
        val database: MeeshyDatabase = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java,
        ).allowMainThreadQueries().build()
        val messageApi = mockk<MessageApi>()
        val receipts = mockk<DeliveryReceiptSender> { coEvery { acknowledge(any()) } returns NetworkResult.Success(Unit) }
        val connection = mockk<SocketManager> {
            every { isConnected } returns socketOpen
            every { serverCapabilities } returns MutableStateFlow(announced)
        }
        val clock = object : CacheClock { override fun nowMillis() = 42L }
        val prefetchedPosts = mutableListOf<String>()
        val tokens: TokenStore = InMemoryTokenStore().apply {
            if (signedIn) {
                jwt = "jwt"
                userId = "me"
            }
        }
        val repository = PushPrefetchRepository(
            database = database,
            clock = clock,
            signal = ConversationRefreshSignal(),
            messageApi = messageApi,
            receipts = receipts,
            connection = connection,
            posts = PushPostPrefetcher { prefetchedPosts += it },
            tokenStore = tokens,
            lockStore = locks,
        )

        fun serve(message: ApiMessage) {
            coEvery { messageApi.listAround("c1", "m1", any()) } returns ApiResponse(success = true, data = listOf(message))
        }

        /** Le message tel que `message:new` l'a posé en base : la charge servie, par le vrai décodeur et la vraie fusion. */
        suspend fun receiveOverSocket() {
            MessageIngestPipeline(database).ingest(listOf(MeeshyApi.json.decodeFromString<ApiMessage>(MESSAGE_NEW)), 41L)
        }

        /** Le même push, tel que son pré-enregistrement (`MessagePrePersistObserver`) l'a écrit juste avant. */
        suspend fun seedFrom(push: PushPayload) {
            MinimalMessageIngest(database, clock, ConversationRefreshSignal())
                .ingest(checkNotNull(MinimalMessageSeed.fromPush(push)))
        }
    }

    private companion object {
        val AUTO_DELIVERY = setOf(ServerCapabilities.AUTO_DELIVERY)

        const val MESSAGE_NEW = """{"id":"m1","conversationId":"c1","senderId":"p1","content":"Hello","originalLanguage":"en",
            "messageType":"text","messageSource":"user","createdAt":"2026-06-01T10:00:00.000Z",
            "sender":{"id":"p1","userId":"u1","displayName":"Ana","type":"user"},"translations":[]}"""
    }

    private fun message(content: String = "Hello") =
        ApiMessage(id = "m1", conversationId = "c1", senderId = "u1", content = content, createdAt = "2026-06-01T10:00:00Z")

    private fun push(type: String, postId: String? = null) =
        PushPayload(type = type, conversationId = "c1", messageId = "m1", postId = postId)

    @Test
    fun `an arriving message is inserted with its original content and acknowledged`() = runTest {
        val s = Setup().also { it.serve(message("Hello")) }

        s.repository.prefetch(push("new_message"))

        assertThat(s.database.messageDao().find("m1")?.payload).contains("Hello")
        coVerify { s.receipts.acknowledge("c1") }
    }

    @Test
    fun `an existing row is never replaced`() = runTest {
        val s = Setup().also { it.serve(message("Hello")) }
        val delivered = message("Rich").copy(sender = ApiMessageSender(userId = "u1", displayName = "Ana"))
        s.database.messageDao().upsertAll(listOf(MessageEntityFactory.cached(delivered, 1L)))

        s.repository.prefetch(push("message_reply"))

        assertThat(s.database.messageDao().find("m1")?.payload).contains("Rich")
    }

    @Test
    fun `a message the live socket delivered costs neither a read nor a receipt`() = runTest {
        val s = Setup(socketOpen = true, announced = AUTO_DELIVERY)
        s.receiveOverSocket()

        listOf("new_message", "message_reply", "user_mentioned").forEach { s.repository.prefetch(push(it)) }

        coVerify(exactly = 0) { s.messageApi.listAround(any(), any(), any()) }
        coVerify(exactly = 0) { s.receipts.acknowledge(any()) }
        assertThat(s.database.messageDao().find("m1")?.payload).contains("Ana")
    }

    @Test
    fun `a gateway that announces nothing still gets its receipt for a held message`() = runTest {
        val s = Setup(socketOpen = true).also { it.serve(message()) }
        s.receiveOverSocket()

        s.repository.prefetch(push("new_message"))

        coVerify(exactly = 1) { s.messageApi.listAround("c1", "m1", any()) }
        coVerify(exactly = 1) { s.receipts.acknowledge("c1") }
    }

    @Test
    fun `a socket closed in the background vouches for nothing, whatever its last connection announced`() = runTest {
        val s = Setup(socketOpen = false, announced = AUTO_DELIVERY).also { it.serve(message()) }
        s.receiveOverSocket()

        s.repository.prefetch(push("new_message"))

        coVerify(exactly = 1) { s.receipts.acknowledge("c1") }
    }

    @Test
    fun `a message the live socket has not brought yet is fetched and acknowledged`() = runTest {
        val s = Setup(socketOpen = true, announced = AUTO_DELIVERY).also { it.serve(message("Hello")) }

        s.repository.prefetch(push("new_message"))

        assertThat(s.database.messageDao().find("m1")?.payload).contains("Hello")
        coVerify(exactly = 1) { s.receipts.acknowledge("c1") }
    }

    /** Un push qui décrit assez le message pour que son pré-enregistrement en écrive la ligne minimale. */
    private fun seedingPush() =
        push("new_message").copy(
            body = "Message texte", content = "Hello", originalLanguage = "en", senderId = "u1", createdAt = "2026-06-01T10:00:00.000Z",
        )

    @Test
    fun `the message fetched completes the row its own push has just seeded`() = runTest {
        val served = message("Hello").copy(
            sender = ApiMessageSender(userId = "u1", displayName = "Ana"),
            attachments = listOf(ApiMessageAttachment(id = "a1", fileUrl = "https://cdn/a1.jpg")),
        )
        val s = Setup().also { it.serve(served) }
        s.seedFrom(seedingPush())

        s.repository.prefetch(seedingPush())

        val row = MeeshyApi.json.decodeFromString<ApiMessage>(checkNotNull(s.database.messageDao().find("m1")).payload)
        assertThat(row.content).isEqualTo("Hello")
        assertThat(row.sender?.displayName).isEqualTo("Ana")
        assertThat(row.attachments.map { it.id }).containsExactly("a1")
        assertThat(s.database.messageDao().listForConversation("c1")).hasSize(1)
    }

    @Test
    fun `a push without the text of its message seeds nothing, and the message fetched is written whole`() = runTest {
        val push = seedingPush().copy(body = "Image haute définition", content = null, originalLanguage = null)
        val s = Setup().also { it.serve(message("").copy(attachments = listOf(ApiMessageAttachment(id = "a1", fileUrl = "https://cdn/a1.jpg")))) }

        assertThat(MinimalMessageSeed.fromPush(push)).isNull()
        s.repository.prefetch(push)

        val payload = checkNotNull(s.database.messageDao().find("m1")).payload
        assertThat(payload).contains("https://cdn/a1.jpg")
        assertThat(payload).doesNotContain("Image haute")
    }

    @Test
    fun `the row this very push has just written does not pass for a delivery by the socket`() = runTest {
        val s = Setup(socketOpen = true, announced = AUTO_DELIVERY).also { it.serve(message()) }
        s.seedFrom(seedingPush())

        s.repository.prefetch(seedingPush())

        coVerify(exactly = 1) { s.receipts.acknowledge("c1") }
    }

    @Test
    fun `the row another push of the same message has seeded does not pass for a delivery either`() = runTest {
        val otherPushes = listOf(
            push("user_mentioned"),
            seedingPush().copy(content = "Hello, corrected"),
            seedingPush().copy(type = "message_reply", content = "Bonjour", originalLanguage = "fr"),
        )

        otherPushes.forEach { other ->
            val s = Setup(socketOpen = true, announced = AUTO_DELIVERY).also { it.serve(message()) }
            s.seedFrom(seedingPush())

            s.repository.prefetch(other)

            coVerify(exactly = 1) { s.receipts.acknowledge("c1") }
        }
    }

    @Test
    fun `the row this push had seeded counts as delivered once the live socket has completed it`() = runTest {
        val s = Setup(socketOpen = true, announced = AUTO_DELIVERY)
        s.seedFrom(seedingPush())
        s.receiveOverSocket()

        s.repository.prefetch(seedingPush())

        coVerify(exactly = 0) { s.messageApi.listAround(any(), any(), any()) }
        coVerify(exactly = 0) { s.receipts.acknowledge(any()) }
        assertThat(s.database.messageDao().find("m1")?.payload).contains("Ana")
    }

    @Test
    fun `a reaction writes nothing and fetches nothing`() = runTest {
        val s = Setup()

        s.repository.prefetch(push("message_reaction"))

        assertThat(s.database.messageDao().find("m1")).isNull()
        coVerify(exactly = 0) { s.messageApi.listAround(any(), any(), any()) }
        coVerify(exactly = 0) { s.receipts.acknowledge(any()) }
    }

    @Test
    fun `nothing is written without a signed-in user`() = runTest {
        val s = Setup(signedIn = false).also { it.serve(message()) }

        s.repository.prefetch(push("new_message"))

        assertThat(s.database.messageDao().find("m1")).isNull()
        coVerify(exactly = 0) { s.messageApi.listAround(any(), any(), any()) }
    }

    @Test
    fun `a network failure is swallowed and the post is still prefetched`() = runTest {
        val s = Setup()
        coEvery { s.messageApi.listAround(any(), any(), any()) } throws java.io.IOException("offline")

        s.repository.prefetch(push("new_message"))
        s.repository.prefetch(PushPayload(type = "post_comment", postId = "p9"))

        assertThat(s.database.messageDao().find("m1")).isNull()
        assertThat(s.prefetchedPosts).containsExactly("p9")
    }

    @Test
    fun `a plaintext message in an end-to-end conversation is refused`() = runTest {
        val s = Setup().also { it.serve(message("clair")) }

        s.repository.prefetch(push("new_message").copy(conversationEncryptionMode = "e2ee"))

        assertThat(s.database.messageDao().find("m1")).isNull()
    }

    @Test
    fun `the message of a locked conversation is neither fetched nor written, and delivery is still acknowledged`() = runTest {
        val locks = InMemoryConversationLockStore().also { it.setLock("c1", "1234") }
        val s = Setup(locks = locks).also { it.serve(message("mon code est 4471")) }

        s.repository.prefetch(push("new_message"))

        assertThat(s.database.messageDao().find("m1")).isNull()
        coVerify(exactly = 0) { s.messageApi.listAround(any(), any(), any()) }
        coVerify { s.receipts.acknowledge("c1") }
    }

    @Test
    fun `a code set by another account does not keep this one's message out`() = runTest {
        val account = InMemoryOpenAccount("ada")
        val locks = InMemoryConversationLockStore(account = account).apply { setLock("c1", "1234") }
        account.id = "me"
        val s = Setup(locks = locks).also { it.serve(message("mon code est 4471")) }

        s.repository.prefetch(push("new_message"))
        assertThat(s.database.messageDao().find("m1")).isNull()

        s.repository.prefetch(push("new_message").copy(recipientUserId = "me"))
        assertThat(s.database.messageDao().find("m1")).isNotNull()
    }

    @Test
    fun `an unreadable lock writes nothing rather than risk a locked message`() = runTest {
        val broken = mockk<ConversationLockStore> {
            every { forAccount(any()) } answers { self as ConversationLockStore }
            every { isLockedOrUnknown(any()) } throws IllegalStateException("keystore")
        }
        val s = Setup(locks = broken).also { it.serve(message("mon code est 4471")) }

        s.repository.prefetch(push("new_message"))

        assertThat(s.database.messageDao().find("m1")).isNull()
        coVerify(exactly = 0) { s.messageApi.listAround(any(), any(), any()) }
    }
}
