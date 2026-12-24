package me.meeshy.core.kernel.vault

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.job
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.deposit.KernelDepositPin
import me.meeshy.core.kernel.deposit.KernelDepositPinStore
import me.meeshy.core.kernel.deposit.KernelOwedWithdrawal
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.kept.KernelKeptRefusal
import me.meeshy.core.kernel.service.KernelDepositStarted

/**
 * Garder un message SANS code (#25158, § 8) : le pendant de [KernelKeptShelf.keep], Kernel fermé. Seul le code retire un
 * élément gardé : quand on y renonce trop tard, l'appareil note un retrait dû, que la prochaine ouverture exécute.
 */
public class KernelKeptDepositor(private val depositor: KernelDepositor, private val pins: KernelDepositPinStore) {

    /** Comme [KernelKeptShelf.keep] : [recheck] relit le portillon juste avant la validation, et avant de dire gardé ce qui l'était déjà. */
    public suspend fun keep(
        draft: KernelKeptDraft,
        account: String,
        pin: KernelDepositPin,
        progress: (Double) -> Unit = {},
        recheck: suspend () -> KernelKeptRefusal?,
    ): KernelKeepOutcome {
        if (draft.account != account) {
            draft.abandon()
            return KernelKeepOutcome.Refused(KernelKeptRefusal.GONE)
        }
        return draft.turn.withLock {
            draft.keptId?.let { return@withLock KernelKeepOutcome.Kept(it) }
            try {
                coroutineScope {
                    if (draft.begin(currentCoroutineContext().job)) send(draft, pin, progress, recheck) else renounced(draft)
                }
            } catch (cancelled: CancellationException) {
                val isAbandoned = draft.end()
                val outcome = withContext(NonCancellable) { renounced(draft) }
                currentCoroutineContext().ensureActive()
                if (isAbandoned) outcome else throw cancelled
            } finally {
                draft.end()
            }
        }
    }

    /** Renonce à [draft], garde en cours comprise. [KernelKeepOutcome.Unconfirmed] : le retrait est dû. */
    public suspend fun abandon(draft: KernelKeptDraft): KernelKeepOutcome {
        draft.abandon()
        return draft.turn.withLock { withContext(NonCancellable) { renounced(draft) } }
    }

    private class Refused(val refusal: KernelKeptRefusal) : Exception()

    private class Message(
        private val draft: KernelKeptDraft,
        private val body: KernelKeptDraft.Body,
        private val progress: (Double) -> Unit,
        private val recheck: suspend () -> KernelKeptRefusal?,
    ) : KernelDepositItem {
        override val clientItemId get() = draft.clientItemId
        override val folder get() = KernelKept.FOLDER
        override val source get() = body.content
        override val itemKey get() = draft.itemKey
        override var provenance by draft::provenance

        override fun sealManifest(dek: ByteArray): String = KernelCrypto.sealManifestJson(body.manifestJson, dek)

        override fun started(started: KernelDepositStarted) {
            draft.depositId = started.id
            draft.isValidated = started.token == null
        }

        override fun progressed(fraction: Double) = progress(fraction)

        override suspend fun beforeKept(commits: Boolean) {
            recheck()?.let { throw Refused(it) }
            if (commits && !draft.commitSent()) throw CancellationException()
        }
    }

    private suspend fun send(draft: KernelKeptDraft, pin: KernelDepositPin, progress: (Double) -> Unit, recheck: suspend () -> KernelKeptRefusal?): KernelKeepOutcome = try {
        val id = depositor.send(Message(draft, draft.body ?: throw CancellationException(), progress, recheck), pin)
        if (!draft.kept(id)) throw CancellationException()
        pins.update { it.settled(draft.clientItemId) }
        KernelKeepOutcome.Kept(id)
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (refused: Refused) {
        refuse(draft, refused.refusal)
    } catch (error: Exception) {
        // Peut-être gardé : si le message a disparu depuis, son retrait se note tant que l'appareil le sait.
        val refusal = if (draft.mayBeKept) recheck() else null
        if (refusal != null) refuse(draft, refusal) else when (val failure = depositor.failure(error)) {
            is KernelDepositOutcome.Stopped -> KernelKeepOutcome.Failed(failure.problem)
            is KernelDepositOutcome.NeedsCode -> {
                if (failure.required) pins.update { it.requiringCode() }
                KernelKeepOutcome.CodeNeeded
            }
        }
    }

    private suspend fun refuse(draft: KernelKeptDraft, refusal: KernelKeptRefusal): KernelKeepOutcome {
        withContext(NonCancellable) { renounced(draft) }
        draft.refuse()
        return KernelKeepOutcome.Refused(refusal)
    }

    /** L'ajout pas encore validé se retire ; validé, ou peut-être, il se retirera avec le code. */
    private suspend fun renounced(draft: KernelKeptDraft): KernelKeepOutcome {
        draft.keptId?.let { return KernelKeepOutcome.Kept(it) }
        val id = draft.depositId ?: return KernelKeepOutcome.Abandoned
        if (depositor.withdraw(draft.provenance)) {
            draft.withdrawn()
            return KernelKeepOutcome.Abandoned
        }
        if (!draft.mayBeKept) return KernelKeepOutcome.Abandoned
        pins.update { it.owing(KernelOwedWithdrawal(draft.clientItemId, id)) }
        return KernelKeepOutcome.Unconfirmed
    }
}
