package me.meeshy.core.e2ee.flow

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.signal.E2eeDeletionIntent
import me.meeshy.core.e2ee.signal.E2eeDeletionIntents
import me.meeshy.core.e2ee.store.E2eeForeignVaultException
import me.meeshy.core.e2ee.vault.RecordKind
import org.junit.Assert.assertThrows
import org.junit.Test

/** #24343 — une suppression pour tous en cours survit au processus : elle est au coffre, pour le seul compte qui l'a demandée. */
class E2eeDeletionIntentsTest {
    private val alice = "64f0c0ffee0000000000aaaa"
    private val bob = "64f0c0ffee0000000000bbbb"
    private val conversation = "64f0c0ffee000000000c0001"

    private fun intent(messageId: String, requestedAt: Long) = E2eeDeletionIntent(messageId, conversation, bob, requestedAt)

    @Test
    fun anIntent_isReadBackByAnotherInstanceOnTheSameVault_oldestFirst() = runTest {
        val device = E2eeTestDevice(FakeE2eeServer(), alice).enroll()
        E2eeDeletionIntents(device.vault, alice).remember(intent("m2", requestedAt = 20L))
        E2eeDeletionIntents(device.vault, alice).remember(intent("m1", requestedAt = 10L))

        val relaunched = E2eeDeletionIntents(device.vault, alice)

        assertThat(relaunched.pending()).containsExactly(intent("m1", 10L), intent("m2", 20L)).inOrder()
    }

    @Test
    fun aForgottenIntent_isNeverReplayed() = runTest {
        val device = E2eeTestDevice(FakeE2eeServer(), alice).enroll()
        val intents = E2eeDeletionIntents(device.vault, alice)
        intents.remember(intent("m1", requestedAt = 10L))

        intents.forget("m1")

        assertThat(intents.pending()).isEmpty()
        assertThat(device.vault.read { it.keys(RecordKind.PENDING_DELETION) }).isEmpty()
    }

    @Test
    fun theIntentsOfAnotherAccount_areSilent_andItCannotWriteAny() = runTest {
        val device = E2eeTestDevice(FakeE2eeServer(), alice).enroll()
        E2eeDeletionIntents(device.vault, alice).remember(intent("m1", requestedAt = 10L))
        val stranger = E2eeDeletionIntents(device.vault, bob)

        assertThat(stranger.pending()).isEmpty()
        assertThrows(E2eeForeignVaultException::class.java) { stranger.remember(intent("m2", requestedAt = 20L)) }
        assertThrows(E2eeForeignVaultException::class.java) { stranger.forget("m1") }
        assertThat(E2eeDeletionIntents(device.vault, alice).pending()).containsExactly(intent("m1", 10L))
    }

    @Test
    fun aRecordTheVaultCannotRead_doesNotHideTheOthers() = runTest {
        val device = E2eeTestDevice(FakeE2eeServer(), alice).enroll()
        val intents = E2eeDeletionIntents(device.vault, alice)
        intents.remember(intent("m1", requestedAt = 10L))
        device.vault.write { it.save(RecordKind.PENDING_DELETION, "m9", "pas du json".toByteArray()) }

        assertThat(intents.pending()).containsExactly(intent("m1", 10L))
    }
}
