package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.ActiveCallMetadata
import me.meeshy.sdk.model.call.ActiveCallParticipant
import me.meeshy.sdk.model.call.ActiveCallParticipantUser
import me.meeshy.sdk.model.call.ActiveCallSession
import org.junit.Test

/** #24466 — la reprise au lancement : ligne vivante + pair présent ⇒ reprise ; sinon rien. */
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
    ) = CallLaunchResume(
        connections = flowOf(Unit, Unit),
        ownActiveCall = { reads[0]++; session },
        currentUserId = { me },
        isIdle = idle,
        fallbackPeerName = "Appel",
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
    fun `groupe - le pair est la conversation, sans nom de pair`() = runTest {
        val out = resume(session(participant("me"), participant("bob"), participant("eve"))).resumes().toList()

        assertThat(out.single().isGroupConversation).isTrue()
        assertThat(out.single().peerId).isEqualTo("conv-1")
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
