package me.meeshy.sdk.e2ee.libsignal

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.e2ee.store.E2eeIdentityChange
import me.meeshy.core.e2ee.store.E2eeIdentityChangeKind
import org.junit.Test

/** #18982, #24342 — ce que le fil dit des traces non lues d'un contact : le plus grave, et rien que ce qui est montré. */
class PeerSecurityKeyChangesTest {
    private val added = E2eeIdentityChange(deviceId = 3, changedAt = 10L, id = "added", kind = E2eeIdentityChangeKind.DEVICE_ADDED)
    private val replaced = E2eeIdentityChange(deviceId = 1, changedAt = 20L, id = "replaced", kind = E2eeIdentityChangeKind.KEY_REPLACED)

    @Test
    fun nothingUnread_saysNothing() {
        assertThat(PeerSecurityKeyChanges.of("peer", emptyList())).isNull()
    }

    @Test
    fun onlyAddedDevices_areSaidAsAnAddedDevice() {
        val changes = requireNotNull(PeerSecurityKeyChanges.of("peer", listOf(added)))

        assertThat(changes.event).isEqualTo(PeerSecurityKeyEvent.DEVICE_ADDED)
        assertThat(changes.ids).containsExactly("added")
    }

    @Test
    fun aReplacedKey_isSaidFirst_andBothAreWhatWasShown() {
        val changes = requireNotNull(PeerSecurityKeyChanges.of("peer", listOf(added, replaced)))

        assertThat(changes.event).isEqualTo(PeerSecurityKeyEvent.KEY_REPLACED)
        assertThat(changes.ids).containsExactly("added", "replaced")
    }

    /** Une trace écrite avant #24342 n'a pas de nature : c'est une clé remplacée. */
    @Test
    fun aTraceWithoutAKind_isSaidAsAReplacedKey() {
        val legacy = E2eeIdentityChange(deviceId = 1, changedAt = 5L, id = "legacy")

        assertThat(requireNotNull(PeerSecurityKeyChanges.of("peer", listOf(legacy))).event).isEqualTo(PeerSecurityKeyEvent.KEY_REPLACED)
    }
}
