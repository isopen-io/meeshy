package me.meeshy.core.e2ee.flow

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.seal.E2eeSealException
import me.meeshy.core.e2ee.vault.InMemoryRecordBackend
import me.meeshy.core.e2ee.wire.LibsignalSendRequest
import org.junit.Test

/**
 * #20181 — un serveur qui CACHE les appareils d'un contact déjà connu chiffré n'obtient jamais le clair : l'envoi est refusé,
 * même après que ce serveur a fait vider le coffre (`E2EE_DEVICE_NOT_BOUND`, puis `E2EE_IDENTITY_REVOKED`).
 */
class E2eeKnownPeersTest {
    private val alice = "64f0c0ffee0000000000aaaa"
    private val bob = "64f0c0ffee0000000000bbbb"
    private val carol = "64f0c0ffee0000000000cccc"

    private fun content(text: String) = E2eeContent.compose(text, "fr", null, "conv1", "cid_1", 1L)

    private suspend fun send(from: E2eeTestDevice, to: String) {
        from.sealer.sealAndDeliver(content("un"), to) { from.session.send("conv1", to, LibsignalSendRequest.of("cid_1", it, null)) }
    }

    private fun FakeE2eeServer.hide(userId: String) = active(userId).forEach { it.retired = true }

    private suspend fun refusal(from: E2eeTestDevice, to: String): Throwable? =
        runCatching { from.sealer.seal(content("secret"), to) }.exceptionOrNull()

    @Test
    fun aPeerWrittenTo_thenReset_thenHidden_isRefused_neverWithoutDevice() = runTest {
        val server = FakeE2eeServer()
        val a = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        send(a, bob)

        a.registrar.reset()
        a.enroll()
        server.hide(bob)

        assertThat(refusal(a, bob)).isInstanceOf(E2eeSealException.RecipientDevicesUnreachable::class.java)
    }

    @Test
    fun aPeerWhoOnlyWroteToMe_thenReset_thenHidden_isRefused() = runTest {
        val server = FakeE2eeServer()
        val a = E2eeTestDevice(server, alice).enroll()
        val b = E2eeTestDevice(server, bob).enroll()
        send(b, alice)
        a.opener.catchUp()

        a.registrar.reset()
        a.enroll()
        server.hide(bob)

        assertThat(refusal(a, bob)).isInstanceOf(E2eeSealException.RecipientDevicesUnreachable::class.java)
    }

    /** Une installation d'avant le registre : ce que le coffre sait y entre au moment où on l'efface. */
    @Test
    fun aPeerKnownOnlyToTheVault_entersTheRegistry_whenTheVaultIsErased() = runTest {
        val server = FakeE2eeServer()
        val backend = InMemoryRecordBackend()
        val before = E2eeTestDevice(server, alice, backend).enroll()
        E2eeTestDevice(server, bob).enroll()
        send(before, bob)
        val updated = E2eeTestDevice(server, alice, backend, InMemoryKnownPeers())

        updated.registrar.reset()

        assertThat(updated.knownPeers.knows(alice, bob)).isTrue()
        assertThat(updated.knownPeers.knows(alice, alice)).isFalse()
    }

    /** Des appareils LISTÉS sans bundle, puis cachés : le contact a été connu, même sans session ouverte. */
    @Test
    fun aPeerOnceListed_thenHidden_isRefused() = runTest {
        val server = FakeE2eeServer()
        val a = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        server.withholdBundles = true
        refusal(a, bob)

        server.hide(bob)

        assertThat(refusal(a, bob)).isInstanceOf(E2eeSealException.RecipientDevicesUnreachable::class.java)
    }

    /** Un autre compte sur le même appareil : le registre de l'un ne dit rien à l'autre, et l'un le retrouve à son retour. */
    @Test
    fun theRegistryIsKeptPerAccount_acrossAnAccountChange() = runTest {
        val server = FakeE2eeServer()
        val backend = InMemoryRecordBackend()
        val registry = InMemoryKnownPeers()
        val a = E2eeTestDevice(server, alice, backend, registry).enroll()
        E2eeTestDevice(server, bob).enroll()
        send(a, bob)
        server.hide(bob)

        val c = E2eeTestDevice(server, carol, backend, registry).enroll()
        assertThat(refusal(c, bob)).isInstanceOf(E2eeSealException.RecipientHasNoDevice::class.java)

        val back = E2eeTestDevice(server, alice, backend, registry).enroll()
        assertThat(refusal(back, bob)).isInstanceOf(E2eeSealException.RecipientDevicesUnreachable::class.java)
    }

    @Test
    fun aPeerKnownUnderAnotherCase_isStillKnown() = runTest {
        val server = FakeE2eeServer()
        val a = E2eeTestDevice(server, alice).enroll()
        E2eeTestDevice(server, bob).enroll()
        send(a, bob)

        assertThat(a.cipher.hasKnown(bob.uppercase())).isTrue()
    }

    @Test
    fun aPeerNeverSeenEncrypted_keepsTheAutomaticRedirection() = runTest {
        val server = FakeE2eeServer()
        val a = E2eeTestDevice(server, alice).enroll()

        assertThat(refusal(a, bob)).isInstanceOf(E2eeSealException.RecipientHasNoDevice::class.java)
    }
}
