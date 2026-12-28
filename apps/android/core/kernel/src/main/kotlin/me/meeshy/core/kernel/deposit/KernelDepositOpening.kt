package me.meeshy.core.kernel.deposit

import me.meeshy.core.kernel.service.KernelSessionGrant

/**
 * Ce qu'UNE ouverture apprend des dépôts, lu dans son accord, sans réseau et avant que ses clés ne se réduisent (#25158,
 * § 4). [vault] `null` : passerelle ancienne ou accord incohérent, rien ne s'épingle.
 */
internal class KernelDepositOpening private constructor(
    val vault: KernelDepositVault?,
    /** L'accord nomme un coffre qui ne se tient pas : rien de ce qui était épinglé ne vaut plus. */
    val isIncoherent: Boolean,
    val requiresCode: Boolean,
    /** Ce qu'on se rappelait du réglage quand [verdict] a été rendu. */
    val judged: KernelDepositMemory,
    val verdict: KernelDepositSettingVerdict?,
    /** Les paires prouvées, par dossier. */
    val proven: Map<String, KernelDepositKey>,
    /** Les dossiers dont la paire servie ne vaut rien : ils restent sur le code. */
    val refused: Set<String>,
    val candidates: List<KernelDepositCandidate>,
) {
    fun erase() {
        proven.values.forEach { it.erase() }
        candidates.forEach { it.key.erase() }
    }

    companion object {
        /** [folders] : les clés de dossier que cette ouverture a en main. [draws] : cet appareil sait poser une paire. */
        fun read(grant: KernelSessionGrant, memory: KernelDepositMemory, masterKey: ByteArray, folders: Map<String, ByteArray>, draws: Boolean): KernelDepositOpening {
            val deposit = grant.deposit ?: return none(memory)
            val vault = KernelDepositVault.of(deposit.vaultId, deposit.epoch)?.takeIf { it.epoch == grant.epoch }
                ?: return none(memory, isIncoherent = true, requiresCode = deposit.requiresCode)
            val verdict = KernelDepositSettingRule.atOpening(memory, KernelDepositServedSetting(deposit.requiresCode, deposit.settingSeal), vault, masterKey)
            val served = deposit.keys.filter { it.folder in folders }
            val proven = served.mapNotNull { KernelDepositKey.proven(it, vault, folders.getValue(it.folder)) }.associateBy { it.scope.folder }
            val withoutPair = if (draws && verdict.mayPin && !verdict.memory.requiresCode) folders - served.mapTo(HashSet()) { it.folder } else emptyMap()
            return KernelDepositOpening(
                vault, isIncoherent = false, deposit.requiresCode, memory, verdict, proven,
                refused = served.mapTo(HashSet()) { it.folder } - proven.keys,
                candidates = withoutPair.mapNotNull { (folder, key) -> KernelDepositCandidate.drawn(folder, vault, key) },
            )
        }

        private fun none(memory: KernelDepositMemory, isIncoherent: Boolean = false, requiresCode: Boolean = false) =
            KernelDepositOpening(null, isIncoherent, requiresCode, memory, null, emptyMap(), emptySet(), emptyList())
    }
}
