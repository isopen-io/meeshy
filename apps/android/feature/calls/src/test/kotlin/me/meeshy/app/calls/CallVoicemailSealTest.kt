package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.outbox.ConversationPlaintextVerdict
import me.meeshy.sdk.outbox.OutboxAdmissionVerdict
import org.junit.Test

/** #24756 — seul un feu vert de la garde du clair rend la conversation « claire » ; tout le reste vaut scellé. */
@OptIn(ExperimentalCoroutinesApi::class)
class CallVoicemailSealTest {

    private fun TestScope.watched(seal: CallVoicemailSeal, conversationId: String = "c1"): CallVoicemailSeal {
        seal.watch(backgroundScope, conversationId)
        return seal
    }

    private fun sealedFor(verdict: OutboxAdmissionVerdict): Boolean? {
        var sealed: Boolean? = null
        runTest(UnconfinedTestDispatcher()) {
            val seal = watched(CallVoicemailSeal(ConversationPlaintextVerdict { verdict }))
            sealed = seal.reading.value.sealedIn("c1")
        }
        return sealed
    }

    @Test
    fun `une conversation admise en clair se lit claire`() {
        assertThat(sealedFor(OutboxAdmissionVerdict.ADMIT)).isFalse()
    }

    @Test
    fun `une conversation retenue se lit scellee`() {
        assertThat(sealedFor(OutboxAdmissionVerdict.WITHHOLD)).isTrue()
    }

    @Test
    fun `un mode illisible ou refuse reste inconnu`() {
        assertThat(sealedFor(OutboxAdmissionVerdict.WAIT)).isNull()
        assertThat(sealedFor(OutboxAdmissionVerdict.UNREACHABLE)).isNull()
    }

    @Test
    fun `une lecture qui echoue reste inconnue`() = runTest(UnconfinedTestDispatcher()) {
        val seal = watched(CallVoicemailSeal(ConversationPlaintextVerdict { error("base illisible") }))

        assertThat(seal.reading.value.sealedIn("c1")).isNull()
    }

    @Test
    fun `la lecture d'une conversation ne vaut pas pour une autre`() = runTest(UnconfinedTestDispatcher()) {
        val seal = watched(CallVoicemailSeal(ConversationPlaintextVerdict { OutboxAdmissionVerdict.ADMIT }))

        assertThat(seal.reading.value.sealedIn("c2")).isNull()
    }

    @Test
    fun `un chiffrement active pendant la sonnerie se relit`() = runTest(UnconfinedTestDispatcher()) {
        var verdict = OutboxAdmissionVerdict.ADMIT
        val changes = MutableSharedFlow<Unit>()
        val seal = watched(CallVoicemailSeal(ConversationPlaintextVerdict { verdict }) { changes })

        verdict = OutboxAdmissionVerdict.WITHHOLD
        changes.emit(Unit)

        assertThat(seal.reading.value.sealedIn("c1")).isTrue()
    }

    @Test
    fun `un appel range oublie sa lecture et cesse d'ecouter la conversation`() = runTest(UnconfinedTestDispatcher()) {
        var verdict = OutboxAdmissionVerdict.ADMIT
        val changes = MutableSharedFlow<Unit>()
        val seal = watched(CallVoicemailSeal(ConversationPlaintextVerdict { verdict }) { changes })

        seal.onTransition(CallState.Idle)
        verdict = OutboxAdmissionVerdict.WITHHOLD
        changes.emit(Unit)

        assertThat(seal.reading.value).isEqualTo(CallVoicemailReading())
        assertThat(changes.subscriptionCount.value).isEqualTo(0)
    }

    @Test
    fun `un appel qui finit garde sa lecture pour l'ecran de fin`() = runTest(UnconfinedTestDispatcher()) {
        val changes = MutableSharedFlow<Unit>()
        val seal = watched(CallVoicemailSeal(ConversationPlaintextVerdict { OutboxAdmissionVerdict.ADMIT }) { changes })

        seal.onTransition(CallState.Ended(CallEndReason.Missed))

        assertThat(seal.reading.value.sealedIn("c1")).isFalse()
        assertThat(changes.subscriptionCount.value).isEqualTo(1)
    }
}
