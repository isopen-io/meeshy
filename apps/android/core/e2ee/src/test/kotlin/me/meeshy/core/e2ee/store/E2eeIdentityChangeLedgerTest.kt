package me.meeshy.core.e2ee.store

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.e2ee.vault.InMemoryRecordBackend
import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.TransactionalRecordVault
import org.junit.Test

/**
 * Ce que le coffre retient d'une identité rangée (#18982, #24342), sans libsignal : la décision et la trace sont du coffre
 * seul. Modèle de menace : un serveur qui ajoute un appareil au compte d'un contact, ou remplace la clé d'un appareil connu.
 */
class E2eeIdentityChangeLedgerTest {
    private val bob = "b2".repeat(12)
    private val carol = "c3".repeat(12)
    private val vault = TransactionalRecordVault(InMemoryRecordBackend())

    private fun key(seed: Int): ByteArray = ByteArray(33) { seed.toByte() }

    /** Ce que fait le store : il range la clé, puis remet au registre celle d'avant et celle qu'il vient de ranger. */
    private fun saved(userId: String, deviceId: Int, key: ByteArray, saysAddedDevice: Boolean = true, at: Long = 1_000L): E2eeIdentityChangeKind? =
        vault.write { transaction ->
            val previous = transaction.load(RecordKind.REMOTE_IDENTITY, "$userId.$deviceId")
            transaction.save(RecordKind.REMOTE_IDENTITY, "$userId.$deviceId", key)
            E2eeIdentityChanges.observe(userId, deviceId, previous, key, saysAddedDevice, at, transaction)
        }

    private fun settle(userId: String) = vault.write { E2eeIdentityChanges.settle(userId, it) }

    private fun unread(userId: String): List<E2eeIdentityChange> = vault.read { E2eeIdentityChanges.of(userId, it) }

    @Test
    fun theFirstDeviceOfAContact_leavesNoTrace() {
        assertThat(saved(bob, 1, key(1))).isNull()

        assertThat(unread(bob)).isEmpty()
    }

    @Test
    fun theDevicesLearntBeforeAFirstAcceptedSend_leaveNoTrace() {
        saved(bob, 1, key(1))

        assertThat(saved(bob, 2, key(2))).isNull()

        assertThat(unread(bob)).isEmpty()
    }

    @Test
    fun aDeviceNeverSeen_onceTheListIsSettled_isSaidAsAdded() {
        saved(bob, 1, key(1))
        settle(bob)

        val kind = saved(bob, 3, key(3), at = 42L)

        assertThat(kind).isEqualTo(E2eeIdentityChangeKind.DEVICE_ADDED)
        val trace = unread(bob).single()
        assertThat(trace.deviceId).isEqualTo(3)
        assertThat(trace.changedAt).isEqualTo(42L)
        assertThat(trace.kind).isEqualTo(E2eeIdentityChangeKind.DEVICE_ADDED)
    }

    @Test
    fun theSameDeviceUnderTheSameKey_leavesNoTrace() {
        saved(bob, 1, key(1))
        settle(bob)
        saved(bob, 3, key(3))
        val read = unread(bob).map { it.id }.toSet()
        vault.write { E2eeIdentityChanges.acknowledge(bob, read, it) }

        assertThat(saved(bob, 3, key(3))).isNull()
        assertThat(saved(bob, 1, key(1))).isNull()

        assertThat(unread(bob)).isEmpty()
    }

    @Test
    fun theSettledListOfAnotherContact_doesNotSettleThisOne() {
        saved(carol, 1, key(9))
        settle(carol)
        saved(bob, 1, key(1))

        assertThat(saved(bob, 2, key(2))).isNull()

        assertThat(unread(bob)).isEmpty()
    }

    /** Mes propres appareils ont leur approbation par QR : le store ne les dit jamais « ajoutés ». */
    @Test
    fun aDeviceThatIsNotAContacts_isNeverSaidAsAdded() {
        saved(bob, 1, key(1))
        settle(bob)

        assertThat(saved(bob, 2, key(2), saysAddedDevice = false)).isNull()

        assertThat(unread(bob)).isEmpty()
    }

    @Test
    fun aReplacedKey_isSaidAsReplaced_settledOrNot() {
        saved(bob, 1, key(1))

        val kind = saved(bob, 1, key(7), saysAddedDevice = false)

        assertThat(kind).isEqualTo(E2eeIdentityChangeKind.KEY_REPLACED)
        assertThat(unread(bob).single().kind).isEqualTo(E2eeIdentityChangeKind.KEY_REPLACED)
    }

    @Test
    fun anAddedDeviceWhoseKeyIsThenReplaced_isSaidAsReplaced() {
        saved(bob, 1, key(1))
        settle(bob)
        saved(bob, 3, key(3))

        saved(bob, 3, key(8))

        assertThat(unread(bob).single().kind).isEqualTo(E2eeIdentityChangeKind.KEY_REPLACED)
    }

    /** Un serveur qui sert le même numéro sous une autre casse du compte n'évite pas la trace. */
    @Test
    fun theSameDeviceNumberUnderAnotherCase_isNotSilent() {
        saved(bob, 1, key(1))
        settle(bob)

        val kind = saved(bob.uppercase(), 1, key(7))

        assertThat(kind).isEqualTo(E2eeIdentityChangeKind.DEVICE_ADDED)
        assertThat(unread(bob)).hasSize(1)
    }

    /** Une trace écrite par #18982, avant que la nature existe, se relit comme ce qu'elle était : une clé remplacée. */
    @Test
    fun aTraceWrittenBeforeTheKindExisted_readsAsAReplacedKey() {
        val legacy = """{"deviceId":1,"changedAt":1790000000000,"id":"3f0c"}"""
        vault.write { it.save(RecordKind.REMOTE_IDENTITY_CHANGE, "$bob.1", legacy.toByteArray()) }

        val trace = unread(bob).single()

        assertThat(trace).isEqualTo(E2eeIdentityChange(1, 1_790_000_000_000L, "3f0c", E2eeIdentityChangeKind.KEY_REPLACED))
    }

    @Test
    fun aTraceOfANatureThisVersionDoesNotKnow_staysUnread_asTheGravest() {
        val future = """{"deviceId":4,"changedAt":5,"id":"x","kind":"SOMETHING_NEWER"}"""
        vault.write { it.save(RecordKind.REMOTE_IDENTITY_CHANGE, "$bob.4", future.toByteArray()) }

        val trace = unread(bob).single()

        assertThat(trace.deviceId).isEqualTo(4)
        assertThat(trace.kind).isEqualTo(E2eeIdentityChangeKind.KEY_REPLACED)
    }

    @Test
    fun acknowledgingWhatWasShown_keepsADeviceAddedMeanwhile() {
        saved(bob, 1, key(1))
        settle(bob)
        saved(bob, 2, key(2))
        val shown = unread(bob).map { it.id }.toSet()
        saved(bob, 3, key(3))

        vault.write { E2eeIdentityChanges.acknowledge(bob, shown, it) }

        assertThat(unread(bob).map { it.deviceId }).containsExactly(3)
    }

    @Test
    fun theListOfAContact_isSettledOnce_andOnlyForThatContact() {
        assertThat(vault.read { E2eeIdentityChanges.isSettled(bob, it) }).isFalse()

        settle(bob)
        settle(bob.uppercase())

        assertThat(vault.read { E2eeIdentityChanges.isSettled(bob.uppercase(), it) }).isTrue()
        assertThat(vault.read { E2eeIdentityChanges.isSettled(carol, it) }).isFalse()
        assertThat(vault.read { it.keys(RecordKind.PEER_DEVICES_SETTLED) }).containsExactly(bob)
    }
}
