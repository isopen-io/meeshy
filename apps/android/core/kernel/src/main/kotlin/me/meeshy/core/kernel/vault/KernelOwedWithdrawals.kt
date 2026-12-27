package me.meeshy.core.kernel.vault

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import me.meeshy.core.kernel.deposit.KernelDepositPinStore
import me.meeshy.core.kernel.service.KernelServiceError
import me.meeshy.core.kernel.service.KernelServiceProviding

/** Les messages gardés sans code auxquels on a renoncé trop tard (#25158, § 8) : ils partent à la première session qui le peut. */
internal class KernelOwedWithdrawals(
    private val vault: KernelVault,
    private val service: KernelServiceProviding,
    private val pins: KernelDepositPinStore,
) {
    private val turn = Mutex()

    /** Le jeton se retient avant que le coffre ne se dise ouvert : la feuille d'ajout réduit aussitôt ses clés. Un ajout avec le code exigé reste le parcours d'avant, à la requête près. */
    fun afterOpening(fromPanel: Boolean) {
        if (pins.read().withdrawals.isEmpty() || (vault.deposits.requiresCode && !fromPanel)) return
        val token = token() ?: return
        vault.launch { execute(token) }
    }

    suspend fun beforeListing() {
        execute(token() ?: return)
    }

    /** Un échec laisse le retrait dû pour la prochaine ouverture. */
    private suspend fun execute(token: String): Unit = turn.withLock {
        for (due in pins.read().withdrawals) {
            try {
                service.deleteItem(due.id, token)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if ((error as? KernelServiceError.Invalid)?.reason != "not-found") return
            }
            pins.update { it.settled(due.clientItemId) }
        }
    }

    private fun token(): String? = vault.ring.keptKey()?.use { vault.ring.session(vault.now()) }
}
