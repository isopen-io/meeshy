package me.meeshy.core.kernel.deposit

import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptDraft
import me.meeshy.core.kernel.service.KernelStatus
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.core.kernel.vault.KernelPhases

/** Ce que la porte juge d'un lot : les dossiers de ce qui n'est pas encore gardé, et si l'un d'eux a commencé avec le code. */
public data class KernelDepositLot(val folders: Set<String>, val startedWithCode: Boolean = false) {
    public companion object {
        public fun of(items: List<KernelIncoming>): KernelDepositLot =
            KernelDepositLot(items.mapTo(HashSet()) { it.category.name }, items.any { it.provenance == KernelProvenance.Session })

        public fun of(draft: KernelKeptDraft): KernelDepositLot =
            KernelDepositLot(setOf(KernelKept.FOLDER), draft.provenance == KernelProvenance.Session)
    }
}

/** Pourquoi un ajout demande le code. L'écran n'en dit rien. */
public enum class KernelCodeReason { STARTED_WITH_CODE, CODE_REQUIRED, NO_PINNED_KEY, NO_STATUS, NOT_SERVED, NOT_ACTIVE, PAUSED, OTHER_VAULT, OTHER_KEY }

public sealed interface KernelDepositDecision {
    public data class Deposit(val pin: KernelDepositPin) : KernelDepositDecision
    public data class Code(val reason: KernelCodeReason) : KernelDepositDecision
}

/**
 * La porte de l'ajout (#25158, § 9.1) : sans code, ou par la feuille du code. Tout doit concorder ; au moindre doute, le
 * code, qui sait finir ce que l'ajout sans code a commencé — l'inverse est faux, d'où la provenance jugée d'abord.
 */
public object KernelDepositGate {
    /** [status] `null` : illisible. Les refus qui ne le lisent pas passent avant [KernelCodeReason.NO_STATUS]. */
    public fun decide(status: KernelStatus?, pin: KernelDepositPin, lot: KernelDepositLot, now: Long): KernelDepositDecision {
        val refusal = beforeStatus(pin, lot) ?: status?.let { byStatus(it, pin, lot, now) }
        return when {
            refusal != null -> KernelDepositDecision.Code(refusal)
            status == null -> KernelDepositDecision.Code(KernelCodeReason.NO_STATUS)
            else -> KernelDepositDecision.Deposit(pin)
        }
    }

    private fun beforeStatus(pin: KernelDepositPin, lot: KernelDepositLot): KernelCodeReason? = when {
        lot.startedWithCode -> KernelCodeReason.STARTED_WITH_CODE
        pin.setting.requiresCode -> KernelCodeReason.CODE_REQUIRED
        lot.folders.any { pin.key(it) == null } -> KernelCodeReason.NO_PINNED_KEY
        else -> null
    }

    private fun byStatus(status: KernelStatus, pin: KernelDepositPin, lot: KernelDepositLot, now: Long): KernelCodeReason? {
        val served = status.deposit?.takeIf { it.available } ?: return KernelCodeReason.NOT_SERVED
        val pausedUntil = KernelPhases.epochMs(status.lockedUntil)
        return when {
            served.requiresCode -> KernelCodeReason.CODE_REQUIRED
            status.state != KernelStatus.State.ACTIVE || status.ready != true -> KernelCodeReason.NOT_ACTIVE
            pausedUntil != null && pausedUntil > now -> KernelCodeReason.PAUSED
            status.vaultId != pin.vaultId || status.epoch != pin.epoch -> KernelCodeReason.OTHER_VAULT
            lot.folders.any { folder -> served.folders.singleOrNull { it.folder == folder }?.keyId != pin.key(folder)?.scope?.keyId } -> KernelCodeReason.OTHER_KEY
            else -> null
        }
    }
}
