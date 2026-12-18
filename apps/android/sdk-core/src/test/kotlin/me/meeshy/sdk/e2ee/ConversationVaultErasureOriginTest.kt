package me.meeshy.sdk.e2ee

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import me.meeshy.sdk.chat.InMemoryStarredMessagesStore
import me.meeshy.sdk.conversation.ConversationEventApplier
import me.meeshy.sdk.conversation.ConversationLivePatcher
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.MessageCollaboratorHarness
import me.meeshy.sdk.conversation.ReaderLabelProvider
import me.meeshy.sdk.conversation.runHarnessTest
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.ConversationClosedSocketEvent
import me.meeshy.sdk.model.ConversationDeletedSocketEvent
import me.meeshy.sdk.model.ConversationObsoletedSocketEvent
import me.meeshy.sdk.model.ConversationRestoredSocketEvent
import me.meeshy.sdk.model.ConversationUpdatedSocketEvent
import me.meeshy.sdk.model.ConversationVaultErasure
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.StarredMessages
import me.meeshy.sdk.model.UnreadUpdateEvent
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.net.api.ConversationApi
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.MessageSocketManager
import me.meeshy.sdk.sync.ConversationRealtimeApplier
import me.meeshy.sdk.sync.RecordingRegistrar
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.HttpException
import retrofit2.Response

/**
 * #24409 — `conversation:deleted`, `conversation:closed` et `conversation:obsoleted` ne sont signés par personne : ils
 * retirent la conversation de l'interface et n'inscrivent RIEN dans la file qui vide le coffre e2ee. Seul le geste de cet
 * utilisateur sur cet appareil l'inscrit, sur la réponse de la passerelle à sa demande ; l'écho socket du même geste
 * n'ajoute rien. Modèle de menace : serveur compromis qui annonce une suppression pour détruire la seule copie des clairs.
 */
@RunWith(RobolectricTestRunner::class)
class ConversationVaultErasureOriginTest {

    private class Announcements(harness: MessageCollaboratorHarness, regime: EndToEndRegimeLedger = EndToEndRegimeLedger.None) {
        val deleted = MutableSharedFlow<ConversationDeletedSocketEvent>()
        val closed = MutableSharedFlow<ConversationClosedSocketEvent>()
        val obsoleted = MutableSharedFlow<ConversationObsoletedSocketEvent>()
        val registrar = RecordingRegistrar()
        val patcher: ConversationLivePatcher

        init {
            val socket = mockk<MessageSocketManager> {
                every { conversationUpdated } returns MutableSharedFlow<ConversationUpdatedSocketEvent>()
                every { unreadUpdated } returns MutableSharedFlow<UnreadUpdateEvent>()
                every { conversationRestored } returns MutableSharedFlow<ConversationRestoredSocketEvent>()
                every { conversationDeleted } returns deleted
                every { conversationClosed } returns closed
                every { conversationObsoleted } returns obsoleted
            }
            val session = mockk<SessionRepository> {
                every { currentUser } returns MutableStateFlow(MeeshyUser(id = "me", username = "me", systemLanguage = "fr"))
            }
            patcher = ConversationLivePatcher(
                database = harness.database,
                conversationDao = harness.database.conversationDao(),
                messageDao = harness.database.messageDao(),
                conversationApi = mockk(),
                session = session,
                readerLabel = object : ReaderLabelProvider {
                    override fun youLabel(): String = "Vous"
                },
                regime = regime,
            )
            ConversationRealtimeApplier(socket, patcher, mockk<ConversationEventApplier>(relaxed = true), InMemoryStarredMessagesStore(StarredMessages(emptyList())))
                .subscribe(registrar)
        }
    }

    private fun sealed(id: String) = ApiMessage(
        id = id, conversationId = "c1", senderId = "p_alice", sender = ApiMessageSender(userId = "alice"),
        content = "[Encrypted]", isEncrypted = true, encryptionMode = "e2ee", createdAt = "2026-11-01T09:00:00Z",
    )

    private fun clear(id: String) =
        ApiMessage(id = id, conversationId = "c1", senderId = "p_alice", content = "en clair", createdAt = "2026-11-01T09:00:00Z")

    private fun ledger(harness: MessageCollaboratorHarness) = PlaintextErasureLedger(harness.database, harness.clock) { "me" }

    private fun repository(harness: MessageCollaboratorHarness, api: ConversationApi, ledger: PlaintextErasureLedger?) = ConversationRepository(
        conversationApi = api,
        database = harness.database,
        conversationDao = harness.database.conversationDao(),
        syncMetaDao = harness.database.syncMetaDao(),
        outboxRepository = harness.outbox,
        plaintextErasures = ledger,
    )

    private suspend fun seedSealedConversation(harness: MessageCollaboratorHarness) {
        repository(harness, mockk(), null).remember(ApiConversation(id = "c1", title = "Équipe"))
        harness.seedSynced(sealed("m1"))
    }

    private fun refusal(status: Int, code: String) =
        HttpException(Response.error<Unit>(status, """{"success":false,"error":"refus","code":"$code"}""".toResponseBody()))

    private suspend fun pendingConversations(ledger: PlaintextErasureLedger): List<String> =
        ledger.pending("me", 100).mapNotNull { it.conversationId }

    @Test
    fun `conversation deleted annonce par la passerelle retire la conversation et n'inscrit aucun vidage du coffre`() = runHarnessTest { harness ->
        seedSealedConversation(harness)
        val ledger = ledger(harness)
        val announcements = Announcements(harness)

        announcements.registrar.deliver(announcements.deleted, ConversationDeletedSocketEvent("c1"))

        assertThat(harness.database.conversationDao().find("c1")).isNull()
        assertThat(ledger.pending("me", 100)).isEmpty()
    }

    @Test
    fun `conversation closed annonce par la passerelle retire la conversation et n'inscrit aucun vidage du coffre`() = runHarnessTest { harness ->
        seedSealedConversation(harness)
        val ledger = ledger(harness)
        val announcements = Announcements(harness)

        announcements.registrar.deliver(announcements.closed, ConversationClosedSocketEvent("c1", closedBy = "alice"))

        assertThat(harness.database.conversationDao().find("c1")).isNull()
        assertThat(ledger.pending("me", 100)).isEmpty()
    }

    @Test
    fun `conversation obsoleted annonce par la passerelle retire la conversation et n'inscrit aucun vidage du coffre`() = runHarnessTest { harness ->
        seedSealedConversation(harness)
        val ledger = ledger(harness)
        val announcements = Announcements(harness)

        announcements.registrar.deliver(announcements.obsoleted, ConversationObsoletedSocketEvent("c1"))

        assertThat(harness.database.conversationDao().find("c1")).isNull()
        assertThat(ledger.pending("me", 100)).isEmpty()
    }

    /** #24493 (E3) — une annonce ferme le fil d'une conversation scellée : la ligne de la liste part, les lignes du fil restent. */
    @Test
    fun `une annonce de suppression, de fermeture ou d'obsolescence garde les lignes d'un fil scelle`() = runHarnessTest { harness ->
        seedSealedConversation(harness)
        val announcements = Announcements(harness)

        announcements.registrar.deliver(announcements.deleted, ConversationDeletedSocketEvent("c1"))
        announcements.registrar.deliver(announcements.closed, ConversationClosedSocketEvent("c1", closedBy = "alice"))
        announcements.registrar.deliver(announcements.obsoleted, ConversationObsoletedSocketEvent("c1"))

        assertThat(harness.database.conversationDao().find("c1")).isNull()
        assertThat(harness.cachedMessage("m1").content).isEqualTo("[Encrypted]")
    }

    /** Une ligne écrite avant l'activation reste aussi : c'est la conversation apprise chiffrée qui scelle son fil. */
    @Test
    fun `une annonce garde toutes les lignes d'une conversation apprise chiffree`() = runHarnessTest { harness ->
        repository(harness, mockk(), null).remember(ApiConversation(id = "c1", title = "Équipe"))
        harness.seedSynced(clear("m0"))
        val announcements = Announcements(harness, InMemoryEndToEndRegimeLedger().apply { learn("c1") })

        announcements.registrar.deliver(announcements.deleted, ConversationDeletedSocketEvent("c1"))

        assertThat(harness.database.conversationDao().find("c1")).isNull()
        assertThat(harness.cachedMessage("m0").content).isEqualTo("en clair")
    }

    @Test
    fun `une annonce garde les lignes d'une conversation servie e2ee que le registre n'a pas encore apprise`() = runHarnessTest { harness ->
        repository(harness, mockk(), null).remember(ApiConversation(id = "c1", title = "Équipe", encryptionMode = "e2ee"))
        harness.seedSynced(clear("m0"))
        val announcements = Announcements(harness)

        announcements.registrar.deliver(announcements.closed, ConversationClosedSocketEvent("c1", closedBy = "alice"))

        assertThat(harness.database.conversationDao().find("c1")).isNull()
        assertThat(harness.database.messageDao().find("m0")).isNotNull()
    }

    @Test
    fun `une annonce vide toujours le fil d'une conversation en clair`() = runHarnessTest { harness ->
        repository(harness, mockk(), null).remember(ApiConversation(id = "c1", title = "Équipe"))
        harness.seedSynced(clear("m0"))
        val announcements = Announcements(harness)

        announcements.registrar.deliver(announcements.deleted, ConversationDeletedSocketEvent("c1"))

        assertThat(harness.database.conversationDao().find("c1")).isNull()
        assertThat(harness.database.messageDao().find("m0")).isNull()
    }

    @Test
    fun `mon geste accepte par la passerelle retire les lignes du fil scelle, refuse il les garde`() = runHarnessTest { harness ->
        seedSealedConversation(harness)
        val refusing = mockk<ConversationApi> { coEvery { deleteForMe("c1") } throws refusal(403, "FORBIDDEN") }
        val accepting = mockk<ConversationApi> { coEvery { deleteForMe("c1") } returns ApiResponse(success = true, data = Unit) }

        repository(harness, refusing, ledger(harness)).deleteForMe("c1")
        assertThat(harness.database.messageDao().find("m1")).isNotNull()

        repository(harness, accepting, ledger(harness)).deleteForMe("c1")
        assertThat(harness.database.messageDao().find("m1")).isNull()
    }

    @Test
    fun `le retrait local qui suit mon geste retire la conversation scellee et ses lignes`() = runHarnessTest { harness ->
        seedSealedConversation(harness)
        val announcements = Announcements(harness)

        announcements.patcher.remove("c1", ConversationVaultErasure.Origin.OWN_GESTURE)

        assertThat(harness.database.conversationDao().find("c1")).isNull()
        assertThat(harness.database.messageDao().find("m1")).isNull()
    }

    @Test
    fun `supprimer pour moi, accepte par la passerelle, inscrit le vidage du coffre de cette conversation`() = runHarnessTest { harness ->
        val ledger = ledger(harness)
        val api = mockk<ConversationApi> { coEvery { deleteForMe("c1") } returns ApiResponse(success = true, data = Unit) }

        val answer = repository(harness, api, ledger).deleteForMe("c1")

        assertThat(answer).isInstanceOf(NetworkResult.Success::class.java)
        assertThat(pendingConversations(ledger)).containsExactly("c1")
    }

    @Test
    fun `terminer pour tous, accepte par la passerelle, inscrit le vidage du coffre de cette conversation`() = runHarnessTest { harness ->
        val ledger = ledger(harness)
        val api = mockk<ConversationApi> { coEvery { deleteForAll("c1") } returns ApiResponse(success = true, data = Unit) }

        val answer = repository(harness, api, ledger).deleteForAll("c1")

        assertThat(answer).isInstanceOf(NetworkResult.Success::class.java)
        assertThat(pendingConversations(ledger)).containsExactly("c1")
    }

    @Test
    fun `l'echo socket de mon geste n'inscrit rien de plus que la reponse a ma demande`() = runHarnessTest { harness ->
        seedSealedConversation(harness)
        val ledger = ledger(harness)
        val announcements = Announcements(harness)
        val api = mockk<ConversationApi> { coEvery { deleteForMe("c1") } returns ApiResponse(success = true, data = Unit) }

        repository(harness, api, ledger).deleteForMe("c1")
        announcements.registrar.deliver(announcements.deleted, ConversationDeletedSocketEvent("c1"))

        assertThat(pendingConversations(ledger)).containsExactly("c1")
    }

    @Test
    fun `mon geste que la passerelle dit deja fait inscrit le vidage`() = runHarnessTest { harness ->
        val ledger = ledger(harness)
        val api = mockk<ConversationApi> { coEvery { deleteForMe("c1") } throws refusal(410, "CONVERSATION_GONE") }

        repository(harness, api, ledger).deleteForMe("c1")

        assertThat(pendingConversations(ledger)).containsExactly("c1")
    }

    @Test
    fun `mon geste refuse par la passerelle garde les clairs`() = runHarnessTest { harness ->
        val ledger = ledger(harness)
        val api = mockk<ConversationApi> {
            coEvery { deleteForMe("c1") } throws refusal(403, "FORBIDDEN")
            coEvery { deleteForAll("c1") } throws refusal(403, "FORBIDDEN")
        }
        val repository = repository(harness, api, ledger)

        assertThat(repository.deleteForMe("c1")).isInstanceOf(NetworkResult.Failure::class.java)
        assertThat(repository.deleteForAll("c1")).isInstanceOf(NetworkResult.Failure::class.java)

        assertThat(ledger.pending("me", 100)).isEmpty()
    }

    @Test
    fun `mon geste qui n'atteint pas la passerelle garde les clairs`() = runHarnessTest { harness ->
        val ledger = ledger(harness)
        val api = mockk<ConversationApi> { coEvery { deleteForMe("c1") } throws IOException("coupé") }

        repository(harness, api, ledger).deleteForMe("c1")

        assertThat(ledger.pending("me", 100)).isEmpty()
    }

    @Test
    fun `quitter une conversation n'inscrit aucun vidage`() = runHarnessTest { harness ->
        val ledger = ledger(harness)
        val api = mockk<ConversationApi> { coEvery { leave("c1") } returns ApiResponse(success = true, data = Unit) }

        repository(harness, api, ledger).leave("c1")

        assertThat(ledger.pending("me", 100)).isEmpty()
    }
}
