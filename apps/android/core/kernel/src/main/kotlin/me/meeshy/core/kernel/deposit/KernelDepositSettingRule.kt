package me.meeshy.core.kernel.deposit

import me.meeshy.core.kernel.deposit.KernelDepositMode.CODE_REQUIRED

internal data class KernelDepositServedSetting(val requiresCode: Boolean, val seal: String?)

/** [mayPin] faux : la passerelle présente le même coffre sous un autre nom, aucune clé ne se retient. */
internal data class KernelDepositSettingVerdict(val memory: KernelDepositMemory, val mayPin: Boolean = true)

/**
 * Le réglage « Demander le code à chaque ajout » face à une passerelle qui le basculerait en silence (#25158, § 7). Un coffre
 * se reconnaît à sa CLÉ — le sceau retenu s'ouvre ou non sous elle —, jamais au nom que la passerelle lui donne. Durcir est
 * immédiat ; relâcher demande un sceau de ce coffre, pas plus ancien que celui qu'on se rappelle.
 */
internal object KernelDepositSettingRule {

    fun atOpening(memory: KernelDepositMemory, served: KernelDepositServedSetting, vault: KernelDepositVault, masterKey: ByteArray): KernelDepositSettingVerdict {
        val verdict = judged(memory, served, vault, masterKey)
        return if (served.requiresCode) verdict.copy(memory = verdict.memory.copy(requiresCode = true)) else verdict
    }

    /** La version d'un nouveau réglage : au-dessus de tout ce que l'appareil connaît ; au plafond, la passerelle la refuse. */
    fun nextVersion(memory: KernelDepositMemory, served: Int): Int = minOf(maxOf(memory.version, served), Int.MAX_VALUE - 1) + 1

    /** Ce que [verdict] pose, à moins que la mémoire n'ait changé depuis [judged] : la plus récente reste, durcie s'il le faut. */
    fun settled(current: KernelDepositMemory, judged: KernelDepositMemory, verdict: KernelDepositMemory): KernelDepositMemory =
        if (current == judged) verdict else current.copy(requiresCode = current.requiresCode || verdict.requiresCode)

    private fun judged(memory: KernelDepositMemory, served: KernelDepositServedSetting, vault: KernelDepositVault, masterKey: ByteArray): KernelDepositSettingVerdict {
        val known = memory.seal?.let { KernelDepositSetting.open(it, masterKey) }
        val offered = served.seal?.let { KernelDepositSetting.open(it, masterKey) }?.takeIf { it.vault == vault }
        if (known == null) return KernelDepositSettingVerdict(withoutSeal(if (memory.seal == null) memory else KernelDepositMemory(), served, offered))
        val strict = memory.copy(requiresCode = true)
        return when {
            known.vault != vault -> KernelDepositSettingVerdict(strict, mayPin = false)
            offered == null || offered.version < known.version -> KernelDepositSettingVerdict(strict)
            offered.version == known.version && known.mode == CODE_REQUIRED -> KernelDepositSettingVerdict(strict)
            else -> KernelDepositSettingVerdict(taken(served, offered))
        }
    }

    private fun withoutSeal(memory: KernelDepositMemory, served: KernelDepositServedSetting, offered: KernelDepositSetting?): KernelDepositMemory = when {
        served.seal == null -> memory
        offered == null -> memory.copy(requiresCode = true)
        else -> taken(served, offered)
    }

    private fun taken(served: KernelDepositServedSetting, offered: KernelDepositSetting) =
        KernelDepositMemory(served.seal, requiresCode = offered.mode == CODE_REQUIRED, version = offered.version)
}
