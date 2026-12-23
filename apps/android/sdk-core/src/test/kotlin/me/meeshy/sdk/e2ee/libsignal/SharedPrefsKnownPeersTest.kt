package me.meeshy.sdk.e2ee.libsignal

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.session.SessionRepository
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #20181 — le registre des contacts connus chiffrés survit au redémarrage et n'appartient qu'à son compte. */
@RunWith(RobolectricTestRunner::class)
class SharedPrefsKnownPeersTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val alice = "64f0c0ffee0000000000aaaa"
    private val bob = "64f0c0ffee0000000000bbbb"
    private val carol = "64f0c0ffee0000000000cccc"

    @Test
    fun `a known peer survives a restart, in any case, for its account only`() {
        SharedPrefsKnownPeers(context).remember(alice, bob)

        val reopened = SharedPrefsKnownPeers(context)
        assertThat(reopened.knows(alice, bob)).isTrue()
        assertThat(reopened.knows(alice.uppercase(), bob.uppercase())).isTrue()
        assertThat(reopened.knows(carol, bob)).isFalse()
        assertThat(reopened.knows(alice, carol)).isFalse()
    }

    @Test
    fun `a device listed by the directory makes the peer known, an empty list does not`() = runTest {
        val registry = SharedPrefsKnownPeers(context)
        val session = mockk<SessionRepository> { every { currentUserId } returns alice }

        EndToEndPeerDeviceReach({ 0 }, registry, session).refresh(bob)
        assertThat(registry.knows(alice, bob)).isFalse()

        EndToEndPeerDeviceReach({ 1 }, registry, session).refresh(bob)
        assertThat(registry.knows(alice, bob)).isTrue()
    }
}
