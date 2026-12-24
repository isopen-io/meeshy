package me.meeshy.core.kernel.vault

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.IOException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import me.meeshy.core.kernel.KernelBase64Url
import me.meeshy.core.kernel.deposit.KernelDepositBox
import me.meeshy.core.kernel.deposit.KernelDepositDecision
import me.meeshy.core.kernel.deposit.KernelDepositGate
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope
import me.meeshy.core.kernel.deposit.KernelDepositLot
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelDepositPair
import me.meeshy.core.kernel.service.KernelService
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.CODE
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.NOW
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.OWN
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.founded
import me.meeshy.core.kernel.vault.KernelDepositDevice.Companion.incoming
import org.junit.Test

/** Ajouter sans code (#25158) : Kernel fermé, une clé publique, et rien qui sache relire. */
@OptIn(ExperimentalCoroutinesApi::class)
class KernelDepositorTest {
    private val image = KernelCategory.IMAGE
    private val photo = ByteArray(2_000) { it.toByte() }

    private class Rig(val gateway: KernelWireGateway, val device: KernelDepositDevice, val depositor: KernelDepositor) {
        val pin get() = device.pins.read()
        suspend fun deposit(item: KernelIncoming) = depositor.deposit(item, pin)
    }

    /** Un appareil qui a tapé son code une fois, puis refermé le Kernel. */
    private suspend fun TestScope.closed(gateway: KernelWireGateway? = null): Rig {
        val served = gateway ?: founded(this)
        val device = KernelDepositDevice(this, served)
        val vault = device.opened()
        advanceUntilIdle()
        vault.leave().join()
        served.tape.clear()
        return Rig(served, device, depositor(served))
    }

    private fun TestScope.depositor(gateway: KernelWireGateway) = KernelDepositor(KernelService(gateway), { NOW }, UnconfinedTestDispatcher(testScheduler))

    private suspend fun KernelVault.reads(category: KernelCategory = image): List<ByteArray?> {
        library.loadEntries(category)
        return library.state.value.entries[category].orEmpty().map { library.content(it) }
    }

    @Test
    fun `un appareil ferme garde une photo sans code, un autre appareil la relit avec le code`() = runTest {
        val rig = closed()

        assertThat(rig.deposit(incoming())).isEqualTo(KernelDepositOutcome.Kept)

        assertThat(rig.gateway.tape).containsExactly(
            "POST me/kernel/deposits $BODY",
            "PUT me/kernel/deposits/it0/parts/0 jeton <octets>",
            "POST me/kernel/deposits/it0/commit jeton {}",
        ).inOrder()
        val row = rig.gateway.items.single()
        assertThat(row.state).isEqualTo("DEPOSITED")
        assertThat(row.wrappedDek).isNull()
        val other = KernelDepositDevice(this, rig.gateway).vault().also { it.refresh(); it.unlock(CODE) }
        assertThat(other.reads().single()).isEqualTo(photo)
        assertThat(other.library.state.value.entries.getValue(image).single().manifest.name).isEqualTo("photo.jpg")
    }

    @Test
    fun `juste apres la creation, avant toute relecture de l'etat, ce qui part sans code se relit ailleurs`() = runTest {
        val gateway = KernelWireGateway().apply { deposits = KernelWireGateway.Deposits() }
        val device = KernelDepositDevice(this, gateway)
        val creating = device.vault()
        creating.create(CODE)
        creating.deposits.settled()
        advanceUntilIdle()

        assertThat(depositor(gateway).deposit(incoming(), device.pins.read())).isEqualTo(KernelDepositOutcome.Kept)

        val other = KernelDepositDevice(this, gateway).vault().also { it.refresh(); it.unlock(CODE) }
        assertThat(other.reads().single()).isEqualTo(photo)
    }

    @Test
    fun `sans coffre nomme, rien ne se scelle et rien ne part`() = runTest {
        val rig = closed()
        val item = incoming()

        assertThat(rig.depositor.deposit(item, rig.pin.copy(vaultId = ""))).isEqualTo(KernelDepositOutcome.NeedsCode())

        assertThat(rig.gateway.tape).isEmpty()
        assertThat(KernelDepositLot.of(listOf(item))).isEqualTo(KernelDepositLot(setOf("IMAGE")))
    }

    @Test
    fun `une coupure pendant l'envoi se reprend avec le meme sceau, et ne fait qu'un element`() = runTest {
        val rig = closed()
        val item = incoming()
        rig.gateway.uploadsToDrop = 1
        assertThat(rig.deposit(item)).isEqualTo(KernelDepositOutcome.Stopped(KernelProblem.GENERIC))
        val seal = rig.gateway.items.single().depositSeal

        assertThat(rig.deposit(item)).isEqualTo(KernelDepositOutcome.Kept)

        val row = rig.gateway.items.single()
        assertThat(row.depositSeal).isEqualTo(seal)
        assertThat(row.state).isEqualTo("DEPOSITED")
    }

    @Test
    fun `une validation gardee dont la reponse se perd se retrouve gardee, sans rien renvoyer`() = runTest {
        val rig = closed()
        val item = incoming()
        rig.gateway.commitAnswersToDrop = 1
        assertThat(rig.deposit(item)).isEqualTo(KernelDepositOutcome.Stopped(KernelProblem.MAYBE_KEPT))
        rig.gateway.tape.clear()

        assertThat(rig.deposit(item)).isEqualTo(KernelDepositOutcome.Kept)

        assertThat(rig.gateway.tape).containsExactly("POST me/kernel/deposits $BODY")
        assertThat(rig.gateway.items).hasSize(1)
    }

    @Test
    fun `le doute dure tant que la passerelle n'a pas repondu, et tombe a sa reponse`() = runTest {
        val rig = closed()
        val item = incoming()
        rig.gateway.commitAnswersToDrop = 1
        rig.deposit(item)
        rig.gateway.beforeAnswer = { throw IOException("hors ligne") }
        assertThat(rig.deposit(item)).isEqualTo(KernelDepositOutcome.Stopped(KernelProblem.MAYBE_KEPT))

        val refused = incoming()
        rig.gateway.beforeAnswer = {}
        rig.gateway.refusals["me/kernel/deposits/it1/commit"] = 401 to "UNAUTHORIZED"
        assertThat(rig.deposit(refused)).isEqualTo(KernelDepositOutcome.Stopped(KernelProblem.GENERIC))
        rig.gateway.beforeAnswer = { throw IOException("hors ligne") }
        assertThat(rig.deposit(refused)).isEqualTo(KernelDepositOutcome.Stopped(KernelProblem.GENERIC))
    }

    @Test
    fun `un jeton mort se redemande une fois avec le meme sceau`() = runTest {
        val rig = closed()
        rig.gateway.refusals["me/kernel/deposits/it0/parts/0"] = 403 to "KERNEL_DEPOSIT_TOKEN_INVALID"

        assertThat(rig.deposit(incoming())).isEqualTo(KernelDepositOutcome.Kept)

        assertThat(rig.gateway.tape.count { it == "POST me/kernel/deposits $BODY" }).isEqualTo(2)
        assertThat(rig.gateway.items).hasSize(1)
    }

    @Test
    fun `un second jeton mort dans le meme essai mene au code`() = runTest {
        val rig = closed()
        rig.gateway.refusals["me/kernel/deposits/it0/parts/0"] = 403 to "KERNEL_DEPOSIT_TOKEN_INVALID"
        rig.gateway.refusals["me/kernel/deposits/it0/commit"] = 403 to "KERNEL_DEPOSIT_TOKEN_INVALID"

        assertThat(rig.deposit(incoming())).isEqualTo(KernelDepositOutcome.NeedsCode())
    }

    @Test
    fun `tout refus mene au code, et l'element s'y finit et s'y relit`() = runTest {
        val routes = listOf("me/kernel/deposits", "me/kernel/deposits/it0/parts/0", "me/kernel/deposits/it0/commit")
        for ((status, code) in REFUSALS) for (route in routes) {
            val rig = closed()
            val item = incoming()
            rig.gateway.refusals[route] = status to code

            assertWithMessage("$status $code sur $route").that(rig.deposit(item)).isEqualTo(KernelDepositOutcome.NeedsCode())
            assertThat(KernelDepositGate.decide(null, rig.pin, KernelDepositLot.of(listOf(item)), NOW)).isInstanceOf(KernelDepositDecision.Code::class.java)

            rig.finishesWithTheCode(item)
        }
    }

    private suspend fun Rig.finishesWithTheCode(item: KernelIncoming) {
        val vault = device.vault()
        vault.refresh()
        assertThat(vault.unlock(CODE)).isEqualTo(KernelUnlockOutcome.Opened)
        assertThat(vault.library.add(item)).isTrue()
        val row = gateway.items.single()
        assertThat(row.state).isEqualTo("COMMITTED")
        assertThat(row.depositSeal).isNull()
        assertThat(vault.reads().single()).isEqualTo(photo)
        vault.leave().join()
    }

    @Test
    fun `un element deja garde sans code et reponse perdue se finit par le code sans doublon`() = runTest {
        val rig = closed()
        val item = incoming()
        rig.gateway.commitAnswersToDrop = 1
        rig.deposit(item)

        val vault = rig.device.vault().also { it.refresh(); it.unlock(CODE) }
        assertThat(vault.library.add(item)).isTrue()

        assertThat(rig.gateway.items.single().state).isEqualTo("DEPOSITED")
        assertThat(vault.reads().single()).isEqualTo(photo)
    }

    @Test
    fun `le code exige par la passerelle se dit, un Kernel plein aussi, une session de compte perdue s'arrete`() = runTest {
        suspend fun refused(status: Int, code: String): KernelDepositOutcome = closed().let {
            it.gateway.refusals["me/kernel/deposits"] = status to code
            it.deposit(incoming())
        }
        assertThat(refused(403, "KERNEL_DEPOSIT_CODE_REQUIRED")).isEqualTo(KernelDepositOutcome.NeedsCode(required = true))
        assertThat(refused(409, "KERNEL_QUOTA_EXCEEDED")).isEqualTo(KernelDepositOutcome.Stopped(KernelProblem.FULL))
        assertThat(refused(401, "UNAUTHORIZED")).isEqualTo(KernelDepositOutcome.Stopped(KernelProblem.GENERIC))
    }

    @Test
    fun `ce que le code a commence ne repasse jamais sans code`() = runTest {
        val rig = closed()
        val item = incoming()
        rig.gateway.uploadsToDrop = 1
        val vault = rig.device.vault().also { it.refresh(); it.unlock(CODE) }
        assertThat(vault.library.add(item)).isFalse()
        vault.leave().join()

        rig.gateway.tape.clear()
        assertThat(rig.deposit(item)).isEqualTo(KernelDepositOutcome.NeedsCode())
        assertThat(rig.gateway.tape).isEmpty()
        assertThat(KernelDepositLot.of(listOf(item)).startedWithCode).isTrue()
        assertThat(rig.gateway.items.single().depositSeal).isNull()
    }

    @Test
    fun `une cle remplacee entre deux essais rescelle pour la nouvelle`() = runTest {
        val rig = closed()
        val item = incoming()
        rig.gateway.uploadsToDrop = 1
        rig.deposit(item)
        rig.depositor.abandon(listOf(item))
        assertThat(rig.gateway.items).isEmpty()
        val fresh = KernelDepositBox.generate().publicKey
        rig.gateway.deposits!!.pairs["IMAGE"] = KernelDepositPair("IMAGE", KernelDepositKeyScope.keyId(fresh), KernelBase64Url.encode(fresh), "x")

        assertThat(rig.depositor.deposit(item, rig.pin.copy(keys = mapOf("IMAGE" to KernelBase64Url.encode(fresh))))).isEqualTo(KernelDepositOutcome.Kept)
        assertThat(rig.gateway.items.single().depositKeyId).isEqualTo(KernelDepositKeyScope.keyId(fresh))
    }

    @Test
    fun `renoncer retire ce qui etait parti, ce qui n'est pas parti ne demande rien`() = runTest {
        val rig = closed()
        val started = incoming()
        rig.gateway.uploadsToDrop = 1
        rig.deposit(started)
        rig.gateway.tape.clear()

        rig.depositor.abandon(listOf(incoming(), started, started))

        assertThat(rig.gateway.items).isEmpty()
        assertThat(rig.gateway.tape).containsExactly("DELETE me/kernel/deposits/it0 jeton")
    }

    @Test
    fun `un element dont la cle est effacee ne part pas`() = runTest {
        val rig = closed()
        val item = incoming().also { it.release() }

        assertThat(rig.deposit(item)).isEqualTo(KernelDepositOutcome.Stopped(KernelProblem.GENERIC))
        assertThat(rig.gateway.tape).isEmpty()
    }

    @Test
    fun `un dossier a code propre se remplit sans code une fois ouvert ici`() = runTest {
        val gateway = founded(this, image)
        val device = KernelDepositDevice(this, gateway)
        val vault = device.opened()
        vault.unlock(OWN, image)
        advanceUntilIdle()
        vault.leave().join()

        assertThat(depositor(gateway).deposit(incoming(), device.pins.read())).isEqualTo(KernelDepositOutcome.Kept)

        val other = KernelDepositDevice(this, gateway).vault().also { it.refresh(); it.unlock(CODE); it.unlock(OWN, image) }
        assertThat(other.reads().single()).isEqualTo(photo)
    }

    private companion object {
        const val BODY = "{clientItemId,folder,epoch,keyId,depositSeal,encryptedManifest,cipherSize,partCount}"
        val REFUSALS = listOf(
            400 to "INVALID_INPUT", 404 to "NOT_FOUND", 409 to "KERNEL_DEPOSIT_IN_PROGRESS", 409 to "KERNEL_DEPOSIT_KEY_MISMATCH",
            409 to "KERNEL_NO_VAULT", 409 to "KERNEL_DEPOSIT_INBOX_FULL", 410 to "KERNEL_VAULT_DESTROYED", 423 to "KERNEL_LOCKED",
            429 to "RATE_LIMIT_EXCEEDED", 500 to "INTERNAL_ERROR", 503 to "KERNEL_UNAVAILABLE", 418 to "KERNEL_JAMAIS_VU",
        )
    }
}
