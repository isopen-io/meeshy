package me.meeshy.core.kernel.vault

import java.security.MessageDigest
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.deposit.KernelDepositKey
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope
import me.meeshy.core.kernel.service.KernelDepositConversion
import me.meeshy.core.kernel.service.KernelUnconvertedDeposit

/** Ce qu'une passe de conversion a tiré d'une page : ce qui se convertit, ce qui ne s'ouvre pas. */
internal data class KernelDepositPass(val converted: List<KernelDepositConversion>, val unreadable: List<String>)

/** Les deux clés d'un dossier, retenues le temps d'une passe de conversion. */
internal class KernelDepositConverter(
    private val key: KernelDepositKey,
    private val folderKey: ByteArray,
    private val seal: (ByteArray, ByteArray, String) -> String = KernelCrypto::sealBound,
) {
    /** La clé de l'élément, à effacer après usage ; `null` : ce dépôt ne s'ouvre pas. */
    private fun open(row: KernelUnconvertedDeposit): ByteArray? =
        if (row.depositKeyId != key.scope.keyId) null else runCatching { key.open(row.depositSeal, row.clientItemId) }.getOrNull()

    /** L'enveloppe calculée se rouvre AVANT de partir : la passerelle efface le sceau en la recevant, une fausse serait définitive. */
    private fun wrap(row: KernelUnconvertedDeposit, dek: ByteArray): KernelDepositConversion? = runCatching {
        val aad = KernelDepositKeyScope.convertedWrapAad(row.clientItemId)
        val wrapped = seal(dek, folderKey, aad)
        KernelDepositConversion(row.id, wrapped).takeIf { KernelCrypto.openBound(wrapped, folderKey, aad).use { MessageDigest.isEqual(it, dek) } }
    }.getOrNull()

    fun erase() {
        key.erase()
        folderKey.fill(0)
    }

    companion object {
        /** Une ligne d'un dossier absent de [folders] reste comme elle est : cette session ne peut pas en juger. */
        fun pass(rows: List<KernelUnconvertedDeposit>, folders: Map<String, KernelDepositConverter>): KernelDepositPass {
            val converted = mutableListOf<KernelDepositConversion>()
            val unreadable = mutableListOf<String>()
            for (row in rows) {
                val converter = folders[row.folder] ?: continue
                val dek = converter.open(row)
                if (dek != null) dek.use { opened -> converter.wrap(row, opened)?.let(converted::add) } else if (!row.unreadable) unreadable += row.id
            }
            return KernelDepositPass(converted, unreadable)
        }
    }
}
