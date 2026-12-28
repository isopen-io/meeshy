package me.meeshy.core.kernel.vault

import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.KernelItemKey
import me.meeshy.core.kernel.KernelPlainSource
import me.meeshy.core.kernel.deposit.KernelDepositBox
import me.meeshy.core.kernel.deposit.KernelDepositPin
import me.meeshy.core.kernel.deposit.KernelPinnedKey
import me.meeshy.core.kernel.deposit.KernelProvenance
import me.meeshy.core.kernel.service.KernelDepositStarted
import me.meeshy.core.kernel.service.KernelDepositingServiceProviding
import me.meeshy.core.kernel.service.KernelSealedDeposit
import me.meeshy.core.kernel.service.KernelServiceError

/** Ce qu'a donné un ajout sans code. */
public sealed interface KernelDepositOutcome {
    public data object Kept : KernelDepositOutcome

    public sealed interface Failure : KernelDepositOutcome

    /** La passerelle a refusé : l'élément se garde par le code. [required] : le réglage du compte l'exige désormais. */
    public data class NeedsCode(val required: Boolean = false) : Failure

    /** Rien à demander à l'utilisateur que de réessayer : pas de réponse, session du compte perdue, ou Kernel plein. */
    public data class Stopped(val problem: KernelProblem) : Failure
}

/** Ce qui se garde sans code : un média, ou un message figé. */
internal interface KernelDepositItem {
    val clientItemId: String
    val folder: String
    val source: KernelPlainSource
    val itemKey: KernelItemKey
    var provenance: KernelProvenance

    fun sealManifest(dek: ByteArray): String

    /** La passerelle tient l'élément. */
    fun started(started: KernelDepositStarted) = Unit

    fun progressed(fraction: Double) = Unit

    /** Le dernier mot avant que l'élément soit gardé, ou une fois qu'il l'est déjà ([commits] faux) : lever le retient. */
    suspend fun beforeKept(commits: Boolean) = Unit
}

/**
 * Garde un élément SANS code (#25158, § 6.4) : scelle sa clé pour la clé publique PROUVÉE de son dossier, envoie, valide. Il
 * ne tient ni session ni clé du Kernel, et ne sait pas relire ce qu'il a gardé.
 */
public class KernelDepositor(
    private val service: KernelDepositingServiceProviding,
    private val clock: () -> Long = System::currentTimeMillis,
    private val crypto: CoroutineDispatcher = Dispatchers.Default,
) {
    /** Un nouvel essai avec la même instance reprend le même élément. */
    public suspend fun deposit(incoming: KernelIncoming, pin: KernelDepositPin): KernelDepositOutcome {
        val wasDoubtful = incoming.mayBeKept
        return try {
            val plain = incoming.hold() ?: throw CancellationException("released")
            try {
                send(Media(incoming, plain, clock()), pin)
            } finally {
                plain.letGo()
            }
            incoming.mayBeKept = false
            KernelDepositOutcome.Kept
        } catch (_: CancellationException) {
            currentCoroutineContext().ensureActive()
            KernelDepositOutcome.Stopped(KernelProblem.GENERIC)
        } catch (error: Exception) {
            if (!wasDoubtful && !leavesADoubt(error)) incoming.mayBeKept = false
            failure(error)
        }
    }

    /**
     * On ne gardera pas [items] : ce qui était parti sans être validé se retire. Au mieux — la passerelle efface seule ce
     * qui reste en plan. Rend ceux dont on ne sait toujours pas s'ils sont gardés.
     */
    public suspend fun abandon(items: List<KernelIncoming>): List<KernelIncoming> = items.filter { item ->
        if (withdraw(item.provenance)) item.mayBeKept = false
        item.mayBeKept
    }

    private class Media(
        private val incoming: KernelIncoming,
        private val plain: KernelIncoming.Plain,
        private val now: Long,
    ) : KernelDepositItem {
        override val clientItemId get() = incoming.clientItemId
        override val folder get() = incoming.category.name
        override val source get() = plain.source
        override val itemKey get() = incoming.itemKey
        override var provenance by incoming::provenance

        override fun sealManifest(dek: ByteArray): String = KernelCrypto.sealManifest(incoming.manifest(plain, now), dek)

        /** La passerelle vient de dire où en est l'élément : le doute d'un essai précédent est levé. */
        override fun started(started: KernelDepositStarted) {
            incoming.mayBeKept = false
        }

        override suspend fun beforeKept(commits: Boolean) {
            if (commits) incoming.mayBeKept = true
        }
    }

    /** Rend l'identifiant de l'élément gardé. Un jeton mort se redemande UNE fois, avec le même sceau. */
    internal suspend fun send(item: KernelDepositItem, pin: KernelDepositPin): String {
        if (item.provenance == KernelProvenance.Session) throw KernelServiceError.SessionRequired
        val key = pin.key(item.folder) ?: throw KernelCryptoException(KernelCryptoException.Failure.AUTHENTICATION)
        val dek = item.itemKey.copy() ?: throw CancellationException("released")
        return dek.use {
            val deposit = (item.provenance as? KernelProvenance.Deposit)?.takeIf { it.sealed.isFor(key.scope) }
                ?: KernelProvenance.Deposit(withContext(crypto) { seal(item, key, dek) }).also { item.provenance = it }
            try {
                attempt(item, deposit, dek)
            } catch (_: KernelServiceError.DepositTokenInvalid) {
                attempt(item, deposit, dek)
            }
        }
    }

    private fun seal(item: KernelDepositItem, key: KernelPinnedKey, dek: ByteArray) = KernelSealedDeposit(
        clientItemId = item.clientItemId,
        folder = item.folder,
        epoch = key.scope.vault.epoch,
        keyId = key.scope.keyId,
        depositSeal = KernelDepositBox.seal(dek, key.publicKey, key.scope.sealAad(item.clientItemId)),
        encryptedManifest = item.sealManifest(dek),
        cipherSize = KernelCrypto.cipherSize(item.source.size),
        partCount = KernelCrypto.partCount(item.source.size),
    )

    private suspend fun attempt(item: KernelDepositItem, deposit: KernelProvenance.Deposit, dek: ByteArray): String {
        // Hors d'atteinte de l'annulation : une ligne créée sans réponse lue ne pourrait plus être retirée.
        val started = withContext(NonCancellable) {
            service.startDeposit(deposit.sealed).also {
                deposit.started = it
                item.started(it)
            }
        }
        currentCoroutineContext().ensureActive()
        val token = started.token
        if (token != null) sendParts(item, started.id, token, deposit.sealed.partCount, dek)
        item.beforeKept(commits = token != null)
        currentCoroutineContext().ensureActive()
        if (token != null) withContext(NonCancellable) { service.commitDeposit(started.id, token) }
        return started.id
    }

    /** Une part scellée à la fois : la mémoire reste bornée à une part. */
    private suspend fun sendParts(item: KernelDepositItem, id: String, token: String, count: Int, dek: ByteArray) {
        for (index in 0 until count) {
            val part = withContext(crypto) { KernelCrypto.sealPart(item.source, index, dek) }
            service.uploadDepositPart(id, index, part, token)
            item.progressed((index + 1).toDouble() / count)
        }
    }

    /** Retire un ajout sans code pas encore validé. `false` : la passerelle ne l'a pas confirmé. */
    internal suspend fun withdraw(provenance: KernelProvenance): Boolean {
        val deposit = provenance as? KernelProvenance.Deposit ?: return false
        val started = deposit.started ?: return false
        return try {
            service.abandonDeposit(started.id, started.token ?: return false)
            deposit.started = null
            true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            false
        }
    }

    /** Une validation partie, puis cette erreur : la passerelle a-t-elle pu garder l'élément ? Un refus qu'elle a écrit dit non. */
    private fun leavesADoubt(error: Exception): Boolean = when (error) {
        is KernelServiceError.Server -> error.status >= 500
        is KernelServiceError.Unavailable -> true
        is KernelServiceError -> false
        else -> true
    }

    internal fun failure(error: Exception): KernelDepositOutcome.Failure = when (error) {
        is KernelServiceError.VaultFull, is KernelServiceError.AccountSessionExpired -> KernelDepositOutcome.Stopped(KernelPhases.problem(error))
        is IOException -> KernelDepositOutcome.Stopped(KernelProblem.GENERIC)
        else -> KernelDepositOutcome.NeedsCode(required = error == KernelServiceError.DepositCodeRequired)
    }
}
