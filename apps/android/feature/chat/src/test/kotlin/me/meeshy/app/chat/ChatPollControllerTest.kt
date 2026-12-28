package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.model.poll.PollCreateOutcome
import me.meeshy.sdk.model.poll.PollCreateRequest
import me.meeshy.sdk.model.poll.PollOptionResult
import me.meeshy.sdk.model.poll.PollReading
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.poll.PollVoteOutcome
import me.meeshy.sdk.poll.PollGateway
import org.junit.Test

/**
 * #21277 — la tuile « Sondage » du « + » et sa feuille de création : offerte hors bout en bout, un brouillon prêt part
 * une fois avec l'identifiant tiré à l'ouverture, un refus ou une coupure garde le brouillon et le dit.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ChatPollControllerTest {

    private class FakeHost(override val scope: CoroutineScope, val ui: MutableStateFlow<ChatUiState>) : ChatControllerHost {
        override val conversationId = "conv"
        override val uiState: StateFlow<ChatUiState> = ui
        override val messages: StateFlow<List<LocalMessage>> = MutableStateFlow(emptyList())
        override fun reportError(message: String?) = Unit
    }

    private class FakeGateway(var createOutcome: PollCreateOutcome = PollCreateOutcome.SENT) : PollGateway {
        val created = mutableListOf<Pair<String, PollCreateRequest>>()
        var gate: CompletableDeferred<Unit>? = null
        val ledger = MutableStateFlow<Map<String, PollResults>>(emptyMap())
        override val polls: StateFlow<Map<String, PollResults>> = ledger
        val refreshes = mutableListOf<Pair<String, String>>()
        var refreshServes = true
        val votes = mutableListOf<Triple<String, String, List<String>>>()
        var voteOutcome = PollVoteOutcome.DONE

        override suspend fun read(conversationId: String, messageId: String): PollReading {
            refreshes += conversationId to messageId
            gate?.await()
            return if (refreshServes) PollReading.Served(served(conversationId, messageId)) else PollReading.Offline
        }

        private fun served(conversationId: String, messageId: String) = PollResults(
            pollId = "p1", messageId = messageId, conversationId = conversationId, question = "Où ?", multipleChoice = false, anonymous = false,
            totalVoters = 0, options = emptyList(),
        )

        override suspend fun vote(conversationId: String, messageId: String, optionIds: List<String>): PollVoteOutcome {
            votes += Triple(conversationId, messageId, optionIds)
            return voteOutcome
        }

        override suspend fun create(conversationId: String, request: PollCreateRequest): PollCreateOutcome {
            created += conversationId to request
            gate?.await()
            return createOutcome
        }
    }

    private fun poll(
        messageId: String = "m1",
        mine: List<String> = emptyList(),
        multipleChoice: Boolean = false,
        closedAt: String? = null,
    ) = PollResults(
        pollId = "p1",
        messageId = messageId,
        conversationId = "conv",
        question = "Où ?",
        multipleChoice = multipleChoice,
        anonymous = false,
        closedAt = closedAt,
        totalVoters = 1,
        options = listOf(PollOptionResult(id = "o1", text = "Ici", votes = 1), PollOptionResult(id = "o2", text = "Là", votes = 0)),
        myOptionIds = mine,
    )

    private fun readable() = ChatUiState(conversationId = "conv", encryptionMode = "server")

    private fun sealed() = ChatUiState(conversationId = "conv", encryptionMode = "e2ee")

    private class Rig(scope: CoroutineScope, state: ChatUiState, val gateway: FakeGateway = FakeGateway()) {
        val ui = MutableStateFlow(state)
        private var drawn = 0
        val controller = ChatPollController(gateway).also {
            it.newClientMessageId = { "cid_${++drawn}" }
            it.attach(FakeHost(scope, ui))
        }

        fun fillReady() {
            controller.edit { it.withQuestion("Où ?").withOption(0, "Ici").withOption(1, "Là") }
        }
    }

    @Test
    fun `la tuile est offerte dans une conversation lisible, jamais en bout en bout`() = runTest {
        val readable = Rig(backgroundScope, readable())
        val sealed = Rig(backgroundScope, sealed())
        runCurrent()

        assertThat(readable.controller.offered.value).isTrue()
        assertThat(sealed.controller.offered.value).isFalse()
    }

    @Test
    fun `en bout en bout la tuile n'ouvre rien`() = runTest {
        val rig = Rig(backgroundScope, sealed())
        runCurrent()

        rig.controller.open()

        assertThat(rig.controller.composition.value).isNull()
    }

    @Test
    fun `la tuile ouvre la feuille sur un brouillon vide, et la rouvrir garde le brouillon et son identifiant`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()

        rig.controller.open()
        rig.fillReady()
        rig.controller.open()

        val composition = rig.controller.composition.value
        assertThat(composition?.clientMessageId).isEqualTo("cid_1")
        assertThat(composition?.draft?.question).isEqualTo("Où ?")
    }

    @Test
    fun `un brouillon incomplet ne part pas`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()
        rig.controller.open()
        rig.controller.edit { it.withQuestion("Où ?").withOption(0, "Ici") }

        rig.controller.send()
        runCurrent()

        assertThat(rig.gateway.created).isEmpty()
        assertThat(rig.controller.composition.value?.sending).isFalse()
    }

    @Test
    fun `un brouillon prêt part une fois, vers la conversation ouverte, et la feuille se ferme`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()
        rig.controller.open()
        rig.fillReady()
        rig.controller.edit { it.copy(multipleChoice = true, anonymous = true) }

        rig.controller.send()
        runCurrent()

        val (conversationId, request) = rig.gateway.created.single()
        assertThat(conversationId).isEqualTo("conv")
        assertThat(request.question).isEqualTo("Où ?")
        assertThat(request.options).containsExactly("Ici", "Là").inOrder()
        assertThat(request.multipleChoice).isTrue()
        assertThat(request.anonymous).isTrue()
        assertThat(request.clientMessageId).isEqualTo("cid_1")
        assertThat(rig.controller.composition.value).isNull()
    }

    @Test
    fun `pendant l'envoi un second appui n'envoie rien`() = runTest {
        val gateway = FakeGateway().apply { gate = CompletableDeferred() }
        val rig = Rig(backgroundScope, readable(), gateway)
        runCurrent()
        rig.controller.open()
        rig.fillReady()

        rig.controller.send()
        runCurrent()
        rig.controller.send()
        runCurrent()

        assertThat(gateway.created).hasSize(1)
        assertThat(rig.controller.composition.value?.sending).isTrue()

        gateway.gate?.complete(Unit)
        runCurrent()
        assertThat(rig.controller.composition.value).isNull()
    }

    @Test
    fun `un refus garde le brouillon et le dit, et le renvoi rejoue le même identifiant`() = runTest {
        val gateway = FakeGateway(PollCreateOutcome.REFUSED)
        val rig = Rig(backgroundScope, readable(), gateway)
        runCurrent()
        rig.controller.open()
        rig.fillReady()

        rig.controller.send()
        runCurrent()

        val refused = rig.controller.composition.value
        assertThat(refused?.failure).isEqualTo(PollCreateOutcome.REFUSED)
        assertThat(refused?.draft?.question).isEqualTo("Où ?")

        gateway.createOutcome = PollCreateOutcome.SENT
        rig.controller.send()
        runCurrent()

        assertThat(gateway.created.map { it.second.clientMessageId }).containsExactly("cid_1", "cid_1")
        assertThat(rig.controller.composition.value).isNull()
    }

    @Test
    fun `une coupure garde le brouillon et dit hors ligne`() = runTest {
        val rig = Rig(backgroundScope, readable(), FakeGateway(PollCreateOutcome.OFFLINE))
        runCurrent()
        rig.controller.open()
        rig.fillReady()

        rig.controller.send()
        runCurrent()

        assertThat(rig.controller.composition.value?.failure).isEqualTo(PollCreateOutcome.OFFLINE)
    }

    @Test
    fun `une conversation qui passe en bout en bout ferme la feuille et retire la tuile`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()
        rig.controller.open()
        rig.fillReady()

        rig.ui.value = sealed()
        runCurrent()

        assertThat(rig.controller.offered.value).isFalse()
        assertThat(rig.controller.composition.value).isNull()
        rig.controller.send()
        runCurrent()
        assertThat(rig.gateway.created).isEmpty()
    }

    @Test
    fun `fermer la feuille pendant l'envoi puis la rouvrir tire un nouvel identifiant que l'ancien envoi ne ferme pas`() = runTest {
        val gateway = FakeGateway(PollCreateOutcome.REFUSED).apply { gate = CompletableDeferred() }
        val rig = Rig(backgroundScope, readable(), gateway)
        runCurrent()
        rig.controller.open()
        rig.fillReady()
        rig.controller.send()
        runCurrent()

        rig.controller.dismiss()
        rig.controller.open()
        gateway.gate?.complete(Unit)
        runCurrent()

        val reopened = rig.controller.composition.value
        assertThat(reopened?.clientMessageId).isEqualTo("cid_2")
        assertThat(reopened?.failure).isNull()
    }

    @Test
    fun `une carte qui apparaît relit son sondage une fois par ouverture du fil`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()

        rig.controller.appeared("m1")
        runCurrent()
        rig.controller.appeared("m1")
        runCurrent()

        assertThat(rig.gateway.refreshes).containsExactly("conv" to "m1")
        assertThat(rig.controller.missed.value).isEmpty()
    }

    @Test
    fun `deux apparitions pendant la même lecture n'en lancent qu'une`() = runTest {
        val gateway = FakeGateway().apply { gate = CompletableDeferred() }
        val rig = Rig(backgroundScope, readable(), gateway)
        runCurrent()

        rig.controller.appeared("m1")
        runCurrent()
        rig.controller.appeared("m1")
        runCurrent()

        assertThat(gateway.refreshes).hasSize(1)
    }

    @Test
    fun `une lecture manquée se dit, se retente à la prochaine apparition, et se tait une fois servie`() = runTest {
        val gateway = FakeGateway().apply { refreshServes = false }
        val rig = Rig(backgroundScope, readable(), gateway)
        runCurrent()

        rig.controller.appeared("m1")
        runCurrent()
        assertThat(rig.controller.missed.value).containsExactly("m1")

        gateway.refreshServes = true
        rig.controller.appeared("m1")
        runCurrent()

        assertThat(gateway.refreshes).hasSize(2)
        assertThat(rig.controller.missed.value).isEmpty()
    }

    @Test
    fun `une bulle encore locale ne relit rien`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()

        rig.controller.appeared("cid_3f2c1a9e-0b7d-4c55-9a51-2f6f0f3f9d11")
        runCurrent()

        assertThat(rig.gateway.refreshes).isEmpty()
    }

    @Test
    fun `toucher une option envoie le choix, et la retoucher retire le vote`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()
        rig.gateway.ledger.value = mapOf("m1" to poll())

        rig.controller.vote("m1", "o2")
        runCurrent()
        rig.gateway.ledger.value = mapOf("m1" to poll(mine = listOf("o2")))
        rig.controller.vote("m1", "o2")
        runCurrent()

        assertThat(rig.gateway.votes).containsExactly(
            Triple("conv", "m1", listOf("o2")),
            Triple("conv", "m1", emptyList<String>()),
        ).inOrder()
        assertThat(rig.controller.voteNotices.value).isEmpty()
    }

    @Test
    fun `en choix multiple l'option touchée s'ajoute au choix`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()
        rig.gateway.ledger.value = mapOf("m1" to poll(mine = listOf("o1"), multipleChoice = true))

        rig.controller.vote("m1", "o2")
        runCurrent()

        assertThat(rig.gateway.votes.single().third).containsExactly("o1", "o2").inOrder()
    }

    @Test
    fun `un vote refusé, hors ligne ou sur un sondage clos se dit, et le geste suivant l'efface`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()
        rig.gateway.ledger.value = mapOf("m1" to poll())

        rig.gateway.voteOutcome = PollVoteOutcome.OFFLINE
        rig.controller.vote("m1", "o2")
        runCurrent()
        assertThat(rig.controller.voteNotices.value).containsExactly("m1", PollVoteOutcome.OFFLINE)

        rig.gateway.voteOutcome = PollVoteOutcome.FAILED
        rig.controller.vote("m1", "o2")
        runCurrent()
        assertThat(rig.controller.voteNotices.value).containsExactly("m1", PollVoteOutcome.FAILED)

        rig.gateway.voteOutcome = PollVoteOutcome.DONE
        rig.controller.vote("m1", "o2")
        runCurrent()
        assertThat(rig.controller.voteNotices.value).isEmpty()
    }

    @Test
    fun `un sondage clos n'envoie aucun vote et le dit`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()
        rig.gateway.ledger.value = mapOf("m1" to poll(closedAt = "2026-01-01T00:00:00.000Z"))

        rig.controller.vote("m1", "o2")
        runCurrent()

        assertThat(rig.gateway.votes).isEmpty()
        assertThat(rig.controller.voteNotices.value).containsExactly("m1", PollVoteOutcome.CLOSED)
    }

    @Test
    fun `un sondage inconnu du cache n'envoie aucun vote`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()

        rig.controller.vote("m1", "o2")
        runCurrent()

        assertThat(rig.gateway.votes).isEmpty()
        assertThat(rig.controller.voteNotices.value).isEmpty()
    }

    @Test
    fun `Voir les résultats ouvre la feuille du message et relit son décompte`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()

        rig.controller.openResults("m1")
        runCurrent()

        assertThat(rig.controller.resultsFor.value).isEqualTo("m1")
        assertThat(rig.gateway.refreshes).containsExactly("conv" to "m1")
    }

    @Test
    fun `rouvrir les résultats relit encore, la carte ayant déjà lu`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()
        rig.controller.appeared("m1")
        runCurrent()

        rig.controller.openResults("m1")
        runCurrent()

        assertThat(rig.gateway.refreshes).hasSize(2)
    }

    @Test
    fun `fermer la feuille des résultats ne désigne plus aucun message`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()
        rig.controller.openResults("m1")
        runCurrent()

        rig.controller.closeResults()

        assertThat(rig.controller.resultsFor.value).isNull()
    }

    @Test
    fun `une lecture manquée à l'ouverture des résultats se dit`() = runTest {
        val gateway = FakeGateway().apply { refreshServes = false }
        val rig = Rig(backgroundScope, readable(), gateway)
        runCurrent()

        rig.controller.openResults("m1")
        runCurrent()

        assertThat(rig.controller.missed.value).containsExactly("m1")
    }

    @Test
    fun `une bulle encore locale n'ouvre pas de résultats`() = runTest {
        val rig = Rig(backgroundScope, readable())
        runCurrent()

        rig.controller.openResults("cid_3f2c1a9e-0b7d-4c55-9a51-2f6f0f3f9d11")
        runCurrent()

        assertThat(rig.controller.resultsFor.value).isNull()
        assertThat(rig.gateway.refreshes).isEmpty()
    }
}
