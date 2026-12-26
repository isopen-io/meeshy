package me.meeshy.core.kernel.vault

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.deposit.KernelDepositPinStore
import me.meeshy.core.kernel.deposit.KernelVolatileDepositPins
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.service.KernelService

/** Un appareil du compte : son épingle lui survit, son coffre non. */
@OptIn(ExperimentalCoroutinesApi::class)
internal class KernelDepositDevice(
    private val test: TestScope,
    private val gateway: KernelWireGateway,
    val pins: KernelDepositPinStore = KernelVolatileDepositPins(),
) {
    val pinned: Set<String> get() = pins.read().keys.keys

    fun vault(isPanel: Boolean = true): KernelVault = KernelVault(
        KernelService(gateway), FakeOpaque(), scope = test as CoroutineScope, clock = { NOW },
        crypto = UnconfinedTestDispatcher(test.testScheduler), depositPins = pins, isPanel = isPanel,
    )

    /** Ouvre avec le code du Kernel et laisse finir ce qui part en tâche détachée. */
    suspend fun opened(isPanel: Boolean = true, code: String = CODE): KernelVault = vault(isPanel).also {
        it.refresh()
        it.unlock(code)
        test.advanceUntilIdle()
    }

    companion object {
        const val NOW = 1_800_000_000_000L
        const val CODE = "246813"
        const val OWN = "975318"
        val FOLDERS = KernelCategory.entries.map { it.name }.toSet()

        /** Un coffre créé, avec un dossier à code propre si on le demande, refermé ; aucune clé de dépôt posée avant [deposits]. */
        suspend fun founded(test: TestScope, ownCode: KernelCategory? = null, serving: Boolean = true): KernelWireGateway {
            val gateway = KernelWireGateway()
            val owner = KernelDepositDevice(test, gateway).vault()
            owner.create(CODE)
            ownCode?.let { owner.setOwnCode(OWN, it) }
            owner.leave().join()
            if (serving) gateway.deposits = KernelWireGateway.Deposits()
            gateway.tape.clear()
            return gateway
        }

        /** Ouvre comme la feuille d'ajout : [react] part dès que le coffre se dit ouvert, avant que l'état relu ne réponde. */
        suspend fun KernelVault.whenOpened(test: TestScope, gateway: KernelWireGateway, react: (KernelVault) -> Unit) {
            refresh()
            val status = CompletableDeferred<Unit>()
            gateway.beforeAnswer = { if (it.path == "me/kernel") status.await() }
            val opening = test.async { unlock(CODE) }
            state.first { it.phase == KernelPhase.Open }
            react(this)
            status.complete(Unit)
            opening.await()
            test.advanceUntilIdle()
        }

        fun incoming(category: KernelCategory = KernelCategory.IMAGE) =
            KernelIncoming(KernelPlainSource.of(ByteArray(2_000) { it.toByte() }), "photo.jpg", "image/jpeg", category)

        const val POST_KEY = "POST me/kernel/deposit-keys session {folder,publicKey,sealedPrivateKey}"
        const val PUT_SETTING = "PUT me/kernel/deposit-setting session {requiresCode,settingSeal,version,origin}"
    }
}
