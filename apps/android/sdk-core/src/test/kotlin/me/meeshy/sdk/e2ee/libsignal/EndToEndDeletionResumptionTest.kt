package me.meeshy.sdk.e2ee.libsignal

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.runTest
import org.junit.Test

/** #24343 — une suppression pour tous laissée en cours se rejoue à l'ouverture de la session et à chaque reconnexion. */
class EndToEndDeletionResumptionTest {

    private class Rig(failing: Boolean = false) {
        var resumed = 0
        val reconnections = MutableSharedFlow<Unit>()
        val resumption = EndToEndDeletionResumption(
            resume = {
                resumed += 1
                check(!failing) { "vault locked" }
            },
            reconnections = reconnections,
            scope = CoroutineScope(Dispatchers.Unconfined),
        )
    }

    @Test
    fun `the pending deletions are replayed when the session opens`() = runTest {
        val rig = Rig()

        rig.resumption.attach()

        assertThat(rig.resumed).isEqualTo(1)
    }

    @Test
    fun `they are replayed again at each reconnection, until the session closes`() = runTest {
        val rig = Rig()
        rig.resumption.attach()

        rig.reconnections.emit(Unit)
        rig.resumption.detach()
        rig.reconnections.emit(Unit)

        assertThat(rig.resumed).isEqualTo(2)
    }

    @Test
    fun `a replay that fails does not stop the next one`() = runTest {
        val rig = Rig(failing = true)
        rig.resumption.attach()

        rig.reconnections.emit(Unit)

        assertThat(rig.resumed).isEqualTo(2)
    }
}
