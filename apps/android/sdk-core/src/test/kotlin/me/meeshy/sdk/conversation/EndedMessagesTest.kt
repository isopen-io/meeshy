package me.meeshy.sdk.conversation

import app.cash.turbine.test
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import java.io.IOException
import java.time.Instant
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import me.meeshy.core.database.entity.ConversationEntity
import me.meeshy.sdk.chat.InMemoryStarredMessagesStore
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationLastMessage
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.MessageRemoved
import me.meeshy.sdk.model.QuotePropagation
import me.meeshy.sdk.model.StarredMessage
import me.meeshy.sdk.model.sync.MessageMutation
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.sync.MessageRealtimeApplier
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** Un message au bout de sa durée de vie n'est simplement plus là, hors ligne compris (#26334). */
@RunWith(RobolectricTestRunner::class)
class EndedMessagesTest {

    private val now = Instant.parse("2026-12-24T12:00:00Z").toEpochMilli()

    private fun iso(minutesAgo: Long): String = Instant.ofEpochMilli(now - minutesAgo * 60_000L).toString()

    private fun message(
        id: String,
        minutesAgo: Long,
        lifetimeSeconds: Int? = 3_600,
        endsAt: String? = null,
        expiresAt: String? = null,
    ) = ApiMessage(
        id = id,
        conversationId = "c1",
        senderId = "awa",
        content = "texte $id",
        createdAt = iso(minutesAgo),
        lifetimeSeconds = lifetimeSeconds,
        lifetimeEndsAt = endsAt,
        expiresAt = expiresAt,
    )

    private fun trace(id: String, minutesAgo: Long) = message(id, minutesAgo, endsAt = iso(minutesAgo = -30)).copy(
        messageType = "system",
        messageSource = "system",
        metadata = Json.parseToJsonElement(
            """{"kind":"conversation-trace","actor":{"participantId":"p1","displayName":"Awa","isAnonymous":false},"action":"peek"}""",
        ).jsonObject,
    )

    private fun reply(id: String, parent: String) = message(id, minutesAgo = 5, lifetimeSeconds = null).copy(
        replyToId = parent,
        replyTo = ApiMessageReplyPreview(id = parent, content = "texte $parent", senderId = "awa"),
    )

    private fun callThatTellsNoLifetime(id: String, minutesAgo: Long) =
        message(id, minutesAgo, lifetimeSeconds = null).copy(messageType = "system", messageSource = "system")

    private class Rig(private val harness: MessageCollaboratorHarness, api: ConversationApi) {
        val stars = InMemoryStarredMessagesStore()
        private val session = mockk<SessionRepository> {
            every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me", systemLanguage = "fr"))
        }
        val patcher = ConversationLivePatcher(
            database = harness.database,
            conversationDao = harness.database.conversationDao(),
            messageDao = harness.database.messageDao(),
            conversationApi = api,
            session = session,
            readerLabel = object : ReaderLabelProvider {
                override fun youLabel(): String = "Vous"
            },
        )
        val ended = EndedMessages(
            messageDao = harness.database.messageDao(),
            updater = harness.updater,
            patcher = patcher,
            stars = stars,
            clock = harness.clock,
        )

        suspend fun listShows(messageId: String, createdAt: String) {
            val conversation = ApiConversation(
                id = "c1",
                type = "group",
                lastMessage = ApiConversationLastMessage(id = messageId, content = "texte $messageId", createdAt = createdAt),
            )
            harness.database.conversationDao().upsertAll(
                listOf(ConversationEntity(id = "c1", payload = MeeshyApi.json.encodeToString(conversation), updatedAt = 1L, cachedAt = 1L)),
            )
        }

        suspend fun preview(): String? = harness.database.conversationDao().find("c1")
            ?.let { MeeshyApi.json.decodeFromString<ApiConversation>(it.payload).lastMessage?.id }

        suspend fun isCached(messageId: String): Boolean = harness.database.messageDao().find(messageId) != null
    }

    private fun MessageCollaboratorHarness.rig(api: ConversationApi = mockk()) = Rig(this, api)

    private fun offline(): ConversationApi = mockk { coEvery { getById("c1") } throws IOException("hors ligne") }

    @Test
    fun `au bout de sa duree un message quitte la base, les favoris et la liste, qui reprend le message d'avant`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("m1", minutesAgo = 90, endsAt = iso(minutesAgo = -30)))
        harness.seedSynced(message("m2", minutesAgo = 61, endsAt = iso(minutesAgo = 1)))
        rig.listShows("m2", iso(minutesAgo = 61))
        rig.stars.toggle(StarredMessage(messageId = "m2", conversationId = "c1"))

        rig.ended.sweep()

        assertThat(rig.isCached("m2")).isFalse()
        assertThat(rig.isCached("m1")).isTrue()
        assertThat(rig.preview()).isEqualTo("m1")
        assertThat(rig.stars.starred.value.items).isEmpty()
    }

    private suspend fun MessageCollaboratorHarness.assertQuotesNothing(replyId: String, parent: String) {
        val reply = cachedMessage(replyId)
        assertThat(reply.content).isEqualTo("texte $replyId")
        assertThat(reply.deletedAt).isNull()
        assertThat(reply.replyTo).isNull()
        assertThat(reply.replyToId).isEqualTo(parent)
    }

    @Test
    fun `une reponse au message parti garde son texte, sans citation`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("m1", minutesAgo = 61, endsAt = iso(minutesAgo = 1)))
        harness.seedSynced(reply("r1", parent = "m1"))

        rig.ended.sweep()

        harness.assertQuotesNothing("r1", parent = "m1")
    }

    @Test
    fun `la citation d'un message supprime le dit, puis part a l'echeance de ce message`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("m1", minutesAgo = 10, endsAt = iso(minutesAgo = -50)))
        harness.seedSynced(reply("r1", parent = "m1"))

        MessageTombstoneWriter(harness.updater).markDeleted("m1", iso(minutesAgo = 0))
        rig.ended.sweep()
        val told = harness.cachedMessage("r1").replyTo!!
        assertThat(QuotePropagation.isSealed(told)).isTrue()
        assertThat(QuotePropagation.hasLeft(told)).isFalse()

        rig.ended.sweep(nowMillis = now + 3_600_000L)

        assertThat(rig.isCached("m1")).isFalse()
        harness.assertQuotesNothing("r1", parent = "m1")
    }

    @Test
    fun `une flamme echue garde son propre depart`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("flamme", minutesAgo = 10, lifetimeSeconds = null, expiresAt = iso(minutesAgo = 1)))

        rig.ended.sweep()

        assertThat(rig.isCached("flamme")).isTrue()
        assertThat(rig.ended.leave("flamme", "c1")).isFalse()
    }

    @Test
    fun `une expiration annoncee retire la citation d'une flamme et celle d'un message que l'appareil n'avait pas`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("flamme", minutesAgo = 10, lifetimeSeconds = null, expiresAt = iso(minutesAgo = 1)))
        harness.seedSynced(reply("r1", parent = "flamme"))
        harness.seedSynced(reply("r2", parent = "ancien"))

        assertThat(rig.ended.leave("flamme", "c1")).isFalse()
        assertThat(rig.ended.leave("ancien", "c1")).isFalse()

        harness.assertQuotesNothing("r1", parent = "flamme")
        harness.assertQuotesNothing("r2", parent = "ancien")
    }

    @Test
    fun `une ligne d'appel qui ne dit pas sa duree part comme les autres, fil ferme compris`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("m1", minutesAgo = 90, endsAt = iso(minutesAgo = -30)))
        harness.seedSynced(callThatTellsNoLifetime("appel", minutesAgo = 61))
        rig.listShows("appel", iso(minutesAgo = 61))
        val messages = mockk<MessageRepository>()

        MessageRealtimeApplier(mockk(), rig.patcher, messages, rig.ended).apply(MessageMutation.Expired("c1", "appel"))

        assertThat(rig.isCached("appel")).isFalse()
        assertThat(rig.preview()).isEqualTo("m1")
        coVerify(exactly = 0) { messages.markDeleted(any(), any(), any(), any()) }
    }

    @Test
    fun `la reponse a cet appel ne le dit pas supprime`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(callThatTellsNoLifetime("appel", minutesAgo = 61))
        harness.seedSynced(reply("r1", parent = "appel"))

        assertThat(rig.ended.leave("appel", "c1")).isTrue()

        harness.assertQuotesNothing("r1", parent = "appel")
    }

    @Test
    fun `une expiration annoncee emporte le message dont l'appareil n'avait pas l'echeance`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("m1", minutesAgo = 10))

        assertThat(rig.ended.leave("m1", "c1")).isTrue()
        assertThat(rig.isCached("m1")).isFalse()
        assertThat(rig.ended.leave("inconnu", "c1")).isFalse()
    }

    @Test
    fun `le fil ouvert suit le meme depart`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("m1", minutesAgo = 90, endsAt = iso(minutesAgo = -30)))
        harness.seedSynced(message("m2", minutesAgo = 10))
        rig.listShows("m2", iso(minutesAgo = 10))
        val deltas = MessageDeltaApplier(harness.database, harness.updater, harness.clock, ended = rig.ended)

        deltas.apply(MessageRemoved("m2", "c1", expired = true), viewerId = "me")

        assertThat(rig.isCached("m2")).isFalse()
        assertThat(rig.preview()).isEqualTo("m1")
    }

    @Test
    fun `la purge quotidienne passe d'abord par ce depart`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("m1", minutesAgo = 90, endsAt = iso(minutesAgo = -30)))
        harness.seedSynced(message("m2", minutesAgo = 61, endsAt = iso(minutesAgo = 1)))
        rig.listShows("m2", iso(minutesAgo = 61))
        val database = harness.database
        val purger = MessageRetentionPurger(
            database, database.messageDao(), database.pendingIdDao(), database.editRevisionDao(), database.ephemeralReceiptDao(),
            harness.outbox, ended = rig.ended,
        )

        purger.run(now)

        assertThat(rig.isCached("m2")).isFalse()
        assertThat(rig.preview()).isEqualTo("m1")
    }

    @Test
    fun `une trace n'est jamais le message d'avant`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("m1", minutesAgo = 90, endsAt = iso(minutesAgo = -30)))
        harness.seedSynced(trace("t1", minutesAgo = 70))
        harness.seedSynced(message("m2", minutesAgo = 61, endsAt = iso(minutesAgo = 1)))
        rig.listShows("m2", iso(minutesAgo = 61))

        rig.ended.sweep()

        assertThat(rig.preview()).isEqualTo("m1")
    }

    @Test
    fun `sans message d'avant ici, hors ligne, la ligne n'en montre aucun`() = runHarnessTest(now) { harness ->
        val rig = harness.rig(offline())
        harness.seedSynced(message("m2", minutesAgo = 61, endsAt = iso(minutesAgo = 1)))
        rig.listShows("m2", iso(minutesAgo = 61))

        rig.ended.sweep()

        assertThat(rig.isCached("m2")).isFalse()
        assertThat(rig.preview()).isNull()
    }

    @Test
    fun `sans message d'avant ici, la ligne prend celui que le serveur sert`() = runHarnessTest(now) { harness ->
        val served = ApiConversation(
            id = "c1",
            type = "group",
            lastMessage = ApiConversationLastMessage(id = "m0", content = "plus ancien", createdAt = iso(minutesAgo = 600)),
        )
        val api = mockk<ConversationApi>()
        coEvery { api.getById("c1") } returns ApiResponse(success = true, data = served)
        val rig = harness.rig(api)
        harness.seedSynced(message("m2", minutesAgo = 61, endsAt = iso(minutesAgo = 1)))
        rig.listShows("m2", iso(minutesAgo = 61))

        rig.ended.sweep()

        assertThat(rig.preview()).isEqualTo("m0")
    }

    @Test
    fun `chaque depart s'annonce a ce qui vit hors de la base`() = runHarnessTest(now) { harness ->
        val rig = harness.rig()
        harness.seedSynced(message("m1", minutesAgo = 61, endsAt = iso(minutesAgo = 1)))

        rig.ended.left.test {
            rig.ended.sweep()
            assertThat(awaitItem()).isEqualTo(EndedMessage("m1", "c1"))
            cancelAndIgnoreRemainingEvents()
        }
    }
}
