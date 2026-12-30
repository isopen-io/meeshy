package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.call.CallRecordingKind
import me.meeshy.sdk.model.call.CallRecordingPhase
import me.meeshy.sdk.model.call.CallRecordingState
import org.junit.Test

/**
 * #24265 — la notification à actions de la demande d'enregistrement, miroir de iOS `CallRecordingConsentNotifier` (#24226) :
 * le notifieur suit LUI-MÊME l'enregistrement, comme iOS l'attache au contrôleur. Une demande qui arrive app déjà en
 * arrière-plan doit partir : l'interface, elle, ne recompose plus une fois l'activité arrêtée.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class CallRecordingConsentNotifierTest {

    private class FakePoster : CallRecordingConsentPoster {
        val posted = mutableListOf<Triple<String, String, CallRecordingKind>>()
        val removed = mutableListOf<String>()
        override fun post(recordingId: String, requesterName: String, kind: CallRecordingKind) {
            posted += Triple(recordingId, requesterName, kind)
        }
        override fun remove(recordingId: String) {
            removed += recordingId
        }
    }

    private class Rig(scope: TestScope) {
        val poster = FakePoster()
        val recording = MutableStateFlow(CallRecordingState())
        var conversationId: String? = "open"
        val notifier = CallRecordingConsentNotifier(poster, recording, callNames(kernelLocks()), { conversationId }, scope.backgroundScope)
            .also { it.onParticipantNames(mapOf("u-awa" to "Awa")) }
    }

    private fun asking(recordingId: String = "r1", mustAnswer: Boolean = true, kind: CallRecordingKind = CallRecordingKind.AUDIO) =
        CallRecordingState(CallRecordingPhase.Pending("c1", recordingId, "u-awa", mine = false, mustAnswer = mustAnswer), kind)

    @Test
    fun `une demande qui arrive app deja en arriere-plan part en notification, nommant celui qui demande`() = runTest {
        val rig = Rig(this)
        rig.notifier.onAppActive(false)
        runCurrent()

        rig.recording.value = asking()
        runCurrent()

        assertThat(rig.poster.posted).containsExactly(Triple("r1", "Awa", CallRecordingKind.AUDIO))
    }

    /** Comme la notification de l'appel (#26800) : l'écran verrouillé ne dit pas avec qui se passe l'appel d'un chat rangé. */
    @Test
    fun `l'appel d'un chat range demande l'accord sans nommer qui demande, un chat a code seulement le nomme`() = runTest {
        val rig = Rig(this)
        rig.notifier.onAppActive(false)
        rig.conversationId = "ranged"
        rig.recording.value = asking("r1")
        runCurrent()
        rig.conversationId = "coded"
        rig.recording.value = asking("r2")
        runCurrent()

        assertThat(rig.poster.posted.map { it.second }).containsExactly("", "Awa").inOrder()
    }

    @Test
    fun `une demande dont la conversation est inconnue ne nomme personne`() = runTest {
        val rig = Rig(this)
        rig.notifier.onAppActive(false)
        rig.conversationId = null
        rig.recording.value = asking()
        runCurrent()

        assertThat(rig.poster.posted).containsExactly(Triple("r1", "", CallRecordingKind.AUDIO))
    }

    @Test
    fun `la demande part UNE fois, meme si l'annuaire ou l'etat se republient`() = runTest {
        val rig = Rig(this)
        rig.notifier.onAppActive(false)
        rig.recording.value = asking()
        runCurrent()

        rig.notifier.onParticipantNames(mapOf("u-awa" to "Awa", "u-bo" to "Bo"))
        rig.recording.value = asking().copy(capturingRecordingId = "autre")
        runCurrent()

        assertThat(rig.poster.posted).hasSize(1)
    }

    @Test
    fun `app au premier plan, aucune notification, la quitter avec la question ouverte la poste`() = runTest {
        val rig = Rig(this)
        rig.recording.value = asking()
        runCurrent()
        assertThat(rig.poster.posted).isEmpty()

        rig.notifier.onAppActive(false)
        runCurrent()

        assertThat(rig.poster.posted.map { it.first }).containsExactly("r1")
    }

    @Test
    fun `la demande close retire la notification`() = runTest {
        val rig = Rig(this)
        rig.notifier.onAppActive(false)
        rig.recording.value = asking()
        runCurrent()

        rig.recording.value = CallRecordingState()
        runCurrent()

        assertThat(rig.poster.removed).containsExactly("r1")
    }

    @Test
    fun `repondre ailleurs (carte, feuille) retire la notification`() = runTest {
        val rig = Rig(this)
        rig.notifier.onAppActive(false)
        rig.recording.value = asking()
        runCurrent()

        rig.recording.value = asking(mustAnswer = false)
        runCurrent()

        assertThat(rig.poster.removed).containsExactly("r1")
    }

    @Test
    fun `revenir au premier plan ne retire rien tant que la question reste ouverte, et ne reposte pas`() = runTest {
        val rig = Rig(this)
        rig.notifier.onAppActive(false)
        rig.recording.value = asking()
        runCurrent()

        rig.notifier.onAppActive(true)
        runCurrent()
        rig.notifier.onAppActive(false)
        runCurrent()

        assertThat(rig.poster.posted).hasSize(1)
        assertThat(rig.poster.removed).isEmpty()
    }

    @Test
    fun `sans demande rien n'est poste ni retire`() = runTest {
        val rig = Rig(this)
        rig.notifier.onAppActive(false)
        runCurrent()

        assertThat(rig.poster.posted).isEmpty()
        assertThat(rig.poster.removed).isEmpty()
    }

    @Test
    fun `une nouvelle demande retire l'ancienne notification avant de poster la sienne`() = runTest {
        val rig = Rig(this)
        rig.notifier.onAppActive(false)
        rig.recording.value = asking("r1")
        runCurrent()

        rig.recording.value = asking("r2", kind = CallRecordingKind.VIDEO)
        runCurrent()

        assertThat(rig.poster.removed).containsExactly("r1")
        assertThat(rig.poster.posted).containsExactly(
            Triple("r1", "Awa", CallRecordingKind.AUDIO),
            Triple("r2", "Awa", CallRecordingKind.VIDEO),
        ).inOrder()
    }

    @Test
    fun `un poste qui echoue n'eteint pas le suivi`() = runTest {
        val failing = object : CallRecordingConsentPoster {
            var calls = 0
            override fun post(recordingId: String, requesterName: String, kind: CallRecordingKind) {
                calls++
                if (calls == 1) throw SecurityException("notifications révoquées")
            }
            override fun remove(recordingId: String) = Unit
        }
        val recording = MutableStateFlow(CallRecordingState())
        val notifier = CallRecordingConsentNotifier(failing, recording, callNames(kernelLocks()), { "open" }, backgroundScope)
        notifier.onAppActive(false)
        recording.value = asking("r1")
        runCurrent()

        recording.value = asking("r2")
        runCurrent()

        assertThat(failing.calls).isEqualTo(2)
    }
}
