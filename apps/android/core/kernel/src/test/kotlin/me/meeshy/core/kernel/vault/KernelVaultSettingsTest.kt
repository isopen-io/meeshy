package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.core.kernel.service.KernelAlertPosition
import me.meeshy.core.kernel.service.KernelAttemptRow
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelCategoryMode
import me.meeshy.core.kernel.service.KernelCodeProof
import org.junit.Test

/**
 * Les réglages du coffre (N12 à N14, miroir de `KernelVaultModel+Settings` d'iOS) et le verrouillage, prouvés par un
 * client OPAQUE et une passerelle simulés : changer le code ne rechiffre rien, retirer un code propre rend le dossier
 * au code du Kernel, le journal se lit sous la session du coffre, et verrouiller RÉVOQUE la session serveur.
 */
class KernelVaultSettingsTest {

    private val PROOF = KernelCodeProof("trial", "fin")

    private class Clock(var now: Long = 1_800_000_000_000L)

    private fun TestScope.vault(gateway: FakeGateway = FakeGateway()) =
        KernelVault(gateway, FakeOpaque(), scope = this as CoroutineScope, clock = { Clock().now },
            crypto = UnconfinedTestDispatcher(testScheduler))

    private fun photo(bytes: ByteArray) =
        KernelIncoming(source = KernelPlainSource.of(bytes), name = "photo.jpg", mimeType = "image/jpeg", category = KernelCategory.IMAGE,
            thumbnail = byteArrayOf(1))

    @Test
    fun `changer le code ouvre au nouveau, plus a l'ancien, et ce qui etait range se relit sans rechiffrement`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        val bytes = ByteArray(2_000) { (it * 3).toByte() }
        vault.library.add(photo(bytes))
        val cipherBefore = gateway.parts.values.map { it.toList() }

        assertThat(vault.changeVaultCode("975318")).isTrue()
        vault.leave().join()

        assertThat(vault.unlock("246813")).isInstanceOf(KernelUnlockOutcome.Wrong::class.java)
        assertThat(vault.unlock("975318")).isEqualTo(KernelUnlockOutcome.Opened)
        vault.library.loadEntries(KernelCategory.IMAGE)
        val entry = vault.library.state.value.entries.getValue(KernelCategory.IMAGE).single()
        assertThat(vault.library.content(entry)).isEqualTo(bytes)
        assertThat(gateway.parts.values.map { it.toList() }).isEqualTo(cipherBefore)
    }

    @Test
    fun `un nouveau code ouvre une fois avant d'etre pose`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        vault.changeVaultCode("975318")
        vault.setOwnCode("112233", KernelCategory.VIDEO)

        assertThat(gateway.proofs).containsExactly(PROOF, PROOF, PROOF)
    }

    @Test
    fun `le nouveau code du coffre dit sa forme, celui d'un dossier jamais`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        vault.changeVaultCode("k7m2p9xa", KernelCodeKind.ALPHANUMERIC)
        vault.setOwnCode("112233", KernelCategory.VIDEO)
        vault.removeOwnCode(KernelCategory.VIDEO)

        assertThat(gateway.codeKinds).containsExactly(
            "VAULT" to null, "VAULT" to KernelCodeKind.ALPHANUMERIC, "VIDEO" to null, "VIDEO" to null,
        ).inOrder()
    }

    @Test
    fun `une cle arrivee alteree d'un bit ne se pose jamais, et l'ancien code ouvre toujours`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        gateway.altersWrappedKeys = true

        assertThat(vault.changeVaultCode("975318")).isFalse()
        assertThat(vault.state.value.lastError).isEqualTo(KernelProblem.CODE_NOT_PROVEN)
        assertThat(vault.setOwnCode("975318", KernelCategory.VIDEO)).isFalse()
        vault.leave().join()

        assertThat(vault.unlock("246813")).isEqualTo(KernelUnlockOutcome.Opened)
        assertThat(vault.mode(KernelCategory.VIDEO)).isEqualTo(KernelCategoryMode.INHERITED)
    }

    @Test
    fun `sortir du Kernel pendant l'essai garde l'ancien code`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        gateway.onCodeTrial = { vault.leave() }

        assertThat(vault.changeVaultCode("975318")).isFalse()
        gateway.onCodeTrial = {}

        assertThat(gateway.proofs).hasSize(1)
        assertThat(vault.unlock("246813")).isEqualTo(KernelUnlockOutcome.Opened)
    }

    @Test
    fun `une creation dont la cle arrive alteree ne cree rien`() = runTest {
        val gateway = FakeGateway().apply { altersWrappedKeys = true }

        assertThat(vault(gateway).create("246813")).isEqualTo(KernelCreateOutcome.FAILED)
        assertThat(gateway.hasVault).isFalse()
    }

    @Test
    fun `une seule cle de dossier alteree, et la creation ne cree rien`() = runTest {
        val gateway = FakeGateway().apply { altersOneFolder = true }

        assertThat(vault(gateway).create("246813")).isEqualTo(KernelCreateOutcome.FAILED)
        assertThat(gateway.hasVault).isFalse()
    }

    @Test
    fun `retirer un code propre dont la cle arrive alteree garde ce code`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        vault.setOwnCode("975318", KernelCategory.VIDEO)
        gateway.altersWrappedKeys = true

        assertThat(vault.removeOwnCode(KernelCategory.VIDEO)).isFalse()

        assertThat(vault.state.value.lastError).isEqualTo(KernelProblem.CODE_NOT_PROVEN)
        assertThat(vault.mode(KernelCategory.VIDEO)).isEqualTo(KernelCategoryMode.OWN_CODE)
    }

    @Test
    fun `une passerelle sans essai pose le code comme avant`() = runTest {
        val gateway = FakeGateway().apply { knowsTrials = false }
        val vault = vault(gateway)
        vault.create("246813")

        assertThat(vault.changeVaultCode("975318")).isTrue()
        assertThat(gateway.proofs).containsExactly(null, null)
    }

    @Test
    fun `retirer le code propre d'un dossier le rend au code du Kernel`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        vault.setOwnCode("975318", KernelCategory.VIDEO)

        assertThat(vault.removeOwnCode(KernelCategory.VIDEO)).isTrue()
        vault.leave().join()
        vault.unlock("246813")

        assertThat(vault.mode(KernelCategory.VIDEO)).isEqualTo(KernelCategoryMode.INHERITED)
        assertThat(vault.isReadable(KernelCategory.VIDEO)).isTrue()
    }

    @Test
    fun `un dossier a code propre encore ferme ne change pas de code et le dit`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        vault.setOwnCode("975318", KernelCategory.VIDEO)
        vault.leave().join()
        vault.unlock("246813")

        assertThat(vault.removeOwnCode(KernelCategory.VIDEO)).isFalse()
        assertThat(vault.state.value.lastError).isEqualTo(KernelProblem.CATEGORY_CLOSED)
        assertThat(vault.mode(KernelCategory.VIDEO)).isEqualTo(KernelCategoryMode.OWN_CODE)
    }

    @Test
    fun `le journal des tentatives se lit sous la session du coffre, et coffre ferme il dit pourquoi au lieu d'une liste vide`() = runTest {
        val gateway = FakeGateway().apply {
            attemptRows = listOf(KernelAttemptRow(kind = "unlock", success = false, at = "2026-12-13T10:00:00.000Z", device = "Pixel 9", location = "Lyon", ip = "81.2.x.x"))
        }
        val vault = vault(gateway)
        vault.create("246813")

        val read = vault.attempts()
        assertThat(read).isInstanceOf(KernelAttemptsRead.Rows::class.java)
        assertThat((read as KernelAttemptsRead.Rows).rows.single().location).isEqualTo("Lyon")
        assertThat(gateway.attemptSessions).hasSize(1)

        vault.leave().join()
        assertThat(vault.attempts()).isEqualTo(KernelAttemptsRead.Failed(KernelProblem.LOCKED))
        assertThat(gateway.attemptSessions).hasSize(1)
    }

    @Test
    fun `verrouiller efface les cles puis revoque la session serveur, et la porte se referme`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")

        vault.lock()

        assertThat(gateway.revoked).hasSize(1)
        assertThat(vault.isOpen).isFalse()
        KernelCategory.entries.forEach { assertThat(vault.isReadable(it)).isFalse() }
        assertThat(vault.state.value.phase).isInstanceOf(KernelPhase.Locked::class.java)
        assertThat(vault.state.value.openedCategories).isEmpty()
    }

    @Test
    fun `detruire efface les cles et rend le coffre a creer`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")

        assertThat(vault.destroy("pw")).isTrue()

        KernelCategory.entries.forEach { assertThat(vault.isReadable(it)).isFalse() }
        assertThat(vault.library.state.value.entries).isEmpty()
        assertThat(vault.state.value.phase).isEqualTo(KernelPhase.Intro)
    }

    @Test
    fun `la position n'accompagne un essai qu'avec l'accord du proprietaire`() = runTest {
        val gateway = FakeGateway()
        var reads = 0
        val here = KernelAlertPosition(48.1, 2.3, 12.0)
        val vault = KernelVault(gateway, FakeOpaque(), scope = this, crypto = UnconfinedTestDispatcher(testScheduler),
            lastPosition = { reads += 1; here })
        vault.create("246813")
        vault.leave().join()
        vault.unlock("246813")
        assertThat(gateway.positions).containsExactly(null)
        assertThat(reads).isEqualTo(0)

        assertThat(vault.setAlertPosition(true)).isTrue()
        assertThat(vault.state.value.status?.alertPosition).isTrue()
        vault.leave().join()
        vault.unlock("000000")
        vault.unlock("246813")

        assertThat(gateway.positions).containsExactly(null, here, here).inOrder()
    }

    @Test
    fun `une position illisible n'arrete pas un essai`() = runTest {
        val gateway = FakeGateway().apply { alertPosition = true }
        val vault = KernelVault(gateway, FakeOpaque(), scope = this, crypto = UnconfinedTestDispatcher(testScheduler),
            lastPosition = { throw SecurityException("retiree") })
        vault.create("246813")
        vault.leave().join()

        assertThat(vault.unlock("246813")).isEqualTo(KernelUnlockOutcome.Opened)
        assertThat(gateway.positions).containsExactly(null)
    }

    @Test
    fun `coffre ferme, la position dans les alertes ne se regle pas`() = runTest {
        val gateway = FakeGateway()
        val vault = vault(gateway)
        vault.create("246813")
        vault.leave().join()

        assertThat(vault.setAlertPosition(true)).isFalse()
        assertThat(gateway.alertPosition).isFalse()
    }

    @Test
    fun `le pave qui parait releve la position, avec l'accord du proprietaire seulement`() = runTest {
        val gateway = FakeGateway()
        var prepared = 0
        val vault = KernelVault(gateway, FakeOpaque(), scope = this, crypto = UnconfinedTestDispatcher(testScheduler),
            preparePosition = { prepared += 1; if (prepared == 2) throw SecurityException("retiree") })
        vault.create("246813")
        vault.codePadShown()
        assertThat(prepared).isEqualTo(0)

        vault.setAlertPosition(true)
        vault.codePadShown()
        vault.codePadShown()
        assertThat(prepared).isEqualTo(2)
    }
}
