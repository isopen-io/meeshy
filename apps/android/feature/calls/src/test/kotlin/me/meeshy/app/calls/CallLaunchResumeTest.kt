package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.ActiveCallMetadata
import me.meeshy.sdk.model.call.ActiveCallParticipant
import me.meeshy.sdk.model.call.ActiveCallParticipantUser
import me.meeshy.sdk.model.call.ActiveCallSession
import org.junit.Test

/** #24466 — la reprise au lancement : ligne vivante + pair présent ⇒ reprise ; sinon rien. */
@OptIn(ExperimentalCoroutinesApi::class)
class CallLaunchResumeTest {

    private fun participant(id: String, name: String? = null, leftAt: String? = null) =
        ActiveCallParticipant(userId = id, user = name?.let { ActiveCallParticipantUser(id = id, username = it, displayName = it) }, leftAt = leftAt)

    private fun session(vararg p: ActiveCallParticipant, video: Boolean = false) = ActiveCallSession(
        id = "call-1", conversationId = "conv-1", mode = "p2p", status = "active",
        metadata = ActiveCallMetadata(type = if (video) "video" else "audio"), participants = p.toList(),
    )

    private fun resume(
        session: ActiveCallSession?,
        me: String? = "me",
        idle: () -> Boolean = { true },
        reads: IntArray = IntArray(1),
        latch: CallLaunchResumeLatch = CallLaunchResumeLatch(),
        connections: Flow<Unit> = flowOf(Unit, Unit),
        ledger: CallResumeLedger = CallResumeLedger(),
    ) = CallLaunchResume(
        connections = connections,
        ownActiveCall = { reads[0]++; session },
        currentUserId = { me },
        isIdle = idle,
        fallbackPeerName = "Appel",
        latch = latch,
        ledger = ledger,
    )

    @Test
    fun `ligne vivante et pair present - une reprise, une seule malgre deux connexions`() = runTest {
        val reads = IntArray(1)
        val out = resume(session(participant("me"), participant("bob", "Bob"), video = true), reads = reads).resumes().toList()

        assertThat(out).containsExactly(
            CallLaunchResumeRequest("call-1", "conv-1", "bob", "Bob", isVideo = true, isGroupConversation = false),
        )
        assertThat(reads[0]).isEqualTo(1)
    }

    @Test
    fun `la reprise due est inscrite au registre - la pile d'appel la traite en reprise, pas en appel neuf (iOS CallResumeLedger)`() = runTest {
        val ledger = CallResumeLedger()

        resume(session(participant("me"), participant("bob", "Bob")), ledger = ledger).resumes().toList()

        assertThat(ledger.isResuming("call-1")).isTrue()
        assertThat(ledger.isResuming("call-2")).isFalse()
    }

    @Test
    fun `aucune reprise due - rien d'inscrit au registre`() = runTest {
        val ledger = CallResumeLedger()

        resume(session(participant("me"), participant("bob", leftAt = "x")), ledger = ledger).resumes().toList()

        assertThat(ledger.isResuming("call-1")).isFalse()
        assertThat(ledger.isResuming("")).isFalse()
    }

    @Test
    fun `appel termine ou introuvable - rien`() = runTest {
        assertThat(resume(null).resumes().toList()).isEmpty()
    }

    @Test
    fun `ma ligne quittee ou plus personne - rien`() = runTest {
        assertThat(resume(session(participant("me", leftAt = "x"), participant("bob"))).resumes().toList()).isEmpty()
        assertThat(resume(session(participant("me"), participant("bob", leftAt = "x"))).resumes().toList()).isEmpty()
    }

    @Test
    fun `appareil deja en appel - cession, le serveur n'est meme pas lu`() = runTest {
        val reads = IntArray(1)
        val out = resume(session(participant("me"), participant("bob")), idle = { false }, reads = reads).resumes().toList()

        assertThat(out).isEmpty()
        assertThat(reads[0]).isEqualTo(0)
    }

    @Test
    fun `un appel pris pendant la lecture cede aussi`() = runTest {
        var calls = 0
        val out = resume(session(participant("me"), participant("bob")), idle = { calls++ == 0 }).resumes().toList()

        assertThat(out).isEmpty()
    }

    @Test
    fun `sans utilisateur connecte - rien`() = runTest {
        assertThat(resume(session(participant("me"), participant("bob")), me = null).resumes().toList()).isEmpty()
    }

    @Test
    fun `groupe - aucun pair a negocier, le maillage prend la conversation`() = runTest {
        val out = resume(session(participant("me"), participant("bob"), participant("eve"))).resumes().toList()

        assertThat(out.single().isGroupConversation).isTrue()
        assertThat(out.single().peerId).isEmpty()
        assertThat(out.single().conversationId).isEqualTo("conv-1")
    }

    @Test
    fun `groupe dont un membre est parti - reste un groupe (iOS compte tous les autres)`() = runTest {
        val out = resume(session(participant("me"), participant("bob", "Bob"), participant("eve", leftAt = "x"))).resumes().toList()

        assertThat(out.single().isGroupConversation).isTrue()
        assertThat(out.single().peerId).isEmpty()
    }

    @Test
    fun `une seule relecture par session d'app - l'ecran recompose ne reprend pas deux fois`() = runTest {
        val latch = CallLaunchResumeLatch()
        val reads = IntArray(1)
        val live = session(participant("me"), participant("bob", "Bob"))

        val first = resume(live, reads = reads, latch = latch).resumes().toList()
        val second = resume(live, reads = reads, latch = latch).resumes().toList()

        assertThat(first).hasSize(1)
        assertThat(second).isEmpty()
        assertThat(reads[0]).isEqualTo(1)
    }

    @Test
    fun `une attente sans connexion ne consomme pas la reprise`() = runTest {
        val latch = CallLaunchResumeLatch()
        val live = session(participant("me"), participant("bob", "Bob"))

        val before = resume(live, latch = latch, connections = flowOf()).resumes().toList()
        val after = resume(live, latch = latch).resumes().toList()

        assertThat(before).isEmpty()
        assertThat(after).hasSize(1)
    }

    /** L'activité recréée (thème, langue) annule son effet pendant la requête : l'appel n'a été ni lu, ni repris. */
    @Test
    fun `une relecture annulee avant sa reponse laisse la reprise au suivant`() = runTest {
        val latch = CallLaunchResumeLatch()
        val abandoned = CallLaunchResume(flowOf(Unit), { awaitCancellation() }, { "me" }, { true }, latch = latch)

        val reading = launch(UnconfinedTestDispatcher(testScheduler)) { abandoned.resumes().toList() }
        reading.cancelAndJoin()

        assertThat(latch.isSpent).isFalse()
        val next = resume(session(participant("me"), participant("bob", "Bob")), latch = latch).resumes().toList()
        assertThat(next.map { it.callId }).containsExactly("call-1")
    }

    @Test
    fun `sonde en echec - rien, jamais d'exception`() = runTest {
        val r = CallLaunchResume(flowOf(Unit), { error("réseau") }, { "me" }, { true })
        assertThat(r.resumes().toList()).isEmpty()
    }

    @Test
    fun `sans connexion - aucune lecture`() = runTest {
        val reads = IntArray(1)
        val r = CallLaunchResume(flowOf(), { reads[0]++; null }, { "me" }, { true })
        assertThat(r.resumes().toList()).isEmpty()
        assertThat(reads[0]).isEqualTo(0)
    }
}
