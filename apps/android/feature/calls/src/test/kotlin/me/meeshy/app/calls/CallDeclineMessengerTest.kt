package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.conversation.DirectConversationResolution
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.e2ee.libsignal.EndToEndThreadAccess
import me.meeshy.sdk.friend.OutboxFlushScheduler
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiParticipant
import me.meeshy.sdk.model.ConversationFact
import me.meeshy.sdk.model.ConversationFacts
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.sdk.session.SessionRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import org.junit.Test

class CallDeclineMessengerTest {
    private val me = MeeshyUser(id = "me", username = "me", systemLanguage = "fr")
    private val user = MutableStateFlow<MeeshyUser?>(me)
    private val session = mockk<SessionRepository> { every { currentUser } returns user }
    private val messages = mockk<MessageRepository>(relaxed = true)
    private val conversations = mockk<ConversationRepository>(relaxed = true)
    private var sealedByLedger = false
    private val ledger = object : EndToEndRegimeLedger {
        override fun isSealed(conversationId: String) = sealedByLedger
        override fun learn(conversationId: String) = Unit
    }
    private var flushed = 0
    private val flush = OutboxFlushScheduler { flushed++ }

    /** Ce que la file chiffrée et le coffre reçoivent : le seul chemin par lequel un texte scellé quitte le messager. */
    private class RecordingThread(var seals: Boolean = true, var keeps: Boolean = true) : EndToEndThreadAccess by EndToEndThreadAccess.None {
        val sealed = mutableListOf<List<String>>()
        val kept = mutableListOf<List<String>>()

        override suspend fun sendSealedOnly(
            conversationId: String,
            peerUserId: String,
            text: String,
            language: String?,
            sender: MeeshyUser,
        ): String? {
            if (!seals) throw IllegalStateException("vault")
            sealed += listOf(conversationId, peerUserId, text)
            return "cid_1"
        }

        override suspend fun keepUnsent(conversationId: String, text: String, language: String?, sender: MeeshyUser): Boolean {
            if (keeps) kept += listOf(conversationId, text)
            return keeps
        }
    }

    private val thread = RecordingThread()
    private val notices = mutableListOf<CallDeclineOutcome>()

    private fun messenger() = CallDeclineMessenger(
        messages, conversations, session, ledger, flush, thread, CoroutineScope(Job()),
        notifyRefusal = { notices += it },
    )

    private fun sealedDirect(id: String = "c1") = ApiConversation(
        id = id,
        encryptionMode = "e2ee",
        participants = listOf(ApiParticipant(id = "p1", userId = "me"), ApiParticipant(id = "p2", userId = "peer")),
    )

    private fun sealedGroup() = sealedDirect().copy(type = "group")

    private fun nothingLeftInClear() {
        coVerify(exactly = 0) { messages.sendOptimistic(any(), any(), any(), any()) }
    }

    @Test
    fun `le message part par la file d'envoi de la conversation de l'appel et reveille l'outbox`() = runTest {
        coEvery { conversations.cachedById("c1") } returns ApiConversation(id = "c1")

        val outcome = messenger().send("peer", "c1", "  Je te rappelle.  ")

        assertThat(outcome).isEqualTo(CallDeclineOutcome.Queued)
        coVerify(exactly = 1) {
            messages.sendOptimistic(
                conversationId = "c1", content = "Je te rappelle.", originalLanguage = any(), sender = me,
            )
        }
        assertThat(flushed).isEqualTo(1)
    }

    @Test
    fun `sans conversation portee par l'appel, le direct avec l'appelant est resolu`() = runTest {
        coEvery { conversations.directConversationWith("peer") } returns
            DirectConversationResolution.Found(ApiConversation(id = "direct1"), fromCache = true)
        coEvery { conversations.cachedById("direct1") } returns ApiConversation(id = "direct1")

        val outcome = messenger().send("peer", "", "Je suis en réunion.")

        assertThat(outcome).isEqualTo(CallDeclineOutcome.Queued)
        coVerify { messages.sendOptimistic(conversationId = "direct1", content = any(), originalLanguage = any(), sender = me) }
    }

    @Test
    fun `#22297 vers une directe chiffree, le texte part scelle par la file chiffree et rien en clair`() = runTest {
        coEvery { conversations.cachedById("c1") } returns sealedDirect()

        val outcome = messenger().send("peer", "c1", "Salut")

        assertThat(outcome).isEqualTo(CallDeclineOutcome.Queued)
        assertThat(thread.sealed).containsExactly(listOf("c1", "peer", "Salut"))
        assertThat(thread.kept).isEmpty()
        assertThat(notices).isEmpty()
        assertThat(flushed).isEqualTo(1)
        nothingLeftInClear()
    }

    @Test
    fun `#22297 un groupe chiffre ne se scelle pas, le texte est garde sur l'appareil et cela se dit`() = runTest {
        coEvery { conversations.cachedById("c1") } returns sealedGroup()

        val outcome = messenger().send("peer", "c1", "Salut")

        assertThat(outcome).isEqualTo(CallDeclineOutcome.EndToEndKept)
        assertThat(thread.sealed).isEmpty()
        assertThat(thread.kept).containsExactly(listOf("c1", "Salut"))
        assertThat(notices).containsExactly(CallDeclineOutcome.EndToEndKept)
        assertThat(flushed).isEqualTo(0)
        nothingLeftInClear()
    }

    @Test
    fun `#22297 un coffre qui refuse le scellement garde le texte, sinon dit qu'il n'est pas garde`() = runTest {
        coEvery { conversations.cachedById("c1") } returns sealedDirect()
        thread.seals = false

        assertThat(messenger().send("peer", "c1", "Salut")).isEqualTo(CallDeclineOutcome.EndToEndKept)
        thread.keeps = false
        assertThat(messenger().send("peer", "c1", "Salut")).isEqualTo(CallDeclineOutcome.EndToEndLost)

        assertThat(notices).containsExactly(CallDeclineOutcome.EndToEndKept, CallDeclineOutcome.EndToEndLost).inOrder()
        assertThat(flushed).isEqualTo(0)
        nothingLeftInClear()
    }

    private fun servesTheMode(mode: String?) {
        coEvery { conversations.cachedById("c1") } returns null
        coEvery { conversations.fact("c1", ConversationFact.ENCRYPTION_MODE) } returns
            NetworkResult.Success(ConversationFacts(null, mode, null, null, served = setOf(ConversationFact.ENCRYPTION_MODE)))
    }

    @Test
    fun `une conversation absente du cache est relue au serveur avant toute ecriture et scellee si chiffree`() = runTest {
        servesTheMode("e2ee")
        coEvery { conversations.getById("c1") } returns NetworkResult.Success(sealedDirect())

        assertThat(messenger().send("peer", "c1", "Salut")).isEqualTo(CallDeclineOutcome.Queued)

        assertThat(thread.sealed).containsExactly(listOf("c1", "peer", "Salut"))
        nothingLeftInClear()
    }

    @Test
    fun `une conversation absente du cache et relue en clair part par la file, sans lire sa fiche entiere`() = runTest {
        servesTheMode(null)

        assertThat(messenger().send("peer", "c1", "Salut")).isEqualTo(CallDeclineOutcome.Queued)
        assertThat(notices).isEmpty()
        assertThat(thread.sealed).isEmpty()
        coVerify(exactly = 1) { messages.sendOptimistic(conversationId = "c1", content = "Salut", originalLanguage = any(), sender = me) }
        coVerify(exactly = 0) { conversations.getById(any()) }
    }

    @Test
    fun `#26658 chiffree mais sans fiche pour nommer le correspondant, le texte est garde sans clair`() = runTest {
        servesTheMode("e2ee")
        coEvery { conversations.getById("c1") } returns NetworkResult.Failure(ApiError("offline"))

        assertThat(messenger().send("peer", "c1", "Salut")).isEqualTo(CallDeclineOutcome.EndToEndKept)

        assertThat(thread.kept).containsExactly(listOf("c1", "Salut"))
        nothingLeftInClear()
    }

    @Test
    fun `#26658 une conversation tenue ne demande rien au serveur`() = runTest {
        coEvery { conversations.cachedById("c1") } returns sealedDirect()
        messenger().send("peer", "c1", "Salut")
        coEvery { conversations.cachedById("c1") } returns ApiConversation(id = "c1")
        messenger().send("peer", "c1", "Salut")

        coVerify(exactly = 0) { conversations.fact(any(), any()) }
        coVerify(exactly = 0) { conversations.getById(any()) }
    }

    @Test
    fun `le registre du compte scelle une conversation introuvable, gardee sans clair`() = runTest {
        sealedByLedger = true
        coEvery { conversations.cachedById("c1") } returns null
        coEvery { conversations.getById("c1") } returns NetworkResult.Failure(ApiError("offline"))

        assertThat(messenger().send("peer", "c1", "Salut")).isEqualTo(CallDeclineOutcome.EndToEndKept)

        assertThat(thread.kept).containsExactly(listOf("c1", "Salut"))
        nothingLeftInClear()
        coVerify(exactly = 0) { conversations.fact(any(), any()) }
    }

    @Test
    fun `sans session, sans destination ou texte vide rien ne part`() = runTest {
        assertThat(messenger().send("peer", "c1", "   ")).isEqualTo(CallDeclineOutcome.Failed)
        assertThat(messenger().send("", "", "Salut")).isEqualTo(CallDeclineOutcome.Failed)
        user.value = null
        assertThat(messenger().send("peer", "c1", "Salut")).isEqualTo(CallDeclineOutcome.Failed)
        coVerify(exactly = 0) { messages.sendOptimistic(any(), any(), any(), any()) }
    }

    @Test
    fun `un echec de mise en file est rendu sans plantage`() = runTest {
        coEvery { conversations.cachedById("c1") } returns ApiConversation(id = "c1")
        coEvery { messages.sendOptimistic(any(), any(), any(), any()) } throws IllegalStateException("db")

        assertThat(messenger().send("peer", "c1", "Salut")).isEqualTo(CallDeclineOutcome.Failed)
        assertThat(flushed).isEqualTo(0)
    }
}
